// Snowballing's workings: which works become candidates, the order they are
// put in, the filter OpenAlex is sent, and what the view works out for itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  type Link, type SeedLinks, bySeeds, candidateFilter, linksInWords, methodsNote, parseYears, rankCandidates, seedNumbers, seedRequests, seedsLinked,
} from "../server/services/snowball.js";
import { matchIdentifiers } from "../server/services/work-lookup.js";
import type { SnowballCandidate, SnowballOutput, SnowballSeed, WorkOutput } from "../server/output-types.js";
import type { Work } from "../server/types.js";
import * as view from "../ui/shared/utils/snowball.js";
import { summarize } from "../ui/shared/utils/summary.js";
import { categoryOf } from "../ui/shared/components/BrandBar.js";

const link = (id: string, citations = 10): Link => ({ id, citations });
const sides = (backward: Link[] | null, forward: Link[] | null): SeedLinks => ({ backward, forward });

test("a year or a range of years is read, and anything else is not", () => {
  assert.deepEqual(parseYears("2019"), { from: 2019, to: 2019 });
  assert.deepEqual(parseYears("2016-2020"), { from: 2016, to: 2020 });
  assert.deepEqual(parseYears(" 2010- "), { from: 2010, to: null });
  assert.deepEqual(parseYears("-2015"), { from: null, to: 2015 });
  assert.deepEqual(parseYears("2016–2020"), { from: 2016, to: 2020 }, "an en dash, as pasted from a document");
  for (const bad of ["soon", "", "-", "20", "2020-2016", "2019-03", "last five years"]) assert.equal(parseYears(bad), null, bad);
});

test("the conditions become one OpenAlex filter, in the forms OpenAlex reads", () => {
  const none = { years: null, types: [], filter: null };
  assert.equal(candidateFilter(none), "");
  assert.equal(candidateFilter({ ...none, years: parseYears("2019") }), "publication_year:2019");
  assert.equal(candidateFilter({ ...none, years: parseYears("2016-2020") }), "publication_year:2016-2020");
  assert.equal(candidateFilter({ ...none, years: parseYears("2010-") }), "publication_year:2010-");
  assert.equal(candidateFilter({ ...none, years: parseYears("-2015") }), "publication_year:-2015");
  assert.equal(candidateFilter({ ...none, types: ["review", "article", "review"] }), "type:article|review", "types sorted and given once, so one set has one name");
  assert.equal(
    candidateFilter({ years: parseYears("2020-"), types: ["review"], filter: " language:en,open_access.is_oa:true, " }),
    "publication_year:2020-,type:review,language:en,open_access.is_oa:true",
  );
});

test("candidates are the works linked to the seeds, without the seeds, the most connected first", () => {
  const seeds = ["S1", "S2", "S3"];
  const read = [
    sides([link("A"), link("B"), link("S2")], [link("C"), link("D", 50)]),
    sides([link("A"), link("B")], [link("B"), link("E", 5)]),
    sides([link("A")], [link("S1"), link("D", 50)]),
  ];
  const ranked = rankCandidates(seeds, read);
  assert.deepEqual(ranked.map(c => c.id), ["A", "B", "D", "C", "E"]);
  assert.ok(!ranked.some(c => seeds.includes(c.id)), "a seed is never a candidate");

  const a = ranked[0];
  assert.deepEqual([a.seeds, a.cited_by_seeds, a.cites_seeds], [3, 3, 0]);
  assert.deepEqual(a.links, [{ seed: 1, kind: "cited_by_seed" }, { seed: 2, kind: "cited_by_seed" }, { seed: 3, kind: "cited_by_seed" }]);
  // B is linked to two seeds by three links: seed 2 both cites it and is cited by it
  const b = ranked[1];
  assert.deepEqual([b.seeds, b.links.length, b.cited_by_seeds, b.cites_seeds], [2, 3, 2, 1]);
  // D is linked to two seeds by two links, so it comes after B, whatever its citation count
  assert.deepEqual([ranked[2].seeds, ranked[2].links.length], [2, 2]);
  // C and E are each linked once: the more cited first
  assert.deepEqual(ranked.slice(3).map(c => c.citations), [10, 5]);
  assert.deepEqual(bySeeds(ranked), [{ seeds: 3, works: 1 }, { seeds: 2, works: 2 }, { seeds: 1, works: 2 }]);
});

test("a seed not yet read, and a side not asked for, contribute nothing", () => {
  const ranked = rankCandidates(["S1", "S2", "S3"], [sides(null, [link("A")]), null, sides([link("A")], null)]);
  assert.deepEqual(ranked.map(c => [c.id, c.seeds]), [["A", 2]]);
  assert.deepEqual(rankCandidates(["S1"], [null]), []);
});

test("a link listed twice is counted once, and equal candidates keep one order", () => {
  const ranked = rankCandidates(["S1"], [sides([link("B"), link("A"), link("A")], null)]);
  assert.deepEqual(ranked.map(c => [c.id, c.links.length]), [["A", 1], ["B", 1]], "by ID when all else is equal");
});

test("the seeds' own reference lists say how the seeds are linked to each other", () => {
  // Seed 1 cites seeds 2 and 3; seed 3 cites seed 2; a seed citing itself counts for nothing
  assert.deepEqual(seedsLinked(["S1", "S2", "S3", "S4"], [["S2", "S3", "X"], [], ["S2", "S3"], ["Y"]]), [2, 2, 2, 0]);
});

test("links are put in words, and seeds are numbered in a list", () => {
  assert.equal(seedNumbers([3]), "seed 3");
  assert.equal(seedNumbers([1, 4]), "seeds 1 and 4");
  assert.equal(seedNumbers([1, 2, 5]), "seeds 1, 2 and 5");
  assert.equal(
    linksInWords([{ seed: 1, kind: "cited_by_seed" }, { seed: 4, kind: "cited_by_seed" }, { seed: 2, kind: "cites_seed" }]),
    "cited by seeds 1 and 4; cites seed 2",
  );
  assert.equal(linksInWords([{ seed: 2, kind: "cites_seed" }]), "cites seed 2");
});

test("the cost of a seed is estimated from its counts, the cap and the page size", () => {
  const options = { backward: true, forward: true, citationsPerSeed: 1000, perPage: 200 };
  assert.equal(seedRequests({ references: 42, citations: 1845 }, options), 1 + 5, "capped at citations_per_seed");
  assert.equal(seedRequests({ references: 450, citations: 12 }, options), 3 + 1);
  assert.equal(seedRequests({ references: 0, citations: 0 }, options), 2, "finding a side empty still takes a request");
  assert.equal(seedRequests({ references: 42, citations: 1845 }, { ...options, backward: false }), 5);
  assert.equal(seedRequests({ references: 42, citations: 256076 }, { ...options, forward: false }), 1);
});

test("the methods note says what was searched, when, from what and with what limits", () => {
  const facts = {
    date: new Date("2026-12-13T15:04:05Z"), direction: "both" as const, seeds: 12, backward: 410, forward: 2950, noReferenceList: [3, 7], cut: 2,
    citationsPerSeed: 1000, citingOrder: "most_cited" as const, conditions: ["published 2016-2020", "type review"], candidates: 3210, minSeeds: 2, kept: 41,
  };
  assert.equal(
    methodsNote(facts),
    "Citation searching was carried out in OpenAlex (https://openalex.org) on 13 December 2026, starting from 12 seed works. "
    + "Backward: the works in each seed's reference list, as OpenAlex records it (410 works; OpenAlex holds no reference list for seeds 3 and 7). "
    + "Forward: the works OpenAlex lists as citing each seed (2,950 works; for 2 seeds with more than 1,000 citing works, only the 1,000 most cited were taken). "
    + "Only works meeting these conditions were taken: published 2016-2020; type review. "
    + "Retracted and withdrawn works were not left out. "
    + "After repeats and the seeds themselves were removed, 3,210 works remained, of which 41 are linked to 2 or more seeds.",
  );
  const plain = methodsNote({ ...facts, direction: "forward", seeds: 1, forward: 1, noReferenceList: [], cut: 0, conditions: [], candidates: 1, minSeeds: 1, kept: 1 });
  assert.equal(
    plain,
    "Citation searching was carried out in OpenAlex (https://openalex.org) on 13 December 2026, starting from 1 seed work. "
    + "Forward: the works OpenAlex lists as citing each seed (1 work). Retracted and withdrawn works were not left out. "
    + "After repeats and the seeds themselves were removed, 1 work remained.",
  );
  assert.match(methodsNote({ ...facts, direction: "backward", citingOrder: "newest" }), /^(?!.*Forward:).*Backward:/);
  assert.match(methodsNote({ ...facts, cut: 1, citingOrder: "newest" }), /for 1 seed with more than 1,000 citing works, only the 1,000 newest were taken/);
});

test("works are matched back to the identifiers given, in the order given", () => {
  const w = (n: number, doi: string, pmid: string, pmcid?: string): Work => ({
    id: `https://openalex.org/W${n}`, doi: `https://doi.org/${doi}`,
    ids: { openalex: `https://openalex.org/W${n}`, pmid: `https://pubmed.ncbi.nlm.nih.gov/${pmid}`, ...(pmcid ? { pmcid: `https://www.ncbi.nlm.nih.gov/pmc/articles/${pmcid.replace("PMC", "")}` } : {}) },
  } as unknown as Work);
  const works = [w(3, "10.1234/c", "3000003"), w(1, "10.1234/A", "3000001", "PMC111111"), w(2, "10.1234/b", "3000002")];
  const matched = matchIdentifiers(["https://doi.org/10.1234/a", "w2", "3000003", "PMC111111", "W99", "not an id"], works);
  assert.deepEqual(matched.map(m => (m ? m.id.slice(-2) : null)), ["W1", "W2", "W3", "W1", null, null]);
});

// ---------- What the view works out ----------

const workOut = (n: number, over: Partial<WorkOutput> = {}): WorkOutput => ({
  id: `https://openalex.org/W${n}`, doi: null, title: `Work ${n}`, publication_year: 2020, publication_date: "2020-01-01", type: "article", authors: [], authors_count: 0,
  source: null, cited_by_count: 0, open_access: { is_oa: false, status: "closed", url: null }, abstract: null, abstract_truncated: false, topics: [],
  referenced_works_count: 0, full_text: null, ...over,
});
const candidate = (n: number, seeds: number, over: Partial<WorkOutput> = {}): SnowballCandidate => ({
  work: workOut(n, over), seeds, cited_by_seeds: seeds, cites_seeds: 0, links: Array.from({ length: seeds }, (_, i) => ({ seed: i + 1, kind: "cited_by_seed" as const })),
  is_retracted: false, is_withdrawn: false,
});
const seed = (n: number, over: Partial<SnowballSeed> = {}): SnowballSeed => ({
  number: n, id: `W${n}`, title: `Seed ${n}`, year: 2020, doi: null, cited_by_count: 30, references_listed: 20, is_retracted: false, is_withdrawn: false,
  state: "read", references_read: 20, citations_total: 30, citations_read: 30, citations_cut: false, linked_seeds: 0, problem: null, ...over,
});
const output = (over: Partial<SnowballOutput> = {}): SnowballOutput => ({
  direction: "both", not_found: [], citations_per_seed: 1000, citing_order: "most_cited", filter: { year: null, types: [], filter: null, min_seeds: 1 },
  seeds: [seed(1), seed(2), seed(3)], waiting: 0, stopped_by: null, candidates_total: 120,
  by_seeds: [{ seeds: 3, works: 2 }, { seeds: 2, works: 18 }, { seeds: 1, works: 100 }],
  candidates: [candidate(11, 3), candidate(12, 2), candidate(13, 1)],
  sets: { backward: null, forward: null }, cost_usd: 0.0017, searched_at: "2026-12-13T15:04:05.000Z", methods_note: "A note.", ...over,
});

test("the view reorders the candidates without changing the order they arrived in", () => {
  const candidates = [
    candidate(1, 3, { cited_by_count: 5, publication_date: "2019-05-01" }),
    candidate(2, 2, { cited_by_count: 90, publication_date: "2024-02-01" }),
    candidate(3, 1, { cited_by_count: 40, publication_date: null, publication_year: 2021 }),
  ];
  const ids = (list: SnowballCandidate[]) => list.map(c => c.work.id.slice(-2));
  assert.equal(view.orderCandidates(candidates, "connected"), candidates);
  assert.deepEqual(ids(view.orderCandidates(candidates, "cited")), ["W2", "W3", "W1"]);
  assert.deepEqual(ids(view.orderCandidates(candidates, "newest")), ["W2", "W3", "W1"]);
  assert.deepEqual(ids(candidates), ["W1", "W2", "W3"]);
});

test("ticked candidates join the seeds by their short IDs, as far as the limit allows", () => {
  const data = output();
  assert.deepEqual(view.withTicked(data, ["https://openalex.org/W11", "https://openalex.org/W2", "W12"]), { ids: ["W1", "W2", "W3", "W11", "W12"], added: 2, left: 0 });
  assert.deepEqual(view.withTicked(data, ["https://openalex.org/W11", "https://openalex.org/W12"], 4), { ids: ["W1", "W2", "W3", "W11"], added: 1, left: 1 });
});

test("the buttons for min_seeds, more candidates and more citing works follow the data", () => {
  const data = output();
  assert.deepEqual(view.minSeedChoices(data), [1, 2, 3]);
  assert.deepEqual(view.minSeedChoices(output({ by_seeds: [{ seeds: 9, works: 1 }] })), [1, 2, 3, 4, 5, 6]);
  assert.equal(view.linkedToAtLeast(data, 1), 120);
  assert.equal(view.linkedToAtLeast(data, 2), 20);
  assert.equal(view.linkedToAtLeast(data, 4), 0);
  assert.equal(view.nextLimit(data), 120, "no more than there are");
  assert.equal(view.nextLimit(output({ candidates_total: 3 })), null);
  assert.equal(view.nextLimit(output({ candidates_total: 9000, candidates: Array.from({ length: 300 }, (_, i) => candidate(i, 1)) })), 500);
  assert.equal(view.nextCitations(data), 2000);
  assert.equal(view.nextCitations(output({ citations_per_seed: 8000 })), 10000);
  assert.equal(view.nextCitations(output({ citations_per_seed: 10000 })), null);
});

test("the year and type buttons show what was asked, even when it is none of the usual choices", () => {
  const years = view.yearChoices(null, 2026);
  assert.deepEqual(years.map(c => [c.label, c.active]), [["Any year", true], ["Last 5 years", false], ["Last 10 years", false]]);
  assert.deepEqual(years[1].changes, { year: "2022-" });
  assert.deepEqual(view.yearChoices("2017-", 2026).map(c => c.active), [false, false, true]);
  const custom = view.yearChoices("2016-2020", 2026);
  assert.deepEqual(custom.map(c => [c.label, c.active]), [["Any year", false], ["Last 5 years", false], ["Last 10 years", false], ["2016-2020", true]]);
  assert.ok("year" in years[0].changes && years[0].changes.year === undefined, "any year takes the argument away");

  assert.deepEqual(view.typeChoices([]).filter(c => c.active).map(c => c.label), ["Any type"]);
  assert.deepEqual(view.typeChoices(["review"]).filter(c => c.active).map(c => c.label), ["Reviews"]);
  assert.deepEqual(view.typeChoices(["book-chapter", "book"]).filter(c => c.active).map(c => c.label), ["Books and chapters"]);
  assert.deepEqual(view.typeChoices(["article", "review"]).filter(c => c.active).map(c => c.label), ["article, review"]);
});

test("a seed's line says what was read, what was missing and what was cut", () => {
  const data = output();
  assert.equal(view.seedFacts(seed(1, { linked_seeds: 2 }), data), "20 references read · 30 citing works read · linked to 2 other seeds");
  assert.equal(view.seedFacts(seed(1, { references_listed: 0, references_read: 0 }), data), "No reference list in OpenAlex · 30 citing works read");
  assert.equal(view.seedFacts(seed(1, { references_listed: 42, references_read: 39 }), data), "39 of 42 references read, the rest not listed by OpenAlex · 30 citing works read");
  assert.equal(
    view.seedFacts(seed(1, { references_read: null, citations_total: 256076, citations_read: 1000, citations_cut: true }), output({ citing_order: "newest" })),
    "The 1,000 newest of 256,076 citing works read",
  );
  assert.equal(
    view.seedFacts(seed(1, { references_read: 4, citations_read: 1 }), output({ filter: { year: "2020-", types: [], filter: null, min_seeds: 1 } })),
    "4 of 20 references pass the filters · 1 citing work read",
  );
  assert.equal(view.seedFacts(seed(1, { state: "waiting" }), data), "Not read yet");
  assert.equal(view.seedFacts(seed(1, { state: "failed", problem: "OpenAlex API error (503): no details" }), data), "Could not be read: OpenAlex API error (503): no details");
});

test("words for the heading, the conditions, the wait and the cost", () => {
  assert.equal(view.directionWords("both"), "the works the seeds cite and the works that cite them");
  assert.equal(view.directionWords("backward"), "the works the seeds cite");
  assert.equal(view.directionWords("forward"), "the works that cite the seeds");
  assert.deepEqual(view.conditionWords({ year: "2020-", types: ["article", "review"], filter: "language:en", min_seeds: 2 }), ["published 2020-", "type article or review", "filter language:en"]);
  assert.deepEqual(view.conditionWords({ year: null, types: [], filter: null, min_seeds: 1 }), []);
  assert.match(view.waitingWords("time"), /only take so long/);
  assert.match(view.waitingWords("budget"), /budget/);
  assert.match(view.waitingWords("failure"), /stopped answering/);
  assert.equal(view.usd(0.0017), "$0.0017");
  assert.equal(view.usd(0.126), "$0.13");
});

test("the folded label gives the seeds, the candidates and the best connected, and flags what is unfinished or pulled", () => {
  assert.deepEqual(categoryOf("openalex_snowball_works"), { category: "works", label: "Snowballing" });
  const done = summarize("openalex_snowball_works", output());
  assert.equal(done.title, "Snowballing from 3 seeds");
  assert.deepEqual(done.facts, ["120 candidates", "2 linked to all 3 seeds"]);
  assert.deepEqual(done.alerts, []);

  const part = summarize("openalex_snowball_works", output({
    seeds: [seed(1), seed(2, { state: "failed", problem: "x" }), seed(3, { state: "waiting" }), seed(4, { state: "waiting", is_retracted: true })],
    waiting: 2, stopped_by: "time", by_seeds: [{ seeds: 1, works: 40 }], candidates_total: 40, not_found: ["10.9999/none"],
    candidates: [{ ...candidate(11, 1), is_withdrawn: true }],
  }));
  assert.deepEqual(part.facts, ["40 candidates"]);
  assert.deepEqual(part.alerts, [
    { tone: "bad", text: "2 retracted or withdrawn" }, { tone: "warn", text: "1 of 4 seeds read" }, { tone: "bad", text: "1 not read" }, { tone: "warn", text: "1 not found" },
  ]);

  assert.deepEqual(summarize("openalex_snowball_works", output({ seeds: [], candidates: [], candidates_total: 0, by_seeds: [], not_found: ["x"] })).alerts, [{ tone: "warn", text: "No seeds found" }]);
  assert.deepEqual(summarize("openalex_snowball_works", output({ candidates: [], candidates_total: 0, by_seeds: [] })).alerts, [{ tone: "warn", text: "Nothing found" }]);
});
