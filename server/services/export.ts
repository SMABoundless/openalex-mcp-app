// Exporting works as RIS, BibTeX or CSV, for reference managers and screening tools.
//
// These files are read by other people's software (Zotero, EndNote, Covidence,
// Rayyan), so the format details are the feature. The ones that bite:
//   - RIS tags are `XX  - value` with TWO spaces before the dash, records end
//     with `ER  - `, and lines end with CRLF.
//   - RIS and BibTeX want authors as "Surname, Given", and a group's name whole.
//   - BibTeX lowercases a title unless it is brace-protected, and treats several
//     characters as syntax.
//   - CSV needs quoting per RFC 4180.
// The approach follows the ReviewSeed MCP app's export, adapted to OpenAlex records.
//
// Pure (no network), so it can be tested directly.
import type { Work } from "../types.js";
import { reconstructAbstract } from "./format-utils.js";
import { fullTextConfig, fullTextUrl, type FullTextConfig } from "./full-text.js";
import { bibtexName, isEtAl, splitName, surnameFirst } from "./names.js";
import { shortId } from "./openalex-client.js";

export { surnameFirst };

const CRLF = "\r\n";

export type ExportFormat = "ris" | "bibtex" | "csv";

/** One work, reduced to what the export formats carry. */
export interface ExportRecord {
  id: string;
  doi: string | null;
  pmid: string | null;
  title: string;
  /** As OpenAlex displays them, e.g. "Heather Piwowar" */
  authors: string[];
  type: string | null;
  source: string | null;
  year: number | null;
  date: string | null;
  volume: string | null;
  issue: string | null;
  firstPage: string | null;
  lastPage: string | null;
  language: string | null;
  abstract: string | null;
  url: string;
  citedByCount: number;
  oaStatus: string | null;
}

/** Fields to request from OpenAlex for an export. */
export const EXPORT_FIELDS = [
  "id", "doi", "ids", "display_name", "type", "publication_year", "publication_date", "authorships",
  "primary_location", "biblio", "language", "abstract_inverted_index", "cited_by_count", "open_access"
].join(",");

/** A DOI without its resolver prefix. */
export function bareDoi(doi: string | null | undefined): string | null {
  const bare = (doi ?? "").trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, "");
  return bare || null;
}

export function toExportRecord(work: Work, options: { abstracts: boolean }): ExportRecord {
  const doi = bareDoi(work.doi);
  const pmid = (work.ids?.pmid ?? "").match(/(\d+)\/?$/)?.[1] ?? null;
  const id = shortId(work.id);
  return {
    id,
    doi,
    pmid,
    title: work.display_name || work.title || "Untitled",
    authors: (work.authorships ?? []).map(a => a.author?.display_name ?? "").filter(Boolean),
    type: work.type ?? null,
    source: work.primary_location?.source?.display_name ?? null,
    year: work.publication_year ?? null,
    date: work.publication_date ?? null,
    volume: work.biblio?.volume ?? null,
    issue: work.biblio?.issue ?? null,
    firstPage: work.biblio?.first_page ?? null,
    lastPage: work.biblio?.last_page ?? null,
    language: (work as Work & { language?: string | null }).language ?? null,
    abstract: options.abstracts ? reconstructAbstract(work.abstract_inverted_index) : null,
    url: doi ? `https://doi.org/${doi}` : work.primary_location?.landing_page_url ?? `https://openalex.org/${id}`,
    citedByCount: work.cited_by_count ?? 0,
    oaStatus: work.open_access?.oa_status ?? null
  };
}

// ============================================
// RIS
// ============================================

const RIS_TYPES: Record<string, string> = {
  article: "JOUR", review: "JOUR", letter: "JOUR", editorial: "JOUR", erratum: "JOUR", retraction: "JOUR",
  "peer-review": "JOUR", "book-review": "JOUR", "conference-abstract": "JOUR", "data-paper": "JOUR", "software-paper": "JOUR",
  "conference-paper": "CONF", preprint: "UNPB", book: "BOOK", "book-chapter": "CHAP", dissertation: "THES",
  dataset: "DATA", software: "COMP", report: "RPRT", standard: "STAND", "reference-entry": "ENCYC"
};

/** RIS reference type for an OpenAlex work type; GEN when there is no close match. */
export function risType(type: string | null): string {
  return RIS_TYPES[type ?? ""] ?? "GEN";
}

const oneLine = (text: string): string => text.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
const risLine = (tag: string, value: string): string => `${tag}  - ${oneLine(value)}`;

function risRecord(r: ExportRecord): string {
  const lines = [risLine("TY", risType(r.type)), risLine("TI", r.title)];
  for (const author of r.authors) if (!isEtAl(author)) lines.push(risLine("AU", surnameFirst(author)));
  if (r.source) lines.push(risLine("T2", r.source));
  if (r.year != null) lines.push(risLine("PY", String(r.year)));
  if (r.date) lines.push(risLine("DA", r.date.replace(/-/g, "/")));
  if (r.volume) lines.push(risLine("VL", r.volume));
  if (r.issue) lines.push(risLine("IS", r.issue));
  if (r.firstPage) lines.push(risLine("SP", r.firstPage));
  if (r.lastPage && r.lastPage !== r.firstPage) lines.push(risLine("EP", r.lastPage));
  if (r.abstract) lines.push(risLine("AB", r.abstract));
  if (r.doi) lines.push(risLine("DO", r.doi));
  if (r.language) lines.push(risLine("LA", r.language));
  lines.push(risLine("AN", r.id), risLine("DB", "OpenAlex"), risLine("UR", r.url), "ER  - ");
  return lines.join(CRLF);
}

export function toRis(records: ExportRecord[]): string {
  if (records.length === 0) return "";
  return records.map(risRecord).join(CRLF + CRLF) + CRLF;
}

// ============================================
// BibTeX
// ============================================

// A backslash must become \textbackslash{}, but that text contains braces the
// next rule would escape again. So backslashes wait on a marker with no special
// characters and are put back last.
const BACKSLASH_MARKER = "\u0000BS\u0000";
// A brace with no partner waits on a marker too, and is written as a command
const LONE_OPEN_MARKER = "\u0000LB\u0000";
const LONE_CLOSE_MARKER = "\u0000RB\u0000";

/**
 * The braces in a text that have no partner. BibTeX counts braces even after
 * a backslash, so "\{" on its own would leave the field open, and "\}"
 * would close it early: either way the rest of the file is misread.
 */
function loneBraces(chars: string[]): Set<number> {
  const lone = new Set<number>();
  const open: number[] = [];
  chars.forEach((c, i) => {
    if (c === "{") open.push(i);
    else if (c === "}" && open.pop() === undefined) lone.add(i);
  });
  for (const i of open) lone.add(i);
  return lone;
}

/** Escapes the characters TeX treats as syntax. Paired braces become \{ and \}; a lone one becomes a command. */
export function texEscape(text: string): string {
  const chars = [...text];
  const lone = loneBraces(chars);
  return chars
    .map((c, i) => (lone.has(i) ? (c === "{" ? LONE_OPEN_MARKER : LONE_CLOSE_MARKER) : c))
    .join("")
    .replace(/\\/g, BACKSLASH_MARKER)
    .replace(/([&%$#_{}])/g, "\\$1")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/\^/g, "\\textasciicircum{}")
    .split(BACKSLASH_MARKER).join("\\textbackslash{}")
    .split(LONE_OPEN_MARKER).join("\\textbraceleft{}")
    .split(LONE_CLOSE_MARKER).join("\\textbraceright{}");
}

/**
 * A DOI or an address for a BibTeX field. Zotero, biblatex and the LaTeX
 * packages that make links read these fields as they stand, so nothing in
 * them is escaped: "\_" would reach the reader as a backslash in the link.
 * BibTeX still counts their braces, though, and one with no partner would
 * leave the field open or close it early. Such a brace is written as %7B or
 * %7D, the way a web address writes a brace, so a link made from the field
 * still leads to the same place.
 */
export function bibtexVerbatim(value: string): string {
  const chars = [...value];
  const lone = loneBraces(chars);
  return chars.map((c, i) => (lone.has(i) ? (c === "{" ? "%7B" : "%7D") : c)).join("");
}

const BIBTEX_TYPES: Record<string, string> = {
  article: "article", review: "article", letter: "article", editorial: "article", erratum: "article",
  "book-review": "article", "conference-abstract": "article", "data-paper": "article", "software-paper": "article",
  "conference-paper": "inproceedings", book: "book", "book-chapter": "incollection", dissertation: "phdthesis", report: "techreport", preprint: "unpublished"
};

export function bibtexType(type: string | null): string {
  return BIBTEX_TYPES[type ?? ""] ?? "misc";
}

/** The most letters of a name a citation key carries; a group's name can run to a line. */
const KEY_NAME_LETTERS = 24;

/**
 * Citation key: first author's surname, year and OpenAlex ID. The ID is there
 * because surname and year collide in any sizeable set, and BibTeX silently
 * drops a reference whose key is a duplicate. Only the ID's letters and digits
 * go in: a comma, a brace or a space in a key breaks the entry it heads.
 */
export function bibtexKey(r: ExportRecord): string {
  const surname = splitName(r.authors[0] ?? "").family
    .normalize("NFKD").replace(/[^A-Za-z]/g, "").toLowerCase().slice(0, KEY_NAME_LETTERS) || "anon";
  const id = String(r.id ?? "").replace(/[^A-Za-z0-9]/g, "");
  return `${surname}${r.year ?? "nd"}${id ? `-${id}` : ""}`;
}

/** a, b, … z, aa, ab, … */
function keySuffix(n: number): string {
  let s = "";
  let i = n;
  do {
    s = String.fromCharCode(97 + (i % 26)) + s;
    i = Math.floor(i / 26) - 1;
  } while (i >= 0);
  return s;
}

/**
 * A key for each record, no two the same whatever their case (BibTeX does not
 * tell "Lee2020" from "lee2020"). A record whose key is taken gets a, b, c… after it.
 */
export function bibtexKeys(records: ExportRecord[]): string[] {
  const used = new Set<string>();
  return records.map(r => {
    const base = bibtexKey(r);
    let key = base;
    for (let n = 0; used.has(key.toLowerCase()); n++) key = `${base}${keySuffix(n)}`;
    used.add(key.toLowerCase());
    return key;
  });
}

function bibtexEntry(r: ExportRecord, key: string): string {
  const type = bibtexType(r.type);
  const fields: [string, string][] = [];
  // The extra braces keep the title's capitals
  fields.push(["title", `{${texEscape(oneLine(r.title))}}`]);
  if (r.authors.length > 0) fields.push(["author", r.authors.map(a => bibtexName(a, texEscape)).join(" and ")]);
  if (r.source) {
    const field = type === "article" ? "journal" : type === "incollection" || type === "inproceedings" ? "booktitle" : type === "techreport" ? "institution" : type === "phdthesis" ? "school" : "howpublished";
    fields.push([field, texEscape(r.source)]);
  }
  if (r.year != null) fields.push(["year", String(r.year)]);
  if (r.volume) fields.push(["volume", texEscape(r.volume)]);
  if (r.issue) fields.push(["number", texEscape(r.issue)]);
  if (r.firstPage) fields.push(["pages", texEscape(r.lastPage && r.lastPage !== r.firstPage ? `${r.firstPage}--${r.lastPage}` : r.firstPage)]);
  // A DOI and an address are written as they stand: see bibtexVerbatim
  if (r.doi) fields.push(["doi", bibtexVerbatim(r.doi)]);
  fields.push(["url", bibtexVerbatim(r.url)]);
  if (type === "unpublished") fields.push(["note", "Preprint"]);
  if (r.abstract) fields.push(["abstract", texEscape(oneLine(r.abstract))]);
  return `@${type}{${key},\n${fields.map(([k, v]) => `  ${k} = {${v}}`).join(",\n")}\n}`;
}

export function toBibtex(records: ExportRecord[]): string {
  if (records.length === 0) return "";
  const keys = bibtexKeys(records);
  return records.map((r, i) => bibtexEntry(r, keys[i])).join("\n\n") + "\n";
}

// ============================================
// CSV
// ============================================

/**
 * The CSV's columns. The full-text column is named for where its links go:
 * full_text_libkey for LibKey, full_text_link for a library's own resolver.
 * It is left out when full-text links are turned off.
 */
export function csvColumns(config: FullTextConfig = fullTextConfig()): string[] {
  const fullText = config.mode === "off" ? [] : [config.mode === "resolver" ? "full_text_link" : "full_text_libkey"];
  return [
    "openalex_id", "type", "title", "authors", "source", "year", "date", "volume", "issue", "pages",
    "doi", "pmid", "cited_by_count", "open_access", "url", ...fullText, "abstract"
  ];
}

/** RFC 4180: quote a value that holds a comma, quote or line break, doubling its quotes. */
export function csvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function toCsv(records: ExportRecord[], config: FullTextConfig = fullTextConfig()): string {
  const rows = [csvColumns(config).join(",")];
  const linked = config.mode !== "off";
  for (const r of records) {
    rows.push([
      r.id,
      r.type ?? "",
      r.title,
      r.authors.join("; "),
      r.source ?? "",
      r.year != null ? String(r.year) : "",
      r.date ?? "",
      r.volume ?? "",
      r.issue ?? "",
      r.firstPage ? (r.lastPage && r.lastPage !== r.firstPage ? `${r.firstPage}-${r.lastPage}` : r.firstPage) : "",
      r.doi ?? "",
      r.pmid ?? "",
      String(r.citedByCount),
      r.oaStatus ?? "",
      r.url,
      ...(linked ? [fullTextUrl({
        doi: r.doi, pmid: r.pmid, title: r.title, journal: r.source, year: r.year, author: r.authors[0],
        volume: r.volume, issue: r.issue, firstPage: r.firstPage, type: r.type, id: r.id
      }, config) ?? ""] : []),
      r.abstract ?? ""
    ].map(csvCell).join(","));
  }
  // Some parsers drop the last row without a final line break
  return rows.join(CRLF) + CRLF;
}

// ============================================
// Deduplication and file details
// ============================================

export interface DedupeResult {
  records: ExportRecord[];
  /** IDs dropped as duplicates, so the count can be checked */
  removedIds: string[];
}

/**
 * Removes repeats within one export: first by DOI, then by OpenAlex ID.
 * A preprint and its published article have different DOIs and separate
 * OpenAlex records, so they are both kept; merging those is a screening-tool job.
 */
export function dedupeRecords(records: ExportRecord[]): DedupeResult {
  const seenDoi = new Set<string>();
  const seenId = new Set<string>();
  const kept: ExportRecord[] = [];
  const removedIds: string[] = [];
  for (const r of records) {
    const doi = r.doi?.toLowerCase() ?? "";
    if ((doi && seenDoi.has(doi)) || seenId.has(r.id)) {
      removedIds.push(r.id);
      continue;
    }
    if (doi) seenDoi.add(doi);
    seenId.add(r.id);
    kept.push(r);
  }
  return { records: kept, removedIds };
}

/** "W1 ×3, W2": the works that turned up more than once, with how many repeats of each were dropped. */
export function summariseRepeats(removedIds: string[]): string {
  const counts = new Map<string, number>();
  for (const id of removedIds) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...counts].map(([id, n]) => (n > 1 ? `${id} ×${n}` : id)).join(", ");
}

const FILE_DETAILS: Record<ExportFormat, { extension: string; mimeType: string; label: string }> = {
  ris: { extension: "ris", mimeType: "application/x-research-info-systems", label: "RIS" },
  bibtex: { extension: "bib", mimeType: "application/x-bibtex", label: "BibTeX" },
  csv: { extension: "csv", mimeType: "text/csv", label: "CSV" }
};

export function exportFile(records: ExportRecord[], format: ExportFormat, date: Date = new Date()): {
  content: string; filename: string; mimeType: string; label: string;
} {
  const details = FILE_DETAILS[format];
  const content = format === "ris" ? toRis(records) : format === "bibtex" ? toBibtex(records) : toCsv(records);
  return {
    content,
    filename: `openalex-export-${date.toISOString().slice(0, 10)}.${details.extension}`,
    mimeType: details.mimeType,
    label: details.label
  };
}

/** Sorts mixed identifiers into the OpenAlex filter each kind needs. */
export function groupIdentifiers(ids: string[]): { openalex_id: string[]; doi: string[]; pmid: string[]; pmcid: string[]; unknown: string[] } {
  const out = { openalex_id: [] as string[], doi: [] as string[], pmid: [] as string[], pmcid: [] as string[], unknown: [] as string[] };
  for (const raw of ids) {
    const id = raw.trim();
    const openalex = id.match(/^(?:https?:\/\/openalex\.org\/)?(W\d+)$/i);
    const doi = bareDoi(id.replace(/^doi:\s*/i, ""));
    const pmcid = id.match(/^(?:pmcid:\s*)?(PMC\d+)$/i);
    const pmid = id.match(/^(?:pmid:\s*)?(\d{4,9})$/i);
    if (openalex) out.openalex_id.push(openalex[1].toUpperCase());
    else if (doi && /^10\.\d{4,9}\/\S+$/.test(doi)) out.doi.push(doi);
    else if (pmcid) out.pmcid.push(pmcid[1].toUpperCase());
    else if (pmid) out.pmid.push(pmid[1]);
    else if (id) out.unknown.push(id);
  }
  return out;
}
