import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import {
  API_MAX_PER_PAGE, CHARACTER_LIMIT, LIST_REQUEST_USD, MAX_PAGED_RESULTS, REQUEST_CONCURRENCY, SNOWBALL_BUDGET_MS, SNOWBALL_DEFAULT_CANDIDATES,
  SNOWBALL_DEFAULT_CITATIONS, SNOWBALL_HELD_MS, SNOWBALL_LINK_FIELDS, SNOWBALL_LINKS_HELD, SNOWBALL_MAX_CANDIDATES, SNOWBALL_MAX_CITATIONS,
  SNOWBALL_MAX_REFERENCES, SNOWBALL_MAX_SEEDS, SNOWBALL_SEED_FIELDS, WORK_TYPES,
} from "../constants.js";
import { DetailSchema, FilterSchema } from "../schemas/common.js";
import type { SnowballCandidate, SnowballOutput, SnowballSeed, SnowballSet, WorkOutput } from "../output-types.js";
import type { OpenAlexListResponse, Work } from "../types.js";
import { mapLimit } from "../services/concurrency.js";
import { bareDoi } from "../services/export.js";
import { formatWorkJson, num, oqlLine, toolError, toolResult, workListEntry, workListShape, READ_ONLY_ANNOTATIONS } from "../services/format-utils.js";
import { OpenAlexError, currentBudget, openalexRequest, queryOql, shortId, spentUsd } from "../services/openalex-client.js";
import { titleSaysRetracted } from "../services/references.js";
import {
  type Link, type SeedLinks, bySeeds, candidateFilter, linksInWords, methodsNote, parseYears, rankCandidates, seedNumbers, seedRequests, seedsLinked,
} from "../services/snowball.js";
import { fetchWorksByIdentifiers, matchIdentifiers } from "../services/work-lookup.js";

type Side = "references" | "citations";
type Order = "most_cited" | "newest";

const SORT: Record<Order, string> = { most_cited: "cited_by_count:desc", newest: "publication_date:desc" };

// OpenAlex leaves retracted, withdrawn and removed works out of every list
// unless asked. A reviewer has to see them, so they are read and marked.
const INCLUDE_PULLED = { include_pulled: true } as const;

/** One side of one seed, as far as it has been read. */
interface Held {
  at: number;
  links: Link[];
  ids: Set<string>;
  /** How many works OpenAlex says are on this side (and pass the filters); null before the first page */
  total: number | null;
  /** The next page to read */
  page: number;
  complete: boolean;
}

// What has been read, by seed, side, order and filter, so that carrying on
// after the time ran out, adding seeds, or asking again with min_seeds or
// limit changed, reads nothing twice. Citation links are public, so it does
// no harm that a hosted server shares this between its users.
const held = new Map<string, Held>();

// Each side as one query, by its filter: the size of the whole set and its OQL
const sets = new Map<string, { at: number; set: SnowballSet }>();
const SETS_HELD = 200;

/** How long one call may go on starting new seeds. The tests change it. */
export const snowballBudget = { ms: SNOWBALL_BUDGET_MS };

/** Forgets the links held. For the tests. */
export function clearSnowball(): void {
  held.clear();
  sets.clear();
}

const fresh = (at: number): boolean => Date.now() - at <= SNOWBALL_HELD_MS;

function keep(key: string, entry: Held): void {
  held.delete(key); // re-inserting moves it to the newest end
  held.set(key, entry);
  let total = 0;
  for (const each of held.values()) total += each.links.length;
  for (const [oldest, each] of held) {
    if (total <= SNOWBALL_LINKS_HELD || oldest === key) break;
    total -= each.links.length;
    held.delete(oldest);
  }
}

const keyOf = (id: string, side: Side, order: Order, filter: string): string => `${id}|${side}|${side === "citations" ? order : ""}|${filter}`;

const sideFilter = (ids: string[], side: Side, filter: string): string =>
  [`${side === "citations" ? "cites" : "cited_by"}:${ids.join("|")}`, filter].filter(Boolean).join(",");

/** Reads one side of a seed until `want` links have been read or there are no more. */
async function readSide(id: string, side: Side, want: number, order: Order, filter: string): Promise<Held> {
  const key = keyOf(id, side, order, filter);
  const before = held.get(key);
  const entry: Held = before && fresh(before.at) ? before : { at: Date.now(), links: [], ids: new Set(), total: null, page: 1, complete: false };
  // Numbered pages, not a cursor: OpenAlex gives a cursor's second page only
  // to a caller with a key, and numbered pages reach as far as this tool reads
  while (!entry.complete && entry.links.length < want) {
    const data = await openalexRequest<OpenAlexListResponse<Work>>({
      endpoint: "works",
      params: { ...INCLUDE_PULLED, filter: sideFilter([id], side, filter), sort: side === "citations" ? SORT[order] : undefined },
      perPage: API_MAX_PER_PAGE,
      page: entry.page,
      select: SNOWBALL_LINK_FIELDS,
    });
    entry.total = data.meta.count;
    for (const work of data.results) {
      const linked = shortId(work.id);
      if (entry.ids.has(linked)) continue;
      entry.ids.add(linked);
      entry.links.push({ id: linked, citations: work.cited_by_count ?? 0 });
    }
    if (data.results.length < API_MAX_PER_PAGE || entry.page * API_MAX_PER_PAGE >= Math.min(data.meta.count, MAX_PAGED_RESULTS)) entry.complete = true;
    entry.page++;
    // Kept page by page, so a failure part-way loses nothing already read
    keep(key, entry);
  }
  return entry;
}

/** Whether a side is already in memory as far as it is wanted, so reading it costs nothing. */
function isHeld(id: string, side: Side, want: number, order: Order, filter: string): boolean {
  const entry = held.get(keyOf(id, side, order, filter));
  return entry != null && fresh(entry.at) && (entry.complete || entry.links.length >= want);
}

/**
 * One whole side as a single query: how many works it holds before any cap,
 * and its OQL. Costs one request the first time. A failure here is not worth
 * failing the snowballing for, so it gives null.
 */
async function wholeSet(ids: string[], side: Side, filter: string): Promise<SnowballSet | null> {
  const query = sideFilter(ids, side, filter);
  const known = sets.get(query);
  if (known && fresh(known.at)) return known.set;
  try {
    const data = await openalexRequest<OpenAlexListResponse<Work>>({ endpoint: "works", params: { ...INCLUDE_PULLED, filter: query }, perPage: 1, select: "id" });
    const set: SnowballSet = { total: data.meta.count, oql: queryOql(data.meta), filter: query };
    sets.set(query, { at: Date.now(), set });
    if (sets.size > SETS_HELD) sets.delete(sets.keys().next().value!);
    return set;
  } catch {
    return null;
  }
}

/** A failure that will meet the next seed too: going too fast, the budget spent, the service down, no answer. */
const lasting = (e: unknown): boolean => e instanceof OpenAlexError && (e.status === 0 || e.status === 429 || e.status >= 500);

const plural = (n: number, one: string, many = `${one}s`): string => `${num(n)} ${n === 1 ? one : many}`;
const usd = (n: number): string => `$${n.toFixed(n >= 0.1 ? 2 : 4)}`;
const orderWords = (order: Order): string => (order === "newest" ? "newest" : "most cited");

const pulled = (work: Work): { is_retracted: boolean; is_withdrawn: boolean } => {
  const retracted = Boolean(work.is_retracted) || titleSaysRetracted(work.display_name ?? "");
  return { is_retracted: retracted, is_withdrawn: !retracted && Boolean(work.is_pulled) };
};
const pulledMark = (item: { is_retracted: boolean; is_withdrawn: boolean }): string => (item.is_retracted ? " · RETRACTED" : item.is_withdrawn ? " · WITHDRAWN OR REMOVED" : "");

function seedLine(seed: SnowballSeed, order: Order, filtered: boolean): string {
  const name = `${seed.number}. ${seed.title}${seed.year ? ` (${seed.year})` : ""}${pulledMark(seed)}`;
  const id = `ID: ${seed.id}`;
  if (seed.state === "waiting") return `${name} — not read yet — ${id}`;
  if (seed.state === "failed") return `${name} — could not be read: ${seed.problem} — ${id}`;
  const facts = [
    seed.references_read == null ? null
      : seed.references_listed === 0 ? "OpenAlex holds no reference list for it"
      : filtered ? `${num(seed.references_read)} of its ${plural(seed.references_listed, "reference")} pass the filters`
      : seed.references_read < seed.references_listed ? `${num(seed.references_read)} of its ${plural(seed.references_listed, "reference")} read (the rest are not listed by OpenAlex)`
      : `${plural(seed.references_read, "reference")} read`,
    seed.citations_read == null ? null
      : seed.citations_cut ? `the ${num(seed.citations_read)} ${orderWords(order)} of its ${num(seed.citations_total ?? seed.cited_by_count)} citing works${filtered ? " that pass the filters" : ""} read`
      : `${plural(seed.citations_read, "citing work")} read`,
    seed.linked_seeds > 0 ? `linked to ${plural(seed.linked_seeds, "other seed")}` : null,
  ].filter(Boolean);
  return `${name} — ${facts.join(" — ")} — ${id}`;
}

/**
 * The candidates as text for the model: in full while there is room, then a
 * line each, so a long list is never cut in the middle of an entry.
 */
function candidateLines(candidates: SnowballCandidate[], n: number): string[] {
  const lines: string[] = [];
  let used = 0;
  let briefFrom = -1;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    const linked = `linked to ${num(c.seeds)} of ${plural(n, "seed")}: ${linksInWords(c.links)}`;
    const full = `${workListEntry(c.work, i + 1)}${pulledMark(c) ? `\n   **${pulledMark(c).slice(3)}**` : ""}\n   **L${linked.slice(1)}**`;
    if (briefFrom < 0 && used + full.length <= CHARACTER_LIMIT * 0.6) {
      lines.push(full, "");
      used += full.length + 2;
      continue;
    }
    if (briefFrom < 0) {
      briefFrom = i;
      lines.push(`From here on a line each, to keep this reply readable (all ${num(candidates.length)} are in the view in full):`);
    }
    const brief = `${i + 1}. ${c.work.title}${c.work.publication_year ? ` (${c.work.publication_year})` : ""}${pulledMark(c)} — ${shortId(c.work.id)} — ${linked}`;
    if (used + brief.length > CHARACTER_LIMIT * 0.9) {
      lines.push(`…and ${num(candidates.length - i)} more, all in the view. To read fewer of them in full, pass a smaller limit or a higher min_seeds; to read one in full, pass its ID to openalex_get_work.`);
      break;
    }
    lines.push(brief);
    used += brief.length + 1;
  }
  return lines;
}

const DIRECTIONS = ["both", "backward", "forward"] as const;
const ORDERS = ["most_cited", "newest"] as const;

export function registerSnowballTools(server: McpServer): void {
  registerAppTool(server, "openalex_snowball_works", {
    title: "Snowball from Seed Works",
    description: `Find works by citation chasing ("snowballing"): starting from works already known to be relevant (the seeds), gather the works they cite (backward) and the works that cite them (forward), remove repeats and the seeds themselves, and rank what is left by how many of the seeds each work is linked to. A work tied to several seeds is likely to belong with them, whatever words it uses, which is why this finds works a keyword search misses. Use it for a literature or systematic review once a few relevant works are in hand.

Args:
  - seed_ids (string[]): the seed works (1-${SNOWBALL_MAX_SEEDS}), each by OpenAlex ID, DOI, PMID or PMCID
  - direction (string): both (default), backward (only the works the seeds cite) or forward (only the works citing the seeds)
  - citations_per_seed (number): how many citing works to read for each seed (100-${num(SNOWBALL_MAX_CITATIONS)}, default ${num(SNOWBALL_DEFAULT_CITATIONS)}). A seed cited more often than this contributes only that many.
  - citing_order (string): which citing works a seed cited more often than citations_per_seed contributes: most_cited (default) or newest. Use newest when updating a review.
  - year (string, optional): keep only works published in this year or range: "2019", "2016-2020", "2010-" or "-2015"
  - types (string[], optional): keep only works of these types, e.g. ["article", "review"]
  - filter (string, optional): any other condition in OpenAlex filter syntax, e.g. "language:en", "open_access.is_oa:true" or "primary_topic.field.id:27"
  - min_seeds (number): keep only works linked to at least this many seeds (default 1)
  - limit (number): how many of the most connected works to return in full (1-${SNOWBALL_MAX_CANDIDATES}, default ${SNOWBALL_DEFAULT_CANDIDATES})
  - detail (string): "full" (default) or "brief", which leaves out abstracts and topics

year, types and filter are applied by OpenAlex before anything is read, so a heavily cited seed spends its citations_per_seed on works that qualify. For a seed cited tens of thousands of times, a filter does more than a higher citations_per_seed.

Returns: the seeds with what was read for each; how many candidates are linked to each number of seeds; then the candidates, the most connected first, each with which seeds it is cited by and which it cites. Among works linked to the same number of seeds, those with more links come first, then the more cited. With one seed every candidate is linked once, so the order is by citation count only; several seeds are what make the ranking tell. Also: each direction as one query in OQL, what the call cost, and a paragraph for a review's methods section once every seed is read.

Reading is held for an hour. If the reply says seeds are waiting (a call may only take so long, and it stops before the day's OpenAlex budget would run out), call again with the same arguments to carry on: nothing already read is read again. Changing direction, min_seeds, limit or detail, or adding seeds, reads only what is new. Changing year, types, filter or citing_order reads the links again.

Limits to tell the user about:
  - One step only: the seeds' own references and citing works, not theirs in turn. To go further, add the candidates that belong to the seeds and run it again.
  - OpenAlex holds no reference list for about one work in five. The reply names the seeds this affects; their references need checking by hand or in another index. A citing work whose own reference list is missing cannot be found either.
  - A preprint and its published version are separate works in OpenAlex, so both can appear.
  - Retracted and withdrawn works are not left out; they are marked.

Cost: $0.0001 for every 200 links read, so about $0.0005 for a seed with 1,000 citing works, and about $0.03 for ${SNOWBALL_MAX_SEEDS} such seeds. openalex_export_works exports the candidates returned, by ID; openalex_keyword_search can take the ones that belong as its seeds, to test whether a search finds them.`,
    inputSchema: z.object({
      seed_ids: z.array(z.string().min(1).max(300)).min(1).max(SNOWBALL_MAX_SEEDS).describe(`The seed works (1-${SNOWBALL_MAX_SEEDS}), each by OpenAlex ID, DOI, PMID or PMCID`),
      direction: z.enum(DIRECTIONS).default("both").describe("both, backward (the works the seeds cite) or forward (the works citing the seeds)"),
      citations_per_seed: z.number().int().min(100).max(SNOWBALL_MAX_CITATIONS).default(SNOWBALL_DEFAULT_CITATIONS)
        .describe(`Citing works to read for each seed (100-${SNOWBALL_MAX_CITATIONS}, default ${SNOWBALL_DEFAULT_CITATIONS})`),
      citing_order: z.enum(ORDERS).default("most_cited").describe("Which citing works a seed with more than citations_per_seed contributes: most_cited or newest"),
      year: z.string().trim().optional().describe('Keep only works published in this year or range: "2019", "2016-2020", "2010-" or "-2015"'),
      types: z.array(z.enum(WORK_TYPES)).max(WORK_TYPES.length).optional().describe("Keep only works of these types"),
      filter: FilterSchema,
      min_seeds: z.number().int().min(1).max(SNOWBALL_MAX_SEEDS).default(1).describe("Keep only works linked to at least this many seeds"),
      limit: z.number().int().min(1).max(SNOWBALL_MAX_CANDIDATES).default(SNOWBALL_DEFAULT_CANDIDATES)
        .describe(`How many of the most connected works to return in full (1-${SNOWBALL_MAX_CANDIDATES}, default ${SNOWBALL_DEFAULT_CANDIDATES})`),
      detail: DetailSchema,
    }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://openalex/snowball-works.html" } },
  }, async ({ seed_ids, direction, citations_per_seed, citing_order, year, types, filter, min_seeds, limit, detail }) => {
    try {
      const years = year ? parseYears(year) : null;
      if (year && !years) {
        return toolError("snowballing", new Error(`The year "${year}" is not one this tool reads. Give one year or a range: "2019", "2016-2020", "2010-" or "-2015".`));
      }
      const started = Date.now();
      const spentBefore = spentUsd();
      const conditions = candidateFilter({ years, types: types ?? [], filter: filter ?? null });
      const filtered = conditions !== "";
      const inWords = [
        year ? `published ${year}` : null,
        types && types.length > 0 ? `type ${[...new Set(types)].join(" or ")}` : null,
        filter?.trim() ? `OpenAlex filter ${filter.trim()}` : null,
      ].filter((c): c is string => Boolean(c));

      // The seeds, in the order given, each once
      const lookup = await fetchWorksByIdentifiers(seed_ids, SNOWBALL_SEED_FIELDS, INCLUDE_PULLED);
      const matched = matchIdentifiers(seed_ids, lookup.works);
      const seedWorks: Work[] = [];
      const notFound: string[] = [];
      matched.forEach((work, i) => {
        if (!work) notFound.push(seed_ids[i].trim());
        else if (!seedWorks.some(w => w.id === work.id)) seedWorks.push(work);
      });
      const base = {
        direction, not_found: notFound, citations_per_seed, citing_order,
        filter: { year: year || null, types: types ?? [], filter: filter?.trim() || null, min_seeds },
        searched_at: new Date(started).toISOString(),
      };
      const missing = notFound.length > 0 ? `Not in OpenAlex, or not an identifier this tool reads: ${notFound.join(", ")}` : null;
      if (seedWorks.length === 0) {
        const output: SnowballOutput = {
          ...base, seeds: [], waiting: 0, stopped_by: null, candidates_total: 0, by_seeds: [], candidates: [],
          sets: { backward: null, forward: null }, cost_usd: spentUsd() - spentBefore, methods_note: null,
        };
        return toolResult(`None of the seed works named was found. ${missing}`, output);
      }

      const wantBackward = direction !== "forward";
      const wantForward = direction !== "backward";
      const seedIds = seedWorks.map(w => shortId(w.id));
      const referenceLists = seedWorks.map(w => (w.referenced_works ?? []).map(shortId));
      const between = seedsLinked(seedIds, referenceLists);
      const seeds: SnowballSeed[] = seedWorks.map((w, i) => ({
        number: i + 1, id: seedIds[i], title: w.display_name || "Untitled", year: w.publication_year ?? null, doi: bareDoi(w.doi),
        cited_by_count: w.cited_by_count ?? 0, references_listed: Math.max(w.referenced_works_count ?? 0, referenceLists[i].length), ...pulled(w),
        state: "waiting", references_read: null, citations_total: null, citations_read: null, citations_cut: false, linked_seeds: between[i], problem: null,
      }));

      // Read each seed's links, three seeds at a time, until the time or the budget allowed is used.
      // A seed already in memory costs nothing, so it is always taken.
      const read: (SeedLinks | null)[] = seeds.map(() => null);
      const reserve = (Math.ceil(limit / 50) + 2) * LIST_REQUEST_USD;
      let stoppedBy: SnowballOutput["stopped_by"] = null;
      await mapLimit(seeds, REQUEST_CONCURRENCY, async (seed, i) => {
        const free = (!wantBackward || isHeld(seed.id, "references", SNOWBALL_MAX_REFERENCES, citing_order, conditions))
          && (!wantForward || isHeld(seed.id, "citations", citations_per_seed, citing_order, conditions));
        if (!free) {
          if (stoppedBy) return;
          if (Date.now() - started > snowballBudget.ms) {
            stoppedBy = "time";
            return;
          }
          const budget = currentBudget();
          const estimate = seedRequests(
            { references: seed.references_listed, citations: seed.cited_by_count },
            { backward: wantBackward, forward: wantForward, citationsPerSeed: citations_per_seed, perPage: API_MAX_PER_PAGE },
          ) * LIST_REQUEST_USD;
          if (budget && budget.remainingUsd < estimate + reserve) {
            stoppedBy = "budget";
            return;
          }
        }
        try {
          const backward = wantBackward ? await readSide(seed.id, "references", SNOWBALL_MAX_REFERENCES, citing_order, conditions) : null;
          const forward = wantForward ? await readSide(seed.id, "citations", citations_per_seed, citing_order, conditions) : null;
          const citing = forward ? forward.links.slice(0, citations_per_seed) : null;
          read[i] = { backward: backward?.links ?? null, forward: citing };
          seed.state = "read";
          seed.references_read = backward ? backward.links.length : null;
          seed.citations_total = forward ? forward.total ?? forward.links.length : null;
          seed.citations_read = citing ? citing.length : null;
          seed.citations_cut = forward != null && citing != null && (forward.total ?? 0) > citing.length;
        } catch (e) {
          seed.state = "failed";
          seed.problem = e instanceof Error ? e.message : String(e);
          if (lasting(e)) stoppedBy ??= "failure";
        }
      });

      const ranked = rankCandidates(seedIds, read);
      const kept = ranked.filter(c => c.seeds >= min_seeds);
      const top = kept.slice(0, limit);
      // Only the candidates returned are asked for in full
      const shape = workListShape(detail);
      const details = top.length > 0
        ? await fetchWorksByIdentifiers(top.map(c => c.id), `${shape.select},is_retracted,is_pulled`, INCLUDE_PULLED)
        : { works: [] as Work[], notFound: [] as string[] };
      const byId = new Map(details.works.map(w => [shortId(w.id), w]));
      const candidates: SnowballCandidate[] = [];
      for (const c of top) {
        const work = byId.get(c.id);
        if (!work) continue;
        const formatted: WorkOutput = formatWorkJson(work, shape.options);
        candidates.push({ work: formatted, seeds: c.seeds, cited_by_seeds: c.cited_by_seeds, cites_seeds: c.cites_seeds, links: c.links, ...pulled(work) });
      }

      const waiting = seeds.filter(s => s.state === "waiting").length;
      const failed = seeds.filter(s => s.state === "failed").length;
      const done = seeds.length - waiting - failed;
      const n = seeds.length;
      const [backwardSet, forwardSet] = done === 0 ? [null, null] : await Promise.all([
        wantBackward ? wholeSet(seedIds, "references", conditions) : null,
        wantForward ? wholeSet(seedIds, "citations", conditions) : null,
      ]);
      const noList = seeds.filter(s => s.references_listed === 0);
      const cut = seeds.filter(s => s.citations_cut);
      const note = waiting === 0 && failed === 0
        ? methodsNote({
            date: new Date(started), direction, seeds: n,
            backward: ranked.filter(c => c.cited_by_seeds > 0).length, forward: ranked.filter(c => c.cites_seeds > 0).length,
            noReferenceList: noList.map(s => s.number), cut: cut.length, citationsPerSeed: citations_per_seed, citingOrder: citing_order,
            conditions: inWords, candidates: ranked.length, minSeeds: min_seeds, kept: kept.length,
          })
        : null;
      const output: SnowballOutput = {
        ...base, seeds, waiting, stopped_by: waiting > 0 || failed > 0 ? stoppedBy : null,
        candidates_total: kept.length, by_seeds: bySeeds(ranked), candidates,
        sets: { backward: backwardSet, forward: forwardSet }, cost_usd: spentUsd() - spentBefore, methods_note: note,
      };

      const lines = [`## Snowballing from ${plural(n, "seed work")}`];
      lines.push(direction === "both" ? "Backward and forward: the works the seeds cite, and the works that cite the seeds."
        : direction === "backward" ? "Backward only: the works the seeds cite."
        : "Forward only: the works that cite the seeds.");
      if (missing) lines.push(missing);
      const again = `Call openalex_snowball_works again with these seed_ids and the same other arguments: ${JSON.stringify(seedIds)}`;
      if (waiting > 0) {
        const budget = currentBudget();
        const why = output.stopped_by === "budget"
          ? `because the day's OpenAlex budget would not cover the rest${budget ? ` (${usd(budget.remainingUsd)} is left)` : ""}. Tell the user; carrying on needs the budget to reset, or a key with more credit`
          : output.stopped_by === "failure" ? "because OpenAlex stopped answering (see the list of seeds)"
          : "because one call may only take so long";
        lines.push(`**${num(done)} of the ${num(n)} seeds have been read so far**, ${why}; the ranking below covers those ${num(done)}. ${again}. What has been read is kept and is not read again.`);
      }
      if (failed > 0) lines.push(`${plural(failed, "seed")} could not be read (see the list of seeds). ${waiting > 0 ? "The next call tries again." : `${again}, to try again.`}`);
      if (inWords.length > 0 || min_seeds > 1) {
        lines.push(`Kept: ${[...inWords, min_seeds > 1 ? `linked to at least ${min_seeds} seeds` : null].filter(Boolean).join("; ")}.`);
      }
      if (ranked.length === 0) {
        lines.push(done === 0 ? "No seed has been read, so there are no candidates yet."
          : filtered ? "No work linked to the seeds passes these filters."
          : "OpenAlex lists no references or citing works for the seeds read.");
      } else {
        lines.push(`${plural(ranked.length, "candidate work")}, the seeds themselves left out. ${output.by_seeds.map(b => `Linked to ${plural(b.seeds, "seed")}: ${num(b.works)}`).join("; ")}.`);
        if (min_seeds > 1 && kept.length === 0) lines.push(`None is linked to ${min_seeds} seeds or more. Pass a lower min_seeds.`);
        if (done === 1 && n === 1) lines.push("With one seed every candidate is linked once, so they are ordered by citation count. Add seeds to rank by connection.");
      }
      const readNoList = noList.filter(s => s.state === "read" && wantBackward);
      if (readNoList.length > 0) {
        lines.push(`**OpenAlex holds no reference list for ${seedNumbers(readNoList.map(s => s.number))}**, so the works ${readNoList.length === 1 ? "it cites" : "they cite"} are not among the candidates. Tell the user: ${readNoList.length === 1 ? "that reference list needs" : "those reference lists need"} checking by hand, or in another index.`);
      }
      const pulledSeeds = seeds.filter(s => s.is_retracted || s.is_withdrawn);
      if (pulledSeeds.length > 0) {
        lines.push(`**${seedNumbers(pulledSeeds.map(s => s.number)).replace(/^s/, "S")} ${pulledSeeds.length === 1 ? "is" : "are"} marked retracted or withdrawn in OpenAlex.** Tell the user.`);
      }
      if (cut.length > 0) {
        lines.push(`For ${cut.length === 1 ? `seed ${cut[0].number}` : `${num(cut.length)} seeds`} only the ${num(citations_per_seed)} ${orderWords(citing_order)} citing works were read (see the list of seeds). To take in more, narrow with year, types or filter, or pass a higher citations_per_seed (up to ${num(SNOWBALL_MAX_CITATIONS)}).`);
      }
      lines.push("", "### Seeds", ...seeds.map(s => seedLine(s, citing_order, filtered)));

      if (candidates.length > 0) {
        lines.push("", kept.length > candidates.length
          ? `### The ${num(candidates.length)} most connected of ${num(kept.length)} candidates`
          : `### ${plural(candidates.length, "candidate")}, the most connected first`);
        if (kept.length > candidates.length) lines.push(`Pass limit (up to ${SNOWBALL_MAX_CANDIDATES}) for more, or min_seeds to keep only the better connected.`);
        lines.push("In each: “cited by seed 2” means seed 2 cites the work; “cites seed 2” means the work cites seed 2.", "");
        lines.push(...candidateLines(candidates, n));
        const flagged = candidates.filter(c => c.is_retracted || c.is_withdrawn).length;
        if (flagged > 0) lines.push("", `**${plural(flagged, "candidate")} above ${flagged === 1 ? "is" : "are"} marked retracted or withdrawn.** Tell the user.`);
      }

      const footer: string[] = [];
      if (backwardSet) footer.push(`Every work the seeds cite${filtered ? " that passes the filters" : ""}: ${num(backwardSet.total)}. ${backwardSet.oql ? oqlLine(backwardSet.oql) : `Filter: ${backwardSet.filter}`}`);
      if (forwardSet) footer.push(`Every work citing a seed${filtered ? " and passing the filters" : ""}: ${num(forwardSet.total)}. ${forwardSet.oql ? oqlLine(forwardSet.oql) : `Filter: ${forwardSet.filter}`}`);
      if (note) footer.push(`For the review's methods section: ${note}`);
      if (output.cost_usd > 0) footer.push(`This call cost about ${usd(output.cost_usd)} of the OpenAlex budget.`);
      if (footer.length > 0) lines.push("", ...footer);
      return toolResult(lines.join("\n"), output);
    } catch (error) {
      return toolError("snowballing", error);
    }
  });
}
