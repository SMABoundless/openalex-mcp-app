import { test } from "node:test";
import assert from "node:assert/strict";
import {
  validationMessages,
  affiliationNote,
  isTableResponse,
  parseTable,
  parseEntities,
  formatMeasure,
  tableMarkdown,
  entityLine,
  limitRows
} from "../server/services/format-query.js";

const oneSplit = {
  meta: {
    count: 3729,
    more_groups: false,
    measures: [{ key: "count", oql: "count" }, { key: "mean_cited_by_count", oql: "mean citations" }, { key: "percent_open_access_is_oa", oql: "percent open access" }],
    splits: [{ oql: "year" }]
  },
  summary: { all: { key: "all", count: 3729, mean_cited_by_count: 4.207, percent_open_access_is_oa: 73.4738 } },
  group_by: [
    { key: "2023", key_display_name: "2023", count: 681, mean_cited_by_count: 10.6417, percent_open_access_is_oa: 70 },
    { key: "2024", key_display_name: "2024", count: 710, mean_cited_by_count: null, percent_open_access_is_oa: 75.5 }
  ],
  results: []
};

test("validationMessages reads the fix hints from a refused query", () => {
  const body = JSON.stringify({ validation: { valid: false, errors: [{ type: "parse_error", message: 'unknown entity type "nonsense"  Fix: write `get works ...`' }] } });
  assert.deepEqual(validationMessages(body), ['unknown entity type "nonsense" Fix: write `get works ...`']);
  assert.deepEqual(validationMessages("not json"), []);
  assert.deepEqual(validationMessages("{}"), []);
});

test("a response is a table when it reports measures", () => {
  assert.equal(isTableResponse(oneSplit), true);
  assert.equal(isTableResponse({ meta: { count: 5 }, results: [{ id: "x" }] }), false);
});

test("parseTable reads columns, rows and the whole-set row", () => {
  const table = parseTable(oneSplit);
  assert.deepEqual(table.splits, ["year"]);
  assert.deepEqual(table.measures.map(m => m.label), ["count", "mean citations", "percent open access"]);
  assert.equal(table.rows.length, 2);
  assert.deepEqual(table.rows[1].values, { count: 710, mean_cited_by_count: null, percent_open_access_is_oa: 75.5 });
  assert.equal(table.summary?.count, 3729);
  assert.equal(table.more_rows, false);
});

test("parseTable keeps the nested rows of a two-way split and copes with no split", () => {
  const twoSplits = {
    meta: { count: 10, measures: [{ key: "count", oql: "count" }], splits: [{ oql: "country" }, { oql: "year" }], more_groups: true },
    group_by: [{
      key: "https://openalex.org/countries/US", key_display_name: "United States", count: 6,
      groups: [{ key: "2024", key_display_name: "2024", count: 4 }, { key: "2025", key_display_name: "2025", count: 2 }]
    }]
  };
  const table = parseTable(twoSplits);
  assert.deepEqual(table.splits, ["country", "year"]);
  assert.equal(table.rows[0].groups?.length, 2);
  assert.equal(table.rows[0].groups?.[1].values.count, 2);
  assert.equal(table.summary, null);
  assert.equal(table.more_rows, true);

  const noSplit = parseTable({ meta: { count: 5, measures: [{ key: "count", oql: "count" }], splits: [] }, summary: { all: { count: 5 } }, group_by: [] });
  assert.deepEqual(noSplit.rows, []);
  assert.deepEqual(noSplit.summary, { count: 5 });
});

test("formatMeasure shows whole numbers, decimals, percents and missing values", () => {
  assert.equal(formatMeasure({ key: "count", label: "count" }, 21164), "21,164");
  assert.equal(formatMeasure({ key: "mean_fwci", label: "mean FWCI" }, 1.6618), "1.66");
  assert.equal(formatMeasure({ key: "percent_open_access_is_oa", label: "percent open access" }, 73.4738), "73.47%");
  assert.equal(formatMeasure({ key: "mean_fwci", label: "mean FWCI" }, null), "n/a");
});

test("tableMarkdown lists the whole set, then each row with its ID when it is an entity", () => {
  const text = tableMarkdown(parseTable(oneSplit));
  assert.match(text, /^\*\*All works:\*\* count 3,729 · mean citations 4\.21 · percent open access 73\.47%/);
  assert.match(text, /By year:\n- 2023: count 681 · mean citations 10\.64 · percent open access 70%/);
  assert.match(text, /- 2024: count 710 · mean citations n\/a/);

  const nested = tableMarkdown(parseTable({
    meta: { measures: [{ key: "count", oql: "count" }], splits: [{ oql: "country" }, { oql: "year" }] },
    group_by: [{
      key: "https://openalex.org/countries/US", key_display_name: "United States", count: 30,
      groups: Array.from({ length: 12 }, (_, i) => ({ key: String(2010 + i), key_display_name: String(2010 + i), count: i }))
    }]
  }));
  assert.match(nested, /By country, then year:\n- United States \[countries\/US\]: count 30\n  - 2010: count 0/);
  assert.match(nested, /  - and 2 more/);
});

test("parseEntities and entityLine cope with records that lack counts", () => {
  const entities = parseEntities([
    { id: "https://openalex.org/I1", display_name: "Example University", works_count: 1200, cited_by_count: 34000 },
    { id: "https://openalex.org/fields/17", display_name: "Computer Science" }
  ]);
  assert.equal(entityLine(entities[0], 1), "1. **Example University**\n   1,200 works · 34,000 citations · I1");
  assert.equal(entityLine(entities[1], 2), "2. **Computer Science**\n   fields/17");
});

test("limitRows caps rows at every level and says when it cut", () => {
  const row = (key: string, inner = 0) => ({
    key, name: key, values: { count: 1 },
    ...(inner > 0 ? { groups: Array.from({ length: inner }, (_, i) => ({ key: `${key}-${i}`, name: `${i}`, values: { count: 1 } })) } : {})
  });
  const table = { splits: ["country", "year"], measures: [{ key: "count", label: "count" }], rows: [row("a", 5), row("b", 2), row("c"), row("d")], summary: null, more_rows: false };
  const cut = limitRows(table, 3);
  assert.equal(cut.rows.length, 3);
  assert.equal(cut.rows[0].groups?.length, 3);
  assert.equal(cut.rows[1].groups?.length, 2);
  assert.equal(cut.more_rows, true);

  const whole = limitRows(table, 10);
  assert.equal(whole.rows.length, 4);
  assert.equal(whole.more_rows, false);
});

test("author records carry an h-index and where the author works now", () => {
  const [author] = parseEntities([{
    id: "https://openalex.org/A1", display_name: "Ada Example", works_count: 10, cited_by_count: 200,
    summary_stats: { h_index: 7 },
    last_known_institutions: [{ display_name: "Example University" }, { display_name: "Sample Hospital" }]
  }]);
  assert.equal(author.h_index, 7);
  assert.deepEqual(author.current_institutions, ["Example University", "Sample Hospital"]);
  assert.equal(entityLine(author, 1), "1. **Ada Example**\n   10 works · 200 citations · h-index 7 · now at Example University; Sample Hospital · A1");
});

test("a query for authors 'at' an institution carries a caution about past affiliations", () => {
  const ever = "/authors?filter=affiliations.institution.lineage:I111979921,summary_stats.h_index:%3E100";
  const now = "/authors?filter=last_known_institutions.lineage:I111979921,summary_stats.h_index:%3E100";
  assert.match(affiliationNote("authors", ever) ?? "", /ever listed the institution/);
  assert.match(affiliationNote("authors", "/authors?filter=summary_stats.h_index:%3E100%2Caffiliations.institution.id:I1") ?? "", /ever/);
  assert.equal(affiliationNote("authors", now), null);
  assert.equal(affiliationNote("works", ever), null);
  assert.equal(affiliationNote("authors", undefined), null);
});

test("an author's institutions are shown once each and capped at three", () => {
  const [author] = parseEntities([{
    id: "https://openalex.org/A2", display_name: "Ben Sample",
    last_known_institutions: ["Example University", "Lab One", "Example University", "Lab Two", "Lab Three"].map(display_name => ({ display_name }))
  }]);
  assert.deepEqual(author.current_institutions, ["Example University", "Lab One", "Lab Two", "Lab Three"]);
  assert.equal(entityLine(author, 1), "1. **Ben Sample**\n   now at Example University; Lab One; Lab Two and 1 more · A2");
});

test("author records sharing an ORCID are marked as the same person", () => {
  const entities = parseEntities([
    { id: "https://openalex.org/A1", display_name: "Michael Henry Schmitt", orcid: "https://orcid.org/0000-0002-1825-0097" },
    { id: "https://openalex.org/A2", display_name: "M. H. Schmitt", orcid: "https://orcid.org/0000-0002-1825-0097" },
    { id: "https://openalex.org/A3", display_name: "M. Schmitt", orcid: "0000-0002-1825-0097" },
    { id: "https://openalex.org/A4", display_name: "M. Schmitt", orcid: null },
    { id: "https://openalex.org/A5", display_name: "Someone Else", orcid: "https://orcid.org/0000-0001-5109-370X" }
  ]);
  assert.equal(entities[0].orcid, "0000-0002-1825-0097");
  assert.deepEqual(entities[0].same_orcid_as, ["M. H. Schmitt", "M. Schmitt"]);
  assert.deepEqual(entities[2].same_orcid_as, ["Michael Henry Schmitt", "M. H. Schmitt"]);
  assert.equal(entities[3].orcid, undefined);
  assert.equal(entities[3].same_orcid_as, undefined);
  assert.equal(entities[4].orcid, "0000-0001-5109-370X");
  assert.equal(entities[4].same_orcid_as, undefined);
  assert.equal(entityLine(entities[1], 2), "2. **M. H. Schmitt**\n   ORCID 0000-0002-1825-0097 · A2 · SAME PERSON as Michael Henry Schmitt and M. Schmitt (shared ORCID)");
});
