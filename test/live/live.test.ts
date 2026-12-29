// Live tests: the real server against the real OpenAlex API.
//
// The offline suite proves the server handles the replies it expects. Only
// these can show that OpenAlex still sends those replies: a renamed field, a
// changed query-language rule or a moved endpoint passes every offline test.
//
// Run with `npm run test:live` before a release. They need OPENALEX_API_KEY
// and spend about three cents of its daily budget, so they are not part of
// `npm test` or the automated checks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/client";
import { createServer } from "../../server/create-server.js";
import { textOf } from "../helpers/harness.js";

const HAS_KEY = Boolean(process.env.OPENALEX_API_KEY?.trim());
const skip = HAS_KEY ? false : "OPENALEX_API_KEY is not set";

// A well-known paper with stable identifiers: Piwowar et al., "The state of OA" (PeerJ, 2018)
const WORK = { id: "W2741809807", doi: "10.7717/peerj.4375", pmcid: "PMC5815332", title: /^The state of OA/ };

async function call(name: string, args: Record<string, unknown>) {
  const server = createServer();
  const client = new Client({ name: "live-test", version: "1.0.0" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  try {
    const result = await client.callTool({ name, arguments: args });
    assert.ok(!result.isError, `${name} failed: ${textOf(result)}`);
    return result.structuredContent as Record<string, any>;
  } finally {
    await client.close();
    await server.close();
  }
}

test("a work is found by OpenAlex ID, DOI and PMCID", { skip }, async () => {
  for (const id of [WORK.id, WORK.doi, WORK.pmcid]) {
    const work = await call("openalex_get_work", { id });
    assert.match(work.title, WORK.title, `looked up by ${id}`);
    assert.ok(work.authors.length > 0 && work.abstract, "authors and abstract are present");
  }
});

test("a keyword search returns works, a total and its query in OQL", { skip }, async () => {
  const data = await call("openalex_search_works", { query: "open access citation advantage", limit: 3 });
  assert.equal(data.works.length, 3);
  assert.ok(data.pagination.total > 100);
  assert.match(data.oql, /^get works/);
  assert.ok(data.works[0].title && data.works[0].id.startsWith("https://openalex.org/W"));
});

test("counting by a short name returns named groups whose shares are sensible", { skip }, async () => {
  const data = await call("openalex_group_works", { group_by: "oa_status", filter: `cites:${WORK.id}` });
  assert.ok(data.total_works > 100);
  assert.ok(data.groups.some((g: { key: string }) => g.key === "closed" || g.key === "gold"));
  const sum = data.groups.reduce((n: number, g: { share: number }) => n + g.share, 0);
  assert.ok(sum > 0.99 && sum < 1.01, `open access shares add up to 1 (got ${sum})`);
});

test("the query language runs a table and is refused with a hint when malformed", { skip }, async () => {
  const table = await call("openalex_query", { oql: `get the count and mean citations of works citing (${WORK.id}) by year`, limit: 5 });
  assert.equal(table.kind, "table");
  assert.ok(table.table.rows.length > 0 && table.table.measures.length === 2);
  assert.ok(typeof table.table.summary.count === "number");

  const server = createServer();
  const client = new Client({ name: "live-test", version: "1.0.0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  const refused = await client.callTool({ name: "openalex_query", arguments: { oql: "get nonsense blah" } });
  await client.close();
  await server.close();
  assert.equal(refused.isError, true);
  assert.match(textOf(refused), /could not read this OQL/);
});

test("the summary of a set includes citation totals and reports nothing missing", { skip }, async () => {
  const data = await call("openalex_analyze_works", { filter: `cites:${WORK.id},publication_year:2022`, top: 3 });
  assert.ok(data.total_works > 10);
  assert.deepEqual(data.unavailable, []);
  assert.ok(data.citations && data.citations.total > 0);
  assert.ok(data.open_access_share > 0 && data.open_access_share <= 1);
});

test("a keyword search with a seed retrieves it, and an export of it is well formed", { skip }, async () => {
  const search = await call("openalex_keyword_search", {
    parts: [{ label: "topic", text: "\"open access\"", keyword_ids: ["open-access"] }],
    sample_size: 0,
    seeds: [WORK.doi],
  });
  assert.equal(search.seeds.found, 1, "the seed paper is retrieved");
  assert.ok(search.total > 1000);

  const file = await call("openalex_export_works", { ids: [WORK.id], format: "ris" });
  assert.equal(file.records, 1);
  assert.ok(file.content.startsWith("TY  - JOUR\r\n"));
  assert.match(file.content, /\r\nAU  - Piwowar, Heather\r\n/);
  assert.match(file.content, /\r\nDO  - 10\.7717\/peerj\.4375\r\n/);
});

test("snowballing from two seeds reads both directions, ranks by seeds linked and applies a filter", { skip }, async () => {
  // Piwowar et al. 2018, and Ross-Hellauer et al. 2017 on open peer review: several works cite both
  const seeds = [WORK.id, "10.1371/journal.pone.0189311"];
  const all = await call("openalex_snowball_works", { seed_ids: seeds, limit: 5 });
  assert.deepEqual(all.seeds.map((s: { state: string }) => s.state), ["read", "read"]);
  assert.equal(all.seeds[0].id, WORK.id);
  assert.ok(all.seeds[0].references_read > 30, "the reference list is read");
  assert.equal(all.seeds[0].citations_read, 1000, "citing works are read past the first page, which needs numbered pages without a key");
  assert.equal(all.seeds[0].citations_cut, true);
  assert.ok(all.candidates_total > 1000);
  assert.ok(all.by_seeds[0].seeds === 2 && all.by_seeds[0].works >= 3, "some works are linked to both seeds");
  assert.equal(all.candidates[0].seeds, 2);
  assert.ok(all.sets.forward.total > 1500 && /cites/.test(all.sets.forward.oql));
  assert.match(all.methods_note, /^Citation searching was carried out in OpenAlex/);
  assert.ok(all.cost_usd > 0 && all.cost_usd < 0.01, `cost ${all.cost_usd}`);

  const reviews = await call("openalex_snowball_works", { seed_ids: seeds, direction: "forward", year: "2020-", types: ["review"], limit: 5 });
  assert.equal(reviews.seeds[0].citations_cut, false, "the filter brings the seed under the limit");
  assert.ok(reviews.candidates_total > 10 && reviews.candidates_total < 500);
  for (const c of reviews.candidates) {
    assert.equal(c.work.type, "review");
    assert.ok(c.work.publication_year >= 2020);
  }
});

test("the reference check names a wrong DOI, a wrong year and a retraction", { skip }, async () => {
  const data = await call("openalex_resolve_references", { references: [
    "Page MJ, McKenzie JE, Bossuyt PM, et al. The PRISMA 2020 statement: an updated guideline for reporting systematic reviews. BMJ. 2021;372:n71. https://doi.org/10.1038/nature14539",
    "LeCun Y, Bengio Y, Hinton G. Deep learning. Nature. 2019;521:436-444. https://doi.org/10.1038/nature14539",
    "Wakefield AJ, Murch SH, Anthony A, et al. Ileal-lymphoid-nodular hyperplasia, non-specific colitis, and pervasive developmental disorder in children. Lancet. 1998;351:637-641. doi:10.1016/S0140-6736(97)11096-0",
  ] });
  assert.equal(data.notice, null, "OpenAlex's own check was used");
  assert.deepEqual(data.results.map((r: any) => r.status), ["matched", "matched", "matched"]);
  assert.match(data.results[0].work.doi, /10\.1136\/bmj\.n71$/);
  assert.deepEqual(data.results.map((r: any) => r.problems.map((p: any) => p.label)), [["DOI belongs to another work"], ["Year differs"], []]);
  assert.equal(data.results[2].is_retracted, true);
  assert.ok(data.results.every((r: any) => !r.work_is_basic), "the full records were read");
});
