// End-to-end tests of snowballing: a real MCP client calls the real server,
// and OpenAlex is replaced by a small made-up citation graph.
import { test } from "node:test";
import assert from "node:assert/strict";
import { startHarness, textOf, get, work, type Call, type Route } from "../helpers/harness.js";
import { snowballBudget } from "../../server/tools/snowball.js";
import { CHARACTER_LIMIT } from "../../server/constants.js";
import type { SnowballOutput } from "../../server/output-types.js";

type Harness = Awaited<ReturnType<typeof startHarness>>;

async function withServer(routes: Route[], run: (h: Harness) => Promise<void>): Promise<void> {
  const harness = await startHarness(routes);
  try {
    await run(harness);
    assert.deepEqual(harness.unmatched.map(c => `${c.method} ${c.url.pathname}${c.url.search}`), [], "requests with no canned reply");
  } finally {
    await harness.close();
  }
}

const url = (n: number): string => `https://openalex.org/W${n}`;
const numbers = (text: string): number[] => text.split("|").map(id => Number(id.replace(/^W/i, "")));

interface Graph {
  /** For each seed: the works it cites and the works citing it, by number */
  seeds: Record<number, { refs?: number[]; citing?: number[] }>;
  /** Fields to change on a work's record, by number */
  over?: Record<number, Record<string, unknown>>;
  /** Works OpenAlex does not have */
  missing?: number[];
  headers?: Record<string, string>;
  /** Called with every request, before it is answered */
  onCall?: (call: Call) => void;
}

/** A stand-in for OpenAlex's /works that answers from a citation graph, as the real one does for the requests snowballing makes. */
function openalex(graph: Graph): Route {
  const record = (n: number): Record<string, unknown> => {
    const seed = graph.seeds[n];
    return work(n, {
      ...(seed ? { referenced_works: (seed.refs ?? []).map(url), referenced_works_count: (seed.refs ?? []).length, cited_by_count: (seed.citing ?? []).length } : {}),
      ...graph.over?.[n],
    });
  };
  return {
    name: "works",
    match: get("/works"),
    headers: graph.headers,
    reply: (call: Call) => {
      graph.onCall?.(call);
      const params = call.url.searchParams;
      const [first] = (params.get("filter") ?? "").split(",");
      const [field, value] = [first.slice(0, first.indexOf(":")), first.slice(first.indexOf(":") + 1)];
      const perPage = Number(params.get("per_page") ?? 25);
      const page = Number(params.get("page") ?? 1);
      let found: number[];
      if (field === "openalex_id") found = numbers(value);
      else if (field === "doi") found = value.split("|").map(doi => Number(doi.split(".").pop()));
      else if (field === "cited_by") found = [...new Set(numbers(value).flatMap(n => graph.seeds[n]?.refs ?? []))];
      else if (field === "cites") found = [...new Set(numbers(value).flatMap(n => graph.seeds[n]?.citing ?? []))];
      else throw new Error(`the stand-in does not answer the filter ${first}`);
      found = found.filter(n => !(graph.missing ?? []).includes(n));
      const oql = field === "cites" ? `get works where it cites (${value.replace(/\|/g, " or ")})` : field === "cited_by" ? `get works where it's cited by (${value.replace(/\|/g, " or ")})` : null;
      return {
        meta: { count: found.length, page, per_page: perPage, db_response_time_ms: 1, cost_usd: 0.0001, ...(oql ? { x_query: { oql } } : {}) },
        results: found.slice((page - 1) * perPage, page * perPage).map(record),
        group_by: [],
      };
    },
  };
}

const range = (from: number, count: number): number[] => Array.from({ length: count }, (_, i) => from + i);
const filterOf = (call: Call): string => call.url.searchParams.get("filter") ?? "";
/** The requests that read links, as "filter page" */
const linkReads = (calls: Call[]): string[] =>
  calls.filter(c => c.url.searchParams.get("select") === "id,cited_by_count").map(c => `${filterOf(c)} p${c.url.searchParams.get("page")}`);
const snowball = async (h: Harness, args: Record<string, unknown>) => {
  const result = await h.client.callTool({ name: "openalex_snowball_works", arguments: args });
  return { result, text: textOf(result), data: result.structuredContent as unknown as SnowballOutput };
};

// Seeds 1, 2 and 3. Work 10 is cited by all three; 11 by seeds 1 and 2, and it cites seed 3;
// 20 cites seeds 1 and 2; seed 1 cites seed 2. A work's citation count is ten times its number.
const GRAPH: Graph = {
  seeds: {
    1: { refs: [10, 11, 12, 2], citing: [20, 21] },
    2: { refs: [10, 11], citing: [20, 1] },
    3: { refs: [10], citing: [11, 22] },
  },
};

test("snowball_works gathers both directions, leaves out the seeds and ranks by seeds linked", async () => {
  const cost = { "x-ratelimit-cost-usd": "0.0001", "x-ratelimit-remaining-usd": "0.9", "x-ratelimit-limit-usd": "1" };
  await withServer([openalex({ ...GRAPH, missing: [99], headers: cost })], async (h) => {
    const { result, text, data } = await snowball(h, { seed_ids: ["W1", "10.1234/example.2", "w3", "W99", "W1", "not an id"] });
    assert.ok(!result.isError, text);

    // Seeds: in the order given, each once, by whatever identifier
    assert.deepEqual(data.seeds.map(s => [s.number, s.id, s.state]), [[1, "W1", "read"], [2, "W2", "read"], [3, "W3", "read"]]);
    assert.deepEqual(data.not_found, ["W99", "not an id"]);
    assert.deepEqual(data.seeds.map(s => s.linked_seeds), [1, 1, 0], "seed 1 cites seed 2");
    assert.deepEqual(data.seeds.map(s => [s.references_listed, s.references_read, s.citations_read, s.citations_cut]), [[4, 4, 2, false], [2, 2, 2, false], [1, 1, 2, false]]);

    // Candidates: most seeds first, then most links, then most cited
    assert.deepEqual(data.candidates.map(c => [c.work.id, c.seeds, c.links.length]), [
      [url(11), 3, 3], [url(10), 3, 3], [url(20), 2, 2], [url(22), 1, 1], [url(21), 1, 1], [url(12), 1, 1],
    ]);
    assert.deepEqual(data.candidates[0].links, [{ seed: 1, kind: "cited_by_seed" }, { seed: 2, kind: "cited_by_seed" }, { seed: 3, kind: "cites_seed" }]);
    assert.ok(!data.candidates.some(c => [url(1), url(2), url(3)].includes(c.work.id)), "no seed among the candidates");
    assert.equal(data.candidates_total, 6);
    assert.deepEqual(data.by_seeds, [{ seeds: 3, works: 2 }, { seeds: 2, works: 1 }, { seeds: 1, works: 3 }]);
    assert.equal(data.waiting, 0);
    assert.equal(data.stopped_by, null);

    // What was asked of OpenAlex
    const reads = h.calls.filter(c => c.url.searchParams.get("select") === "id,cited_by_count");
    assert.deepEqual(linkReads(h.calls).sort(), ["cited_by:W1 p1", "cited_by:W2 p1", "cited_by:W3 p1", "cites:W1 p1", "cites:W2 p1", "cites:W3 p1"]);
    for (const read of reads) {
      assert.equal(read.url.searchParams.get("per_page"), "200");
      assert.equal(read.url.searchParams.get("include_pulled"), "true", "retracted and withdrawn works are asked for");
      assert.equal(read.url.searchParams.get("cursor"), null, "numbered pages, which need no key");
      assert.equal(read.url.searchParams.get("sort"), filterOf(read).startsWith("cites:") ? "cited_by_count:desc" : null);
    }
    const inFull = h.calls.filter(c => /authorships/.test(c.url.searchParams.get("select") ?? ""));
    assert.equal(inFull.length, 1, "the candidates returned are fetched in full in one request");
    assert.match(inFull[0].url.searchParams.get("select") ?? "", /is_retracted,is_pulled/);

    // Each side as one query, the cost, and the methods note
    assert.deepEqual(data.sets.backward, { total: 4, oql: "get works where it's cited by (W1 or W2 or W3)", filter: "cited_by:W1|W2|W3" });
    assert.deepEqual(data.sets.forward, { total: 5, oql: "get works where it cites (W1 or W2 or W3)", filter: "cites:W1|W2|W3" });
    assert.equal(h.calls.length, 11, "two lookups for the seeds (by ID and by DOI), six sides, one fetch in full, two whole sets");
    assert.ok(Math.abs(data.cost_usd - 0.0011) < 1e-9, `cost ${data.cost_usd}`);
    assert.match(data.methods_note ?? "", /starting from 3 seed works\. Backward: .*\(3 works\)\. Forward: .*\(4 works\)\..* 6 works remained\.$/);

    assert.match(text, /^## Snowballing from 3 seed works/);
    assert.match(text, /Not in OpenAlex, or not an identifier this tool reads: W99, not an id/);
    assert.match(text, /6 candidate works, the seeds themselves left out\. Linked to 3 seeds: 2; Linked to 2 seeds: 1; Linked to 1 seed: 3\./);
    assert.match(text, /1\. Example work 1 \(2021\) — 4 references read — 2 citing works read — linked to 1 other seed — ID: W1/);
    assert.match(text, /1\. \*\*Example work 11\*\*[\s\S]*?\*\*Linked to 3 of 3 seeds: cited by seeds 1 and 2; cites seed 3\*\*/);
    assert.match(text, /2\. \*\*Example work 10\*\*[\s\S]*?\*\*Linked to 3 of 3 seeds: cited by seeds 1, 2 and 3\*\*/);
    assert.match(text, /Every work citing a seed: 5\. Query in OQL .*get works where it cites \(W1 or W2 or W3\)/);
    assert.match(text, /For the review's methods section: Citation searching was carried out in OpenAlex/);
    assert.match(text, /This call cost about \$0\.0011 of the OpenAlex budget\./);
  });
});

test("asking again reads nothing twice: min_seeds, limit and direction come from memory, and a new seed alone is read", async () => {
  await withServer([openalex({ seeds: { ...GRAPH.seeds, 4: { refs: [10, 30], citing: [20] } } })], async (h) => {
    await snowball(h, { seed_ids: ["W1", "W2", "W3"] });
    const before = h.calls.length;

    const narrowed = await snowball(h, { seed_ids: ["W1", "W2", "W3"], min_seeds: 2, limit: 2, direction: "backward" });
    assert.deepEqual(linkReads(h.calls.slice(before)), [], "no links read again");
    assert.deepEqual(narrowed.data.candidates.map(c => c.work.id), [url(10), url(11)]);
    assert.deepEqual(narrowed.data.candidates.map(c => c.links.length), [3, 2], "forward links are left out of a backward run");
    assert.equal(narrowed.data.candidates_total, 2);
    assert.equal(narrowed.data.sets.forward, null);
    assert.match(narrowed.text, /Backward only: the works the seeds cite\./);
    assert.match(narrowed.text, /Kept: linked to at least 2 seeds\./);

    const mark = h.calls.length;
    const wider = await snowball(h, { seed_ids: ["W1", "W2", "W3", "W4"] });
    assert.deepEqual(linkReads(h.calls.slice(mark)).sort(), ["cited_by:W4 p1", "cites:W4 p1"], "only the new seed is read");
    assert.deepEqual(wider.data.candidates.slice(0, 3).map(c => [c.work.id, c.seeds]), [[url(10), 4], [url(20), 3], [url(11), 3]]);
  });
});

test("year, types and filter are sent to OpenAlex, and a changed filter is read afresh", async () => {
  await withServer([openalex(GRAPH)], async (h) => {
    const first = await snowball(h, { seed_ids: ["W1", "W2"], year: "2016-2020", types: ["review", "article"], filter: "language:en" });
    const conditions = "publication_year:2016-2020,type:article|review,language:en";
    assert.deepEqual(linkReads(h.calls).sort(), [`cited_by:W1,${conditions} p1`, `cited_by:W2,${conditions} p1`, `cites:W1,${conditions} p1`, `cites:W2,${conditions} p1`]);
    assert.equal(first.data.sets.forward?.filter, `cites:W1|W2,${conditions}`);
    assert.deepEqual(first.data.filter, { year: "2016-2020", types: ["review", "article"], filter: "language:en", min_seeds: 1 });
    assert.match(first.text, /Kept: published 2016-2020; type review or article; OpenAlex filter language:en\./);
    assert.match(first.text, /4 of its 4 references pass the filters/);
    assert.match(first.data.methods_note ?? "", /Only works meeting these conditions were taken: published 2016-2020; type review or article; OpenAlex filter language:en\./);

    const mark = h.calls.length;
    await snowball(h, { seed_ids: ["W1", "W2"], year: "2021-" });
    assert.deepEqual(linkReads(h.calls.slice(mark)).sort(), ["cited_by:W1,publication_year:2021- p1", "cited_by:W2,publication_year:2021- p1", "cites:W1,publication_year:2021- p1", "cites:W2,publication_year:2021- p1"]);

    const bad = await snowball(h, { seed_ids: ["W1"], year: "recent" });
    assert.equal(bad.result.isError, true);
    assert.match(bad.text, /The year "recent" is not one this tool reads/);
  });
});

test("a seed cited more often than citations_per_seed gives that many, in the order asked, and more are read from where it stopped", async () => {
  const graph: Graph = { seeds: { 1: { refs: [10], citing: range(1000, 450) }, 2: { refs: [10], citing: [1000, 1001] } } };
  await withServer([openalex(graph)], async (h) => {
    const first = await snowball(h, { seed_ids: ["W1", "W2"], citations_per_seed: 200, citing_order: "newest", limit: 5 });
    assert.deepEqual(linkReads(h.calls).filter(r => r.startsWith("cites:W1")), ["cites:W1 p1"]);
    assert.equal(h.calls.find(c => filterOf(c) === "cites:W1")?.url.searchParams.get("sort"), "publication_date:desc");
    const seed = first.data.seeds[0];
    assert.deepEqual([seed.citations_total, seed.citations_read, seed.citations_cut], [450, 200, true]);
    assert.equal(first.data.seeds[1].citations_cut, false);
    assert.match(first.text, /For seed 1 only the 200 newest citing works were read/);
    assert.match(first.text, /the 200 newest of its 450 citing works read/);
    assert.match(first.data.methods_note ?? "", /for 1 seed with more than 200 citing works, only the 200 newest were taken/);
    assert.equal(first.data.candidates.length, 5);
    assert.equal(first.data.candidates_total, 201);
    assert.match(first.text, /### The 5 most connected of 201 candidates/);

    const mark = h.calls.length;
    const more = await snowball(h, { seed_ids: ["W1", "W2"], citations_per_seed: 1000, citing_order: "newest", limit: 5 });
    assert.deepEqual(linkReads(h.calls.slice(mark)), ["cites:W1 p2", "cites:W1 p3"], "the first page is not read again");
    assert.deepEqual([more.data.seeds[0].citations_read, more.data.seeds[0].citations_cut], [450, false]);

    const mark2 = h.calls.length;
    await snowball(h, { seed_ids: ["W1", "W2"], citations_per_seed: 200, citing_order: "most_cited", limit: 5 });
    assert.deepEqual(linkReads(h.calls.slice(mark2)).sort(), ["cites:W1 p1", "cites:W2 p1"], "another order is another reading, of the citing works only");
  });
});

test("when the time allowed runs out the reply says how many seeds are waiting, and the next call reads only those", async () => {
  const seeds: Graph["seeds"] = Object.fromEntries(range(1, 5).map(n => [n, { refs: [10], citing: [20 + n] }]));
  let stop = true;
  // The time runs out while the first three seeds, read together, are under way
  const graph: Graph = { seeds, onCall: (call) => { if (stop && filterOf(call).startsWith("cites:W3")) snowballBudget.ms = -1; } };
  await withServer([openalex(graph)], async (h) => {
    const ids = ["W1", "W2", "W3", "W4", "W5"];
    const first = await snowball(h, { seed_ids: ids });
    assert.deepEqual(first.data.seeds.map(s => s.state), ["read", "read", "read", "waiting", "waiting"]);
    assert.equal(first.data.waiting, 2);
    assert.equal(first.data.stopped_by, "time");
    assert.equal(first.data.methods_note, null, "no methods note for a snowballing that is not finished");
    assert.deepEqual(first.data.candidates[0].seeds, 3);
    assert.match(first.text, /\*\*3 of the 5 seeds have been read so far\*\*, because one call may only take so long; the ranking below covers those 3\./);
    assert.match(first.text, /Call openalex_snowball_works again with these seed_ids and the same other arguments: \["W1","W2","W3","W4","W5"\]/);
    assert.match(first.text, /4\. Example work 4 \(2024\) — not read yet — ID: W4/);

    stop = false;
    snowballBudget.ms = 60_000;
    const mark = h.calls.length;
    const second = await snowball(h, { seed_ids: ids });
    assert.deepEqual(linkReads(h.calls.slice(mark)).sort(), ["cited_by:W4 p1", "cited_by:W5 p1", "cites:W4 p1", "cites:W5 p1"]);
    assert.equal(second.data.waiting, 0);
    assert.equal(second.data.candidates[0].seeds, 5);
    assert.ok(second.data.methods_note);
  });
});

test("a budget too small for the reading stops it before it starts, and says so", async () => {
  const low = { "x-ratelimit-remaining-usd": "0.0004", "x-ratelimit-limit-usd": "0.1", "x-ratelimit-cost-usd": "0.0001" };
  await withServer([openalex({ ...GRAPH, headers: low })], async (h) => {
    const { data, text } = await snowball(h, { seed_ids: ["W1", "W2", "W3"] });
    assert.deepEqual(data.seeds.map(s => s.state), ["waiting", "waiting", "waiting"]);
    assert.equal(data.stopped_by, "budget");
    assert.deepEqual(linkReads(h.calls), [], "nothing is read that the budget would not cover");
    assert.match(text, /\*\*0 of the 3 seeds have been read so far\*\*, because the day's OpenAlex budget would not cover the rest \(\$0\.0004 is left\)/);
    assert.match(text, /No seed has been read, so there are no candidates yet\./);
  });
});

test("a seed OpenAlex fails on is reported, and a failure that will last stops new seeds being started", async () => {
  const seeds: Graph["seeds"] = Object.fromEntries(range(1, 5).map(n => [n, { refs: [10], citing: [20 + n] }]));
  const down: Route = { name: "references of seed 1", match: get("/works", { filter: /^cited_by:W1$/ }), reply: { error: "Service Unavailable" }, status: 503 };
  await withServer([down, openalex({ seeds })], async (h) => {
    const { data, text } = await snowball(h, { seed_ids: ["W1", "W2", "W3", "W4", "W5"] });
    // Seeds 2 and 3 were under way when seed 1 failed; none is started after it
    assert.deepEqual(data.seeds.map(s => s.state), ["failed", "read", "read", "waiting", "waiting"]);
    assert.equal(data.stopped_by, "failure");
    assert.match(data.seeds[0].problem ?? "", /OpenAlex API error \(503\)/);
    assert.match(text, /because OpenAlex stopped answering/);
    assert.match(text, /1 seed could not be read \(see the list of seeds\)\. The next call tries again\./);
    assert.match(text, /1\. Example work 1 \(2021\) — could not be read: OpenAlex API error \(503\)/);
    assert.equal(data.candidates[0].seeds, 2, "the ranking covers the seeds that were read");
  });
});

test("retracted and withdrawn works are kept and marked, among the seeds and the candidates", async () => {
  const graph: Graph = {
    seeds: { 1: { refs: [10, 11, 12], citing: [] }, 2: { refs: [], citing: [10] } },
    over: { 1: { is_retracted: true }, 10: { is_retracted: true, is_pulled: true }, 11: { is_pulled: true }, 12: { display_name: "RETRACTED: A study that was taken back" } },
  };
  await withServer([openalex(graph)], async (h) => {
    const { data, text } = await snowball(h, { seed_ids: ["W1", "W2"] });
    assert.deepEqual(data.seeds.map(s => [s.is_retracted, s.is_withdrawn]), [[true, false], [false, false]]);
    assert.deepEqual(data.candidates.map(c => [c.work.id, c.is_retracted, c.is_withdrawn]), [[url(10), true, false], [url(12), true, false], [url(11), false, true]]);
    assert.match(text, /\*\*Seed 1 is marked retracted or withdrawn in OpenAlex\.\*\* Tell the user\./);
    assert.match(text, /1\. Example work 1 \(2021\) · RETRACTED — /);
    assert.match(text, /\*\*RETRACTED\*\*\n {3}\*\*Linked to 2 of 2 seeds/);
    assert.match(text, /\*\*WITHDRAWN OR REMOVED\*\*/);
    assert.match(text, /\*\*3 candidates above are marked retracted or withdrawn\.\*\* Tell the user\./);
    // Seed 2 has no reference list in OpenAlex
    assert.equal(data.seeds[1].references_listed, 0);
    assert.match(text, /\*\*OpenAlex holds no reference list for seed 2\*\*, so the works it cites are not among the candidates\./);
    assert.match(text, /2\. Example work 2 \(2022\) — OpenAlex holds no reference list for it — 1 citing work read/);
    assert.match(data.methods_note ?? "", /OpenAlex holds no reference list for seed 2/);
  });
});

test("one seed, no seeds, and nothing linked each get a plain answer", async () => {
  await withServer([openalex({ seeds: { 1: { refs: [10], citing: [20] }, 2: {} }, missing: [404] })], async (h) => {
    const one = await snowball(h, { seed_ids: ["W1"] });
    assert.match(one.text, /^## Snowballing from 1 seed work\n/);
    assert.match(one.text, /With one seed every candidate is linked once, so they are ordered by citation count\. Add seeds to rank by connection\./);
    assert.match(one.text, /\*\*Linked to 1 of 1 seed: cites seed 1\*\*/);

    const none = await snowball(h, { seed_ids: ["W404", "nonsense"] });
    assert.ok(!none.result.isError);
    assert.deepEqual([none.data.seeds.length, none.data.candidates.length], [0, 0]);
    assert.match(none.text, /None of the seed works named was found\. Not in OpenAlex, or not an identifier this tool reads: W404, nonsense/);

    const empty = await snowball(h, { seed_ids: ["W2"] });
    assert.match(empty.text, /OpenAlex lists no references or citing works for the seeds read\./);
    assert.equal(empty.data.candidates_total, 0);

    const unlinked = await snowball(h, { seed_ids: ["W1"], min_seeds: 2 });
    assert.match(unlinked.text, /None is linked to 2 seeds or more\. Pass a lower min_seeds\./);

    const before = h.calls.length;
    for (const args of [{ seed_ids: [] }, { seed_ids: range(1, 51).map(n => `W${n}`) }, {}]) {
      const rejected = await h.client.callTool({ name: "openalex_snowball_works", arguments: args }).catch(error => ({ isError: true, content: [{ type: "text", text: String(error) }] }));
      assert.equal(rejected.isError, true);
    }
    assert.equal(h.calls.length, before, "an input the schema rejects never reaches OpenAlex");
  });
});

test("a long list of candidates is given in full while there is room, then a line each, and never cut mid-entry", async () => {
  const graph: Graph = { seeds: { 1: { refs: [], citing: range(1000, 500) }, 2: { refs: [], citing: range(1000, 500) } } };
  await withServer([openalex(graph)], async (h) => {
    const { data, text } = await snowball(h, { seed_ids: ["W1", "W2"], limit: 500 });
    assert.equal(data.candidates.length, 500, "the view gets every one");
    assert.ok(text.length <= CHARACTER_LIMIT, `text is ${text.length} characters`);
    assert.match(text, /From here on a line each, to keep this reply readable \(all 500 are in the view in full\):/);
    assert.match(text, /\n\d+\. Example work \d+ \(\d{4}\) — W\d+ — linked to 2 of 2 seeds: cites seeds 1 and 2\n/);
    const inFull = h.calls.filter(c => /authorships/.test(c.url.searchParams.get("select") ?? ""));
    assert.equal(inFull.length, 10, "500 works are fetched 50 at a time");

    const brief = await snowball(h, { seed_ids: ["W1", "W2"], limit: 3, detail: "brief" });
    assert.equal(brief.data.candidates[0].work.abstract, null);
    assert.doesNotMatch(h.calls[h.calls.length - 3].url.searchParams.get("select") ?? "", /abstract_inverted_index/);
  });
});
