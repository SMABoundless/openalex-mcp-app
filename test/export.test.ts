import { test } from "node:test";
import assert from "node:assert/strict";
import {
  toExportRecord,
  surnameFirst,
  risType,
  toRis,
  texEscape,
  bibtexVerbatim,
  bibtexKey,
  bibtexKeys,
  bibtexType,
  toBibtex,
  csvCell,
  toCsv,
  csvColumns,
  dedupeRecords,
  exportFile,
  groupIdentifiers,
  summariseRepeats,
  bareDoi,
  type ExportRecord
} from "../server/services/export.js";
import type { Work } from "../server/types.js";

const record = (overrides: Partial<ExportRecord> = {}): ExportRecord => ({
  id: "W2741809807",
  doi: "10.7717/peerj.4375",
  pmid: "29456894",
  title: "The state of OA: a large-scale analysis",
  authors: ["Heather Piwowar", "Vincent Larivière"],
  type: "article",
  source: "PeerJ",
  year: 2018,
  date: "2018-02-13",
  volume: "6",
  issue: null,
  firstPage: "e4375",
  lastPage: "e4375",
  language: "en",
  abstract: "Despite growing interest\nin Open Access.",
  url: "https://doi.org/10.7717/peerj.4375",
  citedByCount: 1772,
  oaStatus: "gold",
  ...overrides
});

test("toExportRecord reads an OpenAlex work, with and without abstracts", () => {
  const work = {
    id: "https://openalex.org/W1",
    doi: "https://doi.org/10.1234/ABC",
    display_name: "A Title",
    type: "article",
    publication_year: 2020,
    publication_date: "2020-05-01",
    authorships: [{ author: { display_name: "Ada Lovelace" } }, { author: { display_name: "" } }],
    primary_location: { source: { display_name: "Journal of Examples" }, landing_page_url: "https://example.org/a" },
    biblio: { volume: "3", issue: "2", first_page: "10", last_page: "20" },
    ids: { pmid: "https://pubmed.ncbi.nlm.nih.gov/12345678" },
    language: "en",
    abstract_inverted_index: { Two: [0], words: [1] },
    cited_by_count: 7,
    open_access: { oa_status: "green" }
  } as unknown as Work;
  const full = toExportRecord(work, { abstracts: true });
  assert.equal(full.id, "W1");
  assert.equal(full.doi, "10.1234/ABC");
  assert.equal(full.pmid, "12345678");
  assert.deepEqual(full.authors, ["Ada Lovelace"]);
  assert.equal(full.abstract, "Two words");
  assert.equal(full.url, "https://doi.org/10.1234/ABC");
  assert.equal(toExportRecord(work, { abstracts: false }).abstract, null);

  const bare = toExportRecord({ id: "https://openalex.org/W2", display_name: "No DOI" } as unknown as Work, { abstracts: true });
  assert.equal(bare.doi, null);
  assert.equal(bare.url, "https://openalex.org/W2");
  assert.deepEqual(bare.authors, []);
});

test("surnameFirst handles plain names, particles, suffixes and names it should leave alone", () => {
  assert.equal(surnameFirst("Heather Piwowar"), "Piwowar, Heather");
  assert.equal(surnameFirst("Jason R Priem"), "Priem, Jason R");
  assert.equal(surnameFirst("Ludo van der Waltman"), "van der Waltman, Ludo");
  assert.equal(surnameFirst("Jaime A. Teixeira da Silva"), "da Silva, Jaime A. Teixeira");
  assert.equal(surnameFirst("Martin Luther King Jr."), "King, Martin Luther, Jr.");
  assert.equal(surnameFirst("Piwowar, Heather"), "Piwowar, Heather");
  assert.equal(surnameFirst("Aristotle"), "Aristotle");
  assert.equal(surnameFirst("The Lancet"), "Lancet, The");
});

test("RIS uses two spaces before the dash, CRLF line ends and a closing ER line", () => {
  const ris = toRis([record(), record({ id: "W2", type: "book-chapter", doi: null, abstract: null })]);
  const lines = ris.split("\r\n");
  assert.equal(lines[0], "TY  - JOUR");
  assert.ok(lines.includes("AU  - Piwowar, Heather"));
  assert.ok(lines.includes("AU  - Larivière, Vincent"));
  assert.ok(lines.includes("AB  - Despite growing interest in Open Access."));
  assert.ok(lines.includes("DA  - 2018/02/13"));
  assert.ok(lines.includes("SP  - e4375"));
  assert.ok(!lines.some(l => l.startsWith("EP  - ")), "an end page equal to the start page is left out");
  assert.ok(lines.includes("DO  - 10.7717/peerj.4375"));
  assert.ok(lines.includes("AN  - W2741809807"));
  assert.ok(lines.includes("TY  - CHAP"));
  assert.equal(lines.filter(l => l === "ER  - ").length, 2);
  assert.ok(ris.endsWith("ER  - \r\n"));
  assert.ok(!/[^\r]\n/.test(ris), "no bare line feeds");
  assert.equal(toRis([]), "");
});

test("risType and bibtexType map OpenAlex types, with a fallback", () => {
  assert.equal(risType("review"), "JOUR");
  assert.equal(risType("dissertation"), "THES");
  assert.equal(risType("preprint"), "UNPB");
  assert.equal(risType("something-new"), "GEN");
  assert.equal(risType(null), "GEN");
  assert.equal(bibtexType("book-chapter"), "incollection");
  assert.equal(bibtexType("dataset"), "misc");
});

test("texEscape escapes TeX's special characters without mangling a backslash", () => {
  assert.equal(texEscape("R&D: 50% of $x_1 #1 {a}"), "R\\&D: 50\\% of \\$x\\_1 \\#1 \\{a\\}");
  assert.equal(texEscape("a\\b"), "a\\textbackslash{}b");
  assert.equal(texEscape("~x^2"), "\\textasciitilde{}x\\textasciicircum{}2");
});

test("a citation key holds only letters, digits and the hyphen before the ID, and no two are the same", () => {
  // Nothing from the ID that could end the key early or unbalance the entry
  assert.equal(bibtexKey(record({ id: "W27418,09}807 {x" })), "piwowar2018-W2741809807x");
  assert.equal(bibtexKey(record({ id: "https://openalex.org/W9" })), "piwowar2018-httpsopenalexorgW9");
  assert.equal(bibtexKey(record({ id: "" })), "piwowar2018");
  assert.equal(bibtexKey(record({ id: " ,{}%#\\ " })), "piwowar2018");
  // The same key twice would make BibTeX drop the second reference
  assert.deepEqual(bibtexKeys([record({ id: "" }), record({ id: "," }), record({ id: "W1" }), record({ id: "w1" }), record({ id: "W,1" })]),
    ["piwowar2018", "piwowar2018a", "piwowar2018-W1", "piwowar2018-w1a", "piwowar2018-W1b"]);
  const bib = toBibtex([record({ id: "W1,}" }), record({ id: "W1" }), record({ id: "" })]);
  assert.deepEqual([...bib.matchAll(/^@\w+\{(.*),$/gm)].map(m => m[1]), ["piwowar2018-W1", "piwowar2018-W1a", "piwowar2018"]);
  assert.ok(bracesBalance(bib), "every brace in the file has its partner");
});

test("BibTeX entries have unique keys, a brace-protected title and surname-first authors", () => {
  const bib = toBibtex([record(), record({ id: "W9", title: "50% of R&D", type: "preprint", source: "bioRxiv" })]);
  assert.match(bib, /^@article\{piwowar2018-W2741809807,\n/);
  assert.match(bib, /  title = \{\{The state of OA: a large-scale analysis\}\}/);
  assert.match(bib, /  author = \{Piwowar, Heather and Larivière, Vincent\}/);
  assert.match(bib, /  journal = \{PeerJ\}/);
  assert.match(bib, /  pages = \{e4375\}/);
  assert.match(bib, /@unpublished\{piwowar2018-W9,/);
  assert.match(bib, /  title = \{\{50\\% of R\\&D\}\}/);
  assert.match(bib, /  note = \{Preprint\}/);
  assert.equal(bibtexKey(record({ authors: [], year: null })), "anon" + "nd-W2741809807");
  assert.equal(bibtexKey(record({ authors: ["Ludo van der Waltman"] })), "vanderwaltman2018-W2741809807");
  assert.equal(toBibtex([]), "");
});

test("CSV quotes what needs quoting and has one row per record plus a header", () => {
  assert.equal(csvCell("plain"), "plain");
  assert.equal(csvCell('a "quoted", value'), '"a ""quoted"", value"');
  assert.equal(csvCell("two\nlines"), '"two\nlines"');
  const csv = toCsv([record(), record({ id: "W2", doi: null, firstPage: "10", lastPage: "20" })]);
  const rows = csv.split("\r\n");
  assert.equal(rows[0], csvColumns().join(","));
  assert.ok(rows[0].includes(",full_text_libkey,"), "the default full-text column keeps its name");
  assert.equal(rows.length, 4, "header, two records, and an empty string after the final line break");
  assert.match(rows[1], /^W2741809807,article,The state of OA: a large-scale analysis,Heather Piwowar; Vincent Larivière,PeerJ,2018,/);
  assert.match(rows[1], /https:\/\/libkey\.io\/10\.7717\/peerj\.4375/);
  assert.match(rows[2], /,10-20,,29456894,/);
});

test("dedupeRecords removes repeats by DOI, ignoring case, then by ID, and reports them", () => {
  const out = dedupeRecords([
    record(),
    record({ id: "W5", doi: "10.7717/PEERJ.4375" }),
    record({ id: "W6", doi: null }),
    record({ id: "W6", doi: null }),
    record({ id: "W7", doi: "10.1/other" })
  ]);
  assert.deepEqual(out.records.map(r => r.id), ["W2741809807", "W6", "W7"]);
  assert.deepEqual(out.removedIds, ["W5", "W6"]);
});

test("exportFile names the file by date and format", () => {
  const date = new Date("2026-11-26T12:00:00Z");
  assert.equal(exportFile([record()], "ris", date).filename, "openalex-export-2026-11-26.ris");
  assert.equal(exportFile([record()], "bibtex", date).filename, "openalex-export-2026-11-26.bib");
  const csv = exportFile([record()], "csv", date);
  assert.equal(csv.mimeType, "text/csv");
  assert.ok(csv.content.startsWith("openalex_id,"));
});

test("groupIdentifiers sorts mixed identifiers into the filter each needs", () => {
  const groups = groupIdentifiers([
    "W2741809807", "https://openalex.org/w1560783210", "10.7717/peerj.4375", "https://doi.org/10.1002/asi.22963",
    "doi: 10.1234/x", "29456894", "pmid:16060722", "PMC5815332", "pmcid: pmc123456", "not an id", " "
  ]);
  assert.deepEqual(groups.openalex_id, ["W2741809807", "W1560783210"]);
  assert.deepEqual(groups.doi, ["10.7717/peerj.4375", "10.1002/asi.22963", "10.1234/x"]);
  assert.deepEqual(groups.pmid, ["29456894", "16060722"]);
  assert.deepEqual(groups.pmcid, ["PMC5815332", "PMC123456"]);
  assert.deepEqual(groups.unknown, ["not an id"]);
  assert.equal(bareDoi("https://doi.org/10.1/x"), "10.1/x");
  assert.equal(bareDoi(null), null);
});

test("summariseRepeats counts how often each work was repeated", () => {
  assert.equal(summariseRepeats(["W1", "W2", "W1", "W1"]), "W1 ×3, W2");
  assert.equal(summariseRepeats([]), "");
});

test("a group among the authors is one author, whole, in RIS and BibTeX", () => {
  const authors = ["Paul Groth", "Oda T", "The RESPOND Study Group", "Smith and Jones Consortium", "Martin Luther King Jr.", "et al."];
  const ris = toRis([record({ authors })]).split("\r\n");
  assert.deepEqual(ris.filter(l => l.startsWith("AU  - ")), [
    "AU  - Groth, Paul", "AU  - Oda, T", "AU  - The RESPOND Study Group", "AU  - Smith and Jones Consortium", "AU  - King, Martin Luther, Jr."
  ]);
  const bib = toBibtex([record({ authors })]);
  // In braces, BibTeX neither turns the group's name round nor splits it at "and"
  assert.ok(bib.includes("  author = {Groth, Paul and Oda, T and {The RESPOND Study Group} and {Smith and Jones Consortium} and King, Jr., Martin Luther and others},"), bib);
});

test("a citation key takes the family name, and only the start of a group's name", () => {
  assert.equal(bibtexKey(record({ authors: ["Miriam Di Nunzio"] })), "dinunzio2018-W2741809807");
  assert.equal(bibtexKey(record({ authors: ["Groth P"] })), "groth2018-W2741809807");
  assert.equal(bibtexKey(record({ authors: ["on behalf of the Happy and Healthy Children Steering Group"] })), "onbehalfofthehappyandhea2018-W2741809807");
});

test("OpenAlex's newer types are not left as generic records", () => {
  assert.deepEqual(["conference-paper", "conference-abstract", "book-review", "data-paper", "software"].map(risType), ["CONF", "JOUR", "JOUR", "JOUR", "COMP"]);
  assert.deepEqual(["conference-paper", "conference-abstract", "book-review", "software"].map(bibtexType), ["inproceedings", "article", "article", "misc"]);
  const bib = toBibtex([record({ type: "conference-paper", source: "Proceedings of the Example Conference" })]);
  assert.match(bib, /^@inproceedings\{/);
  assert.match(bib, /  booktitle = \{Proceedings of the Example Conference\}/);
});

/** BibTeX's own count: every brace, whatever stands before it. True when none closes early and none is left open. */
function bracesBalance(text: string): boolean {
  let depth = 0;
  for (const c of text) {
    if (c === "{") depth++;
    else if (c === "}" && --depth < 0) return false;
  }
  return depth === 0;
}

test("a brace without its partner cannot break the BibTeX file", () => {
  assert.equal(texEscape("evidence {Ministry, 2004) shows"), "evidence \\textbraceleft{}Ministry, 2004) shows");
  assert.equal(texEscape("a } b { c"), "a \\textbraceright{} b \\textbraceleft{} c");
  assert.equal(texEscape("{a {b} c"), "\\textbraceleft{}a \\{b\\} c");
  assert.equal(texEscape("paired {x} stay"), "paired \\{x\\} stay");
  const bib = toBibtex([record({ title: "Best-evidence {Ministry of Education, 2004) suggests", source: "Journal {X", abstract: "An abstract with a stray } brace." }), record({ id: "W9" })]);
  assert.ok(bracesBalance(bib), "every brace in the file has its partner");
  assert.match(bib, /title = \{\{Best-evidence \\textbraceleft\{\}Ministry of Education, 2004\) suggests\}\}/);
});

test("a DOI or an address is written as it stands, except a brace without its partner", () => {
  // Zotero, biblatex and LaTeX's link packages read these fields as they are, so "_", "%", "#", "&" and "~" must not gain a backslash
  assert.equal(bibtexVerbatim("10.1007/978-981-16-6034-4_13"), "10.1007/978-981-16-6034-4_13");
  assert.equal(bibtexVerbatim("https://example.org/~a_b?x=1&y=50%25#top"), "https://example.org/~a_b?x=1&y=50%25#top");
  assert.equal(bibtexVerbatim("10.1002/(SICI)1097-4571(199009)41:6<391::AID-ASI1>3.0.CO;2-9"), "10.1002/(SICI)1097-4571(199009)41:6<391::AID-ASI1>3.0.CO;2-9");
  assert.equal(bibtexVerbatim("10.1000/a{b}c"), "10.1000/a{b}c");
  // BibTeX counts the braces all the same; one with no partner is written the way a web address writes it
  assert.equal(bibtexVerbatim("10.1000/a{b"), "10.1000/a%7Bb");
  assert.equal(bibtexVerbatim("10.1000/a}b{c"), "10.1000/a%7Db%7Bc");
  const bib = toBibtex([
    record({ doi: "10.1007/978-981-16-6034-4_13", url: "https://doi.org/10.1007/978-981-16-6034-4_13" }),
    record({ id: "W8", doi: null, url: "http://example.org/~lee/a_b.php?x=1&y=2%20z#s3" }),
    record({ id: "W9", doi: "10.1000/a{b_c", url: "https://doi.org/10.1000/a{b_c", source: "Food & Function" })
  ]);
  assert.ok(bib.includes("  doi = {10.1007/978-981-16-6034-4_13},\n  url = {https://doi.org/10.1007/978-981-16-6034-4_13}"));
  assert.ok(bib.includes("  url = {http://example.org/~lee/a_b.php?x=1&y=2%20z#s3}"));
  assert.ok(bib.includes("  doi = {10.1000/a%7Bb_c},\n  url = {https://doi.org/10.1000/a%7Bb_c}"));
  // Every other field is still escaped
  assert.ok(bib.includes("journal = {Food \\& Function}"));
  assert.ok(bracesBalance(bib), "every brace in the file has its partner");
});
