// The reference checker with an API key: citations go to OpenAlex's reference
// check, and the app's own matching takes over when that fails.
import { TEST_KEY } from "../helpers/with-key.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { get, list, referenceCheck, startHarness, textOf, work, type Call, type Harness, type Route } from "../helpers/harness.js";
import type { ResolveReferencesOutput } from "../../server/output-types.js";

const url = (n: number): string => `https://openalex.org/W${n}`;
const checkedWork = (n: number, over: Record<string, unknown> = {}) => ({
  id: url(n), doi: `https://doi.org/10.1234/example.${n}`, title: `Example work ${n}`, publication_year: 2020 + (n % 5),
  authors: [`Ada Example${n}`], source: "Journal of Examples", is_retracted: false, is_pulled: false, ...over,
});
const result = (over: Record<string, unknown> = {}) => ({
  raw_reference_string: "", status: "found", matched_on: "text", match_probability: 1, work_id: null, work: null,
  differences: [], identifiers: [], text_searched: true, note: null, ...over,
});
const citation = (n: number, tail = ""): string => `Example${n} A. Example work ${n} about things. J Examples. 202${n % 5}.${tail}`;

/** The full records asked for by ID in one list */
const records = (over: Record<number, Record<string, unknown>> = {}): Route => ({
  name: "full records",
  match: get("/works", { filter: /^openalex_id:/, include_pulled: "true" }),
  reply: (call: Call) => list((call.url.searchParams.get("filter") ?? "").replace("openalex_id:", "").split("|").map(id => {
    const n = Number(id.slice(1));
    return work(n, over[n]);
  })),
});
const replies = (results: unknown[]): Route => ({ name: "reference check", match: referenceCheck, reply: { meta: { count: results.length }, results } });

async function check(routes: Route[], references: string[], run: (o: { data: ResolveReferencesOutput; text: string; calls: Call[]; isError: boolean }) => void): Promise<void> {
  const h: Harness = await startHarness(routes);
  try {
    const r = await h.client.callTool({ name: "openalex_resolve_references", arguments: { references } });
    run({ data: r.structuredContent as unknown as ResolveReferencesOutput, text: textOf(r), calls: h.calls, isError: r.isError === true });
    assert.deepEqual(h.unmatched.map(c => `${c.method} ${c.url.pathname}${c.url.search}`), [], "requests with no canned reply");
  } finally {
    await h.close();
  }
}
const sentLists = (calls: Call[]): Call[] => calls.filter(referenceCheck);

test("citations go to the reference check in one list, bare identifiers to the free lookup, and the order is kept", async () => {
  await check([
    replies([
      result({ work_id: url(1), work: checkedWork(1), identifiers: [{ type: "doi", value: "10.9/other", status: "mismatch", work_id: url(9), work: checkedWork(9) }], note: "The printed DOI 10.9/other belongs to a different work." }),
      result({ status: "uncertain", work_id: url(2), work: checkedWork(2), differences: ["authors"], note: "None of the authors printed is an author of this work." }),
      result({ status: "not_found", matched_on: null, note: "Not found in OpenAlex." }),
      result({ work_id: url(4), work: checkedWork(4), differences: ["year"], note: "The year printed is 2019, this work's is 2024." }),
    ]),
    records(),
    { name: "bare DOI", match: get("/works/https://doi.org/10.1234/example.3"), reply: work(3) },
  ], [citation(1, "\n doi:10.9/other"), "10.1234/example.3", citation(2), "Nobody N. A paper that was never written. 2024.", citation(4)], ({ data, text, calls }) => {
    assert.deepEqual(data.results.map(r => [r.index, r.status, r.method, r.work?.id ?? null]), [
      [1, "matched", "reference_text", url(1)], [2, "matched", "doi", url(3)], [3, "possible", "reference_text", url(2)],
      [4, "not_found", null, null], [5, "matched", "reference_text", url(4)],
    ]);
    assert.deepEqual(data.results.map(r => r.problems.map(p => p.label)), [["DOI belongs to another work"], [], ["Authors differ"], [], ["Year differs"]]);
    assert.equal(data.results[0].work?.cited_by_count, 10, "the full record fills in what the check leaves out");
    assert.equal(data.notice, null);
    assert.equal(data.summary.matched, 3);
    assert.equal(data.summary.with_problems, 2);

    const [sent, ...more] = sentLists(calls);
    assert.equal(more.length, 0);
    assert.deepEqual(sent.body, { references: [`${citation(1)} doi:10.9/other`, citation(2), "Nobody N. A paper that was never written. 2024.", citation(4)] });
    assert.equal(sent.headers.get("authorization"), `Bearer ${TEST_KEY}`);
    assert.equal(sent.url.search, "", "the key is not in the address");
    assert.equal(calls.filter(get("/works")).length, 1, "one list for all the full records");

    assert.match(text, /3 found \(2 with errors\), 0 likely, 1 possible, 1 not found\./);
    assert.match(text, /1\. \*\*Found\*\* · DOI belongs to another work/);
    assert.match(text, /10\.9\/other leads to “Example work 9” \(2024\)\./);
    assert.ok(!text.includes(TEST_KEY));
  });
});

test("a retraction is flagged from either record, though the check's own note is silent about it", async () => {
  await check([
    replies([result({ work_id: url(1), work: checkedWork(1, { is_retracted: true, is_pulled: true }) }), result({ work_id: url(2), work: checkedWork(2) }), result({ work_id: url(3), work: checkedWork(3) })]),
    records({ 2: { is_pulled: true }, 3: { display_name: "RETRACTED: Example work 3" } }),
  ], [citation(1), citation(2), citation(3)], ({ data, text }) => {
    assert.deepEqual(data.results.map(r => [r.is_retracted, r.is_withdrawn]), [[true, false], [false, true], [true, false]]);
    assert.equal(data.summary.retracted, 2);
    assert.match(text, /· RETRACTED/);
    assert.match(data.results[0].notes[0], /has been retracted/);
  });
});

test("when the full records cannot be read, the paid results are kept and nothing is made up", async () => {
  await check([
    replies([result({ work_id: url(1), work: checkedWork(1) })]),
    { name: "records fail", match: get("/works", { filter: /^openalex_id:/ }), reply: { error: "down" }, status: 500 },
  ], [citation(1)], ({ data, text }) => {
    assert.equal(data.results[0].status, "matched");
    assert.equal(data.results[0].work_is_basic, true);
    assert.equal(data.results[0].work?.title, "Example work 1");
    assert.doesNotMatch(text, /cited by|closed access/);
  });
});

const titleSearch = (n: number): Route => ({
  name: "title search", match: get("/works", { filter: /^title\.search:/ }),
  reply: list([work(n, { display_name: `Example work ${n} about things`, publication_year: 2020 + (n % 5) })]),
});

test("when the reference check is down, the app's own check takes over and says so", async () => {
  await check([
    { name: "overloaded", match: referenceCheck, reply: { error: "search_overloaded" }, status: 503 },
    { name: "by DOI", match: get("/works/https://doi.org/10.1234/example.2"), reply: work(2) },
    titleSearch(1),
  ], [citation(1), citation(2, " doi:10.1234/example.2")], ({ data, text, isError }) => {
    assert.equal(isError, false);
    assert.deepEqual(data.results.map(r => [r.status, r.method]), [["likely", "title_search"], ["matched", "doi"]]);
    assert.match(data.notice ?? "", /^The references were checked by this app's simpler check, not OpenAlex's reference check: OpenAlex API error \(503\)/);
    assert.match(data.notice ?? "", /can miss a wrong title, author or year/);
    assert.ok(text.includes(data.notice!));
  });
});

test("a list the budget does not cover is not sent again and again", async () => {
  await check([
    { name: "no credit", match: referenceCheck, reply: { error: "Too many requests", reason: "insufficient_credits" }, status: 429, headers: { "x-ratelimit-remaining-usd": "0.001", "x-ratelimit-limit-usd": "1" } },
    { name: "by DOI", match: get("/works/https://doi.org/10.1234/example.2"), reply: work(2) },
  ], [citation(2, " doi:10.1234/example.2")], ({ data, calls }) => {
    assert.equal(sentLists(calls).length, 1);
    assert.equal(data.results[0].status, "matched", "a DOI is still looked up, which is free");
    assert.match(data.notice ?? "", /^Reference 1 was checked .*does not cover this request/);
  });
});

test("only the references OpenAlex could not check, or would not accept, are checked by the app", async () => {
  const long = `${citation(1)} ${"x".repeat(1000)} doi:10.1234/example.1`;
  await check([
    replies([result({ work_id: url(2), work: checkedWork(2) }), result({ status: "error", matched_on: null })]),
    records(),
    { name: "by DOI", match: get("/works/https://doi.org/10.1234/example.1"), reply: work(1) },
    titleSearch(3),
  ], [long, citation(2), citation(3)], ({ data, calls }) => {
    assert.deepEqual((sentLists(calls)[0].body?.references as string[]).length, 2);
    assert.deepEqual(data.results.map(r => r.method), ["doi", "reference_text", "title_search"]);
    assert.match(data.notice ?? "", /Reference 1 was checked by .*3 to 1,000 characters\. Reference 3 was checked by .*OpenAlex reported an error\./);
  });
});

test("an incomplete reply is not matched to the wrong references", async () => {
  await check([replies([result({ work_id: url(9), work: checkedWork(9) })]), titleSearch(1)], [citation(1), citation(1)], ({ data }) => {
    assert.ok(data.results.every(r => r.method === "title_search"));
    assert.match(data.notice ?? "", /incomplete list/);
  });
});

test("a hundred references go in one list; the text stays short, and names what is wrong", async () => {
  const n = Array.from({ length: 100 }, (_, i) => i + 1);
  await check([
    replies(n.map(i => result({ work_id: url(i), work: checkedWork(i), differences: i === 60 ? ["year"] : [] }))),
    records(),
  ], n.map(i => citation(i)), ({ data, text, calls }) => {
    assert.equal(data.results.length, 100);
    assert.equal(calls.length, 2);
    assert.ok(text.length < 20_000, `${text.length} characters`);
    assert.match(text, /\n60\. \*\*Found\*\* · Year differs\n/);
    assert.match(text, /\n61\. \*\*Found\*\* Example work 61 \(2021\) · /);
  });
});

test("after a failure, a long list of citations is searched for only in part, and the rest are not called missing", async () => {
  await check([
    { name: "down", match: referenceCheck, reply: { error: "unavailable" }, status: 503 },
    titleSearch(1),
  ], Array.from({ length: 30 }, () => citation(1)), ({ data }) => {
    assert.equal(data.summary.likely, 25);
    assert.equal(data.summary.errors, 5);
    assert.equal(data.summary.not_found, 0);
    assert.match(data.results.find(r => r.status === "error")!.notes[0], /Send it again/);
  });
});

test("a rejected key is reported as the error it is", async () => {
  await check([{ name: "rejected", match: () => true, reply: { error: "Invalid API key" }, status: 401 }], [citation(1)], ({ isError, text }) => {
    assert.equal(isError, true);
    assert.match(text, /rejected the configured OPENALEX_API_KEY/);
    assert.ok(!text.includes(TEST_KEY));
  });
});

test("the tool states the limit, the cost and that an outside AI provider reads citations", async () => {
  const h = await startHarness([]);
  try {
    const tool = (await h.client.listTools()).tools.find(t => t.name === "openalex_resolve_references")!;
    assert.match(tool.description ?? "", /1-100 references/);
    assert.match(tool.description ?? "", /Each citation costs \$0\.001/);
    assert.match(tool.description ?? "", /AI model at an outside provider/);
    assert.match(h.client.getInstructions() ?? "", /up to 100 references/);
  } finally {
    await h.close();
  }
});
