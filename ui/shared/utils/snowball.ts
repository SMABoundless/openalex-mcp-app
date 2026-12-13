// What the snowballing view works out for itself. Pure, so it can be tested
// without a browser.
import type { SnowballCandidate, SnowballOutput, SnowballSeed } from "../../../server/output-types";
import { formatNumber, shortId } from "./format";

/** Most seeds one snowballing takes; the server's limit */
export const MAX_SEEDS = 50;
/** Most candidates one call returns in full; the server's limit */
export const MAX_CANDIDATES = 500;
/** Most citing works read for one seed; the server's limit */
export const MAX_CITATIONS = 10000;

export type SnowballOrder = "connected" | "cited" | "newest";

const plural = (n: number, one: string, many = `${one}s`): string => `${formatNumber(n)} ${n === 1 ? one : many}`;
const list = (items: (string | number)[]): string => (items.length <= 2 ? items.join(" and ") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

/** The candidates in another order. "connected" is the order they arrive in. */
export function orderCandidates(candidates: SnowballCandidate[], order: SnowballOrder): SnowballCandidate[] {
  if (order === "connected") return candidates;
  const sorted = [...candidates];
  if (order === "cited") sorted.sort((a, b) => b.work.cited_by_count - a.work.cited_by_count);
  else sorted.sort((a, b) => (b.work.publication_date ?? String(b.work.publication_year ?? "")).localeCompare(a.work.publication_date ?? String(a.work.publication_year ?? "")));
  return sorted;
}

/**
 * The seeds for another round: the present ones, then the ticked candidates,
 * as far as the limit allows. `added` is how many of the ticked went in.
 */
export function withTicked(data: Pick<SnowballOutput, "seeds">, ticked: Iterable<string>, max: number = MAX_SEEDS): { ids: string[]; added: number; left: number } {
  const ids = data.seeds.map((s) => s.id);
  const have = new Set(ids);
  let added = 0;
  let left = 0;
  for (const full of ticked) {
    const id = shortId(full);
    if (have.has(id)) continue;
    if (ids.length >= max) {
      left++;
      continue;
    }
    ids.push(id);
    have.add(id);
    added++;
  }
  return { ids, added, left };
}

/** The choices for "linked to at least": 1 up to the most seeds any candidate is linked to, six at most. */
export function minSeedChoices(data: Pick<SnowballOutput, "by_seeds" | "filter">): number[] {
  const most = Math.max(1, data.filter.min_seeds, ...data.by_seeds.map((b) => b.seeds));
  return Array.from({ length: Math.min(most, 6) }, (_, i) => i + 1);
}

/** How many candidates are linked to at least this many seeds. */
export function linkedToAtLeast(data: Pick<SnowballOutput, "by_seeds">, seeds: number): number {
  return data.by_seeds.filter((b) => b.seeds >= seeds).reduce((sum, b) => sum + b.works, 0);
}

/** How many candidates to ask for next: twice as many, at least 200, and no more than there are or the server gives. */
export function nextLimit(data: Pick<SnowballOutput, "candidates" | "candidates_total">): number | null {
  if (data.candidates.length >= data.candidates_total || data.candidates.length >= MAX_CANDIDATES) return null;
  return Math.min(MAX_CANDIDATES, data.candidates_total, Math.max(200, data.candidates.length * 2));
}

/** How many citing works to read for each seed next: twice as many, up to the server's limit. Null at the limit. */
export function nextCitations(data: Pick<SnowballOutput, "citations_per_seed">): number | null {
  return data.citations_per_seed >= MAX_CITATIONS ? null : Math.min(MAX_CITATIONS, data.citations_per_seed * 2);
}

/** "the works the seeds cite and the works that cite them", for the heading. */
export function directionWords(direction: SnowballOutput["direction"]): string {
  return direction === "backward" ? "the works the seeds cite" : direction === "forward" ? "the works that cite the seeds" : "the works the seeds cite and the works that cite them";
}

/** "seed 3", "seeds 1 and 4", "seeds 1, 2 and 5". */
export function seedNumbers(numbers: number[]): string {
  return `seed${numbers.length === 1 ? "" : "s"} ${list(numbers)}`;
}

/** The conditions candidates had to meet, in words; empty when there were none. */
export function conditionWords(filter: SnowballOutput["filter"]): string[] {
  return [
    filter.year ? `published ${filter.year}` : null,
    filter.types.length > 0 ? `type ${filter.types.join(" or ")}` : null,
    filter.filter ? `filter ${filter.filter}` : null,
  ].filter((c): c is string => Boolean(c));
}

/** What was read for a seed, as one line under its title. */
export function seedFacts(seed: SnowballSeed, data: Pick<SnowballOutput, "citing_order" | "filter">): string {
  if (seed.state === "waiting") return "Not read yet";
  if (seed.state === "failed") return `Could not be read: ${seed.problem ?? "the request failed"}`;
  const filtered = conditionWords(data.filter).length > 0;
  const facts = [
    seed.references_read == null ? null
      : seed.references_listed === 0 ? "no reference list in OpenAlex"
      : filtered ? `${formatNumber(seed.references_read)} of ${plural(seed.references_listed, "reference")} pass the filters`
      : seed.references_read < seed.references_listed ? `${formatNumber(seed.references_read)} of ${plural(seed.references_listed, "reference")} read, the rest not listed by OpenAlex`
      : `${plural(seed.references_read, "reference")} read`,
    seed.citations_read == null ? null
      : seed.citations_cut ? `the ${formatNumber(seed.citations_read)} ${data.citing_order === "newest" ? "newest" : "most cited"} of ${formatNumber(seed.citations_total ?? seed.cited_by_count)} citing works read`
      : `${plural(seed.citations_read, "citing work")} read`,
    seed.linked_seeds > 0 ? `linked to ${plural(seed.linked_seeds, "other seed")}` : null,
  ].filter(Boolean);
  return facts.join(" · ").replace(/^./, (first) => first.toUpperCase());
}

export interface Choice {
  label: string;
  active: boolean;
  /** The arguments to ask again with */
  changes: Record<string, unknown>;
  title?: string;
}

/**
 * The buttons for the years: any, the last five, the last ten, and the range
 * in force when it is none of those, so the row always shows what was asked.
 */
export function yearChoices(year: string | null, thisYear: number): Choice[] {
  const five = `${thisYear - 4}-`;
  const ten = `${thisYear - 9}-`;
  const choices: Choice[] = [
    { label: "Any year", active: !year, changes: { year: undefined } },
    { label: "Last 5 years", active: year === five, changes: { year: five }, title: `Published ${thisYear - 4} or later` },
    { label: "Last 10 years", active: year === ten, changes: { year: ten }, title: `Published ${thisYear - 9} or later` },
  ];
  if (year && year !== five && year !== ten) choices.push({ label: year, active: true, changes: { year } });
  return choices;
}

const TYPE_CHOICES: { label: string; types: string[] }[] = [
  { label: "Articles", types: ["article"] },
  { label: "Reviews", types: ["review"] },
  { label: "Preprints", types: ["preprint"] },
  { label: "Books and chapters", types: ["book", "book-chapter"] },
];

/** The buttons for the types of work, with the set in force when it is none of the usual ones. */
export function typeChoices(types: string[]): Choice[] {
  const now = [...types].sort().join("|");
  const choices: Choice[] = [
    { label: "Any type", active: types.length === 0, changes: { types: undefined } },
    ...TYPE_CHOICES.map((c) => ({ label: c.label, active: [...c.types].sort().join("|") === now, changes: { types: c.types } })),
  ];
  if (types.length > 0 && !choices.some((c) => c.active)) choices.push({ label: types.join(", "), active: true, changes: { types } });
  return choices;
}

/** Why seeds are waiting, to finish the sentence "…have been read so far, because". */
export function waitingWords(stoppedBy: SnowballOutput["stopped_by"]): string {
  return stoppedBy === "budget" ? "the day's OpenAlex budget would not cover the rest"
    : stoppedBy === "failure" ? "OpenAlex stopped answering"
    : "one request may only take so long";
}

/** A small sum of money as OpenAlex charges it: "$0.0017", "$0.13". */
export function usd(n: number): string {
  return `$${n.toFixed(n >= 0.1 ? 2 : 4)}`;
}
