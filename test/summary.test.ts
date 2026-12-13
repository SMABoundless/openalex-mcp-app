import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { shownRange, summarize, SUMMARIZED_TOOLS } from "../ui/shared/utils/summary.js";
import type { PaginationInfo } from "../server/output-types.js";

const page = (patch: Partial<PaginationInfo> = {}): PaginationInfo =>
  ({ total: 1234, count: 25, page: 1, perPage: 25, hasMore: true, ...patch });

test("every tool with a view has a folded label of its own", () => {
  const source = readFileSync("server/resources/ui-resources.ts", "utf8");
  const views = [...source.matchAll(/"([a-z-]+)"[,\n]/g)].map((m) => m[1]).filter((v) => /^(search|get|group|analyze|resolve|query|find|keyword|snowball|export|read)/.test(v));
  assert.equal(views.length, 29);
  for (const view of views) {
    const tool = `openalex_${view.replace(/-/g, "_")}`;
    assert.ok(SUMMARIZED_TOOLS.includes(tool), `no folded label for ${tool}`);
  }
});

test("the range shown is left out when the whole set is on the page", () => {
  assert.equal(shownRange(page()), "showing 1–25");
  assert.equal(shownRange(page({ page: 3 })), "showing 51–75");
  assert.equal(shownRange(page({ total: 4, count: 4 })), null);
  assert.equal(shownRange(page({ cursorMode: true, count: 100 })), "showing 100");
});

test("a works search is labelled with its words, its count and its filter", () => {
  const s = summarize(
    "openalex_search_works",
    { pagination: page(), works: [], oql: null, reranked: false },
    { query: "open access", filter: "publication_year:2023" },
  );
  assert.equal(s.title, "Search: “open access”");
  assert.deepEqual(s.facts, ["1,234 works", "showing 1–25", "filter: publication_year:2023"]);
  assert.deepEqual(s.alerts, []);
});

test("a search with a filter and no words is labelled by the filter", () => {
  const s = summarize("openalex_search_authors", { pagination: page({ total: 1, count: 1 }), authors: [] }, { filter: "has_orcid:true" });
  assert.equal(s.title, "Search by filter: has_orcid:true");
  assert.deepEqual(s.facts, ["1 author"]);
});

test("a search that found nothing says so as a warning", () => {
  const s = summarize("openalex_search_works", { pagination: page({ total: 0, count: 0 }), works: [], oql: null, reranked: false }, { query: "zzz" });
  assert.deepEqual(s.facts, []);
  assert.deepEqual(s.alerts, [{ tone: "warn", text: "Nothing found" }]);
});

test("a reference check puts retractions and missing references in badges", () => {
  const s = summarize("openalex_resolve_references", {
    results: [],
    summary: { total: 12, matched: 7, likely: 2, possible: 2, not_found: 1, errors: 0, retracted: 1, withdrawn: 0 },
  });
  assert.equal(s.title, "Reference check");
  assert.deepEqual(s.facts, ["12 references", "9 found", "2 to check"]);
  assert.deepEqual(s.alerts, [{ tone: "bad", text: "1 retracted" }, { tone: "warn", text: "1 not found" }]);
});

test("a keyword search warns about missed seeds", () => {
  const s = summarize("openalex_keyword_search", {
    total: 500, text_only: 400, added_by_keywords: 100, filters: [], sample: [], oql: "",
    parts: [{ label: "Sleep" }, { label: "Students" }],
    seeds: { total: 3, found: 2, results: [], not_in_openalex: [] },
  });
  assert.equal(s.title, "Keyword search: Sleep + Students");
  assert.deepEqual(s.facts, ["500 works"]);
  assert.deepEqual(s.alerts, [{ tone: "warn", text: "1 seed missed" }]);
});

test("a long query is shortened in the title", () => {
  const s = summarize("openalex_search_works", { pagination: page(), works: [], oql: null, reranked: false }, { query: "x".repeat(300) });
  assert.ok(s.title.length < 90);
  assert.ok(s.title.endsWith("…”"));
});

test("data that does not fit, or an unknown tool, gets a plain label and no error", () => {
  assert.deepEqual(summarize("openalex_search_works", { nonsense: true }), { title: "Results", facts: [], alerts: [] });
  assert.deepEqual(summarize("openalex_unknown", {}), { title: "Results", facts: [], alerts: [] });
  assert.deepEqual(summarize("openalex_get_work", null), { title: "Results", facts: [], alerts: [] });
});

test("a query's folded line counts what the query returned, not always works", () => {
  const base = { oql: "get authors where h-index > 50", cost_usd: null, pagination: null, works: [], entities: [], table: null };
  const authors = summarize("openalex_query", { ...base, kind: "entities", entity: "authors", total: 1234 }, {});
  assert.deepEqual(authors.facts, ["1,234 authors"]);
  const one = summarize("openalex_query", { ...base, kind: "entities", entity: "countries", total: 1 }, {});
  assert.deepEqual(one.facts, ["1 country"]);
  const table = summarize(
    "openalex_query",
    { ...base, kind: "table", entity: "authors", total: 40, table: { columns: [], rows: [[], []] } },
    {},
  );
  assert.deepEqual(table.facts, ["40 authors", "2 rows"]);
  const works = summarize("openalex_query", { ...base, kind: "works", entity: "works", total: 1 }, {});
  assert.deepEqual(works.facts, ["1 work"]);
});

test("a folded author query warns when it includes past affiliations", () => {
  const data = { oql: "get authors at (I1)", cost_usd: null, pagination: null, works: [], entities: [], table: null, kind: "entities", entity: "authors", total: 9, note: "…" };
  assert.deepEqual(summarize("openalex_query", data, {}).alerts, [{ tone: "warn", text: "Includes past affiliations" }]);
  assert.deepEqual(summarize("openalex_query", { ...data, note: null }, {}).alerts, []);
});

test("a folded author query counts duplicate profiles on the page", () => {
  const e = (name: string, orcid: string | null, same?: string[]) => ({ id: name, name, works_count: null, cited_by_count: null, orcid, same_orcid_as: same });
  const data = {
    oql: "get authors", cost_usd: null, pagination: null, works: [], table: null, kind: "entities", entity: "authors", total: 4, note: null,
    entities: [e("A", "1", ["B", "C"]), e("B", "1", ["A", "C"]), e("C", "1", ["A", "B"]), e("D", "2")],
  };
  assert.deepEqual(summarize("openalex_query", data, {}).alerts, [{ tone: "warn", text: "2 duplicate profiles on this page" }]);
});
