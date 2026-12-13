// Snowballing: from a set of seed works, the works they cite and the works
// that cite them, ranked by how many of the seeds each is linked to.
//
// Everything here is pure: the links are read elsewhere and handed in.
// The approach follows the Semantic Scholar MCP app's snowballing. OpenAlex
// records no purpose or influence for a citation, so links carry none; in
// return it applies filters before the links are read.
import type { SnowballLink } from "../output-types.js";

/** One end of a citation: the work at the other end from the seed, by its short OpenAlex ID. */
export interface Link {
  id: string;
  citations: number;
}

/** What was read for one seed. A side is null when it was not asked for or not read. */
export interface SeedLinks {
  /** The works the seed cites */
  backward: Link[] | null;
  /** The works that cite the seed */
  forward: Link[] | null;
}

export interface Ranked {
  id: string;
  citations: number;
  seeds: number;
  cited_by_seeds: number;
  cites_seeds: number;
  links: SnowballLink[];
}

/**
 * A year or a range of years: "2019", "2016-2020", "2010-" (2010 on) or
 * "-2015" (up to 2015). Null when the text is none of these.
 */
export function parseYears(text: string): { from: number | null; to: number | null } | null {
  const range = text.trim().match(/^(\d{4})?\s*[-–:]\s*(\d{4})?$/);
  if (range && (range[1] || range[2])) {
    const from = range[1] ? Number(range[1]) : null;
    const to = range[2] ? Number(range[2]) : null;
    return from != null && to != null && from > to ? null : { from, to };
  }
  const one = text.trim().match(/^\d{4}$/);
  return one ? { from: Number(one[0]), to: Number(one[0]) } : null;
}

/**
 * The conditions a candidate must meet, as one OpenAlex filter: the years,
 * the types and any filter given in OpenAlex's own syntax. Empty when there
 * are none. OpenAlex applies it, so only works that pass are read.
 */
export function candidateFilter(options: { years: { from: number | null; to: number | null } | null; types: string[]; filter: string | null }): string {
  const parts: string[] = [];
  const y = options.years;
  if (y && (y.from != null || y.to != null)) {
    parts.push(`publication_year:${y.from != null && y.from === y.to ? y.from : `${y.from ?? ""}-${y.to ?? ""}`}`);
  }
  const types = [...new Set(options.types)].sort();
  if (types.length > 0) parts.push(`type:${types.join("|")}`);
  const own = (options.filter ?? "").trim().replace(/^,+|,+$/g, "");
  if (own) parts.push(own);
  return parts.join(",");
}

/**
 * The candidates: every work linked to a seed that is not itself a seed, the
 * most connected first. A work linked to more seeds comes before one linked
 * to fewer; then one with more links of either kind; then the more cited;
 * then by ID, so the order is the same every time.
 *
 * `read[i]` holds the links of seed i, or null when that seed has not been read.
 */
export function rankCandidates(seedIds: string[], read: (SeedLinks | null)[]): Ranked[] {
  const isSeed = new Set(seedIds);
  const found = new Map<string, Ranked>();

  read.forEach((links, i) => {
    if (!links) return;
    for (const [kind, side] of [["cited_by_seed", links.backward], ["cites_seed", links.forward]] as const) {
      for (const link of side ?? []) {
        // A seed that cites another seed is not a candidate; seedsLinked counts those
        if (isSeed.has(link.id)) continue;
        let candidate = found.get(link.id);
        if (!candidate) {
          candidate = { id: link.id, citations: link.citations, seeds: 0, cited_by_seeds: 0, cites_seeds: 0, links: [] };
          found.set(link.id, candidate);
        }
        if (candidate.links.some(l => l.seed === i + 1 && l.kind === kind)) continue;
        candidate.links.push({ seed: i + 1, kind });
      }
    }
  });

  const candidates = [...found.values()];
  for (const c of candidates) {
    c.seeds = new Set(c.links.map(l => l.seed)).size;
    c.cited_by_seeds = c.links.filter(l => l.kind === "cited_by_seed").length;
    c.cites_seeds = c.links.filter(l => l.kind === "cites_seed").length;
    c.links.sort((a, b) => a.seed - b.seed || a.kind.localeCompare(b.kind));
  }
  candidates.sort((a, b) => b.seeds - a.seeds || b.links.length - a.links.length || b.citations - a.citations || a.id.localeCompare(b.id));
  return candidates;
}

/**
 * For each seed, how many of the other seeds it cites or is cited by. Worked
 * out from the seeds' own reference lists, so it does not depend on what has
 * been read or on any filter.
 */
export function seedsLinked(seedIds: string[], referenceLists: string[][]): number[] {
  const index = new Map(seedIds.map((id, i) => [id, i]));
  const between: Set<number>[] = seedIds.map(() => new Set<number>());
  referenceLists.forEach((references, i) => {
    for (const id of references) {
      const other = index.get(id);
      if (other === undefined || other === i) continue;
      between[i].add(other);
      between[other].add(i);
    }
  });
  return between.map(set => set.size);
}

/** How many candidates are linked to each number of seeds, most seeds first. */
export function bySeeds(candidates: Pick<Ranked, "seeds">[]): { seeds: number; works: number }[] {
  const counts = new Map<number, number>();
  for (const c of candidates) counts.set(c.seeds, (counts.get(c.seeds) ?? 0) + 1);
  return [...counts].map(([seeds, works]) => ({ seeds, works })).sort((a, b) => b.seeds - a.seeds);
}

const list = (items: (string | number)[]): string => (items.length <= 2 ? items.join(" and ") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

/** "seed 3", "seeds 1 and 4", "seeds 1, 2 and 5" */
export function seedNumbers(numbers: number[]): string {
  return `seed${numbers.length === 1 ? "" : "s"} ${list(numbers)}`;
}

/** How a candidate is linked to the seeds, in words: "cited by seeds 1 and 4; cites seed 2". */
export function linksInWords(links: SnowballLink[]): string {
  const parts: string[] = [];
  for (const [kind, verb] of [["cited_by_seed", "cited by"], ["cites_seed", "cites"]] as const) {
    const these = links.filter(l => l.kind === kind);
    if (these.length > 0) parts.push(`${verb} ${seedNumbers(these.map(l => l.seed))}`);
  }
  return parts.join("; ");
}

/**
 * Pages of links one seed takes to read, at `perPage` links a page: an upper
 * estimate made before reading, from the seed's own counts. A side that turns
 * out empty still costs the one request that finds that out.
 */
export function seedRequests(seed: { references: number; citations: number }, options: { backward: boolean; forward: boolean; citationsPerSeed: number; perPage: number }): number {
  const pages = (n: number): number => Math.max(1, Math.ceil(n / options.perPage));
  return (options.backward ? pages(seed.references) : 0) + (options.forward ? pages(Math.min(seed.citations, options.citationsPerSeed)) : 0);
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const num = (n: number): string => n.toLocaleString("en-US");
const works = (n: number): string => `${num(n)} work${n === 1 ? "" : "s"}`;

export interface MethodsFacts {
  /** When the snowballing was run */
  date: Date;
  direction: "both" | "backward" | "forward";
  seeds: number;
  /** Candidates the seeds cite, and candidates citing the seeds; a work can be both */
  backward: number;
  forward: number;
  /** The numbers of the seeds OpenAlex holds no reference list for */
  noReferenceList: number[];
  /** Seeds with more citing works than were read */
  cut: number;
  citationsPerSeed: number;
  citingOrder: "most_cited" | "newest";
  /** The conditions applied, in words; empty when none */
  conditions: string[];
  /** Candidates after repeats and the seeds are removed */
  candidates: number;
  minSeeds: number;
  /** Candidates linked to at least minSeeds seeds */
  kept: number;
}

/**
 * A paragraph for a review's methods section, saying what was searched, when,
 * from what and with what limits: the things PRISMA-S asks to be reported for
 * citation searching.
 */
export function methodsNote(f: MethodsFacts): string {
  const day = `${f.date.getUTCDate()} ${MONTHS[f.date.getUTCMonth()]} ${f.date.getUTCFullYear()}`;
  const sentences = [
    `Citation searching was carried out in OpenAlex (https://openalex.org) on ${day}, starting from ${num(f.seeds)} seed work${f.seeds === 1 ? "" : "s"}.`,
  ];
  if (f.direction !== "forward") {
    const gap = f.noReferenceList.length > 0 ? `; OpenAlex holds no reference list for ${seedNumbers(f.noReferenceList)}` : "";
    sentences.push(`Backward: the works in each seed's reference list, as OpenAlex records it (${works(f.backward)}${gap}).`);
  }
  if (f.direction !== "backward") {
    const cap = f.cut > 0
      ? `; for ${f.cut === 1 ? "1 seed" : `${num(f.cut)} seeds`} with more than ${num(f.citationsPerSeed)} citing works, only the ${num(f.citationsPerSeed)} ${f.citingOrder === "newest" ? "newest" : "most cited"} were taken`
      : "";
    sentences.push(`Forward: the works OpenAlex lists as citing each seed (${works(f.forward)}${cap}).`);
  }
  if (f.conditions.length > 0) sentences.push(`Only works meeting these conditions were taken: ${f.conditions.join("; ")}.`);
  sentences.push("Retracted and withdrawn works were not left out.");
  const kept = f.minSeeds > 1 ? `, of which ${num(f.kept)} ${f.kept === 1 ? "is" : "are"} linked to ${f.minSeeds} or more seeds` : "";
  sentences.push(`After repeats and the seeds themselves were removed, ${works(f.candidates)} remained${kept}.`);
  return sentences.join(" ");
}
