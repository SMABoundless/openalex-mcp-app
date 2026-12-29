import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { ResolveReferencesInputSchema } from "../schemas/common.js";
import {
  CHARACTER_LIMIT, FALLBACK_MAX_SEARCHES, MAX_REFERENCES, OPENALEX_API_KEY, REQUEST_CONCURRENCY,
  SEMANTIC_INTERVAL_MS, WORK_BRIEF_FIELDS, WORK_LIST_FIELDS
} from "../constants.js";
import { openalexRequest, getEntity, shortId, OpenAlexError } from "../services/openalex-client.js";
import { formatWorkJson, workListEntry, toolResult, toolError, READ_ONLY_ANNOTATIONS } from "../services/format-utils.js";
import { percent } from "../services/format-entities.js";
import { mapLimit, spacedQueue } from "../services/concurrency.js";
import {
  parseReference,
  titleCandidates,
  titleSearchValue,
  bestCandidate,
  judgeSearchCandidate,
  judgeIdentifiedWork,
  titleSaysRetracted,
  words
} from "../services/references.js";
import {
  asWork, checkReferences, fitsReferenceCheck, methodOf, notesOf, problemsOf, statusOf, type ReferenceCheck
} from "../services/reference-check.js";
import type { Work, OpenAlexListResponse } from "../types.js";
import type { ResolvedReference, ResolveReferencesOutput, ReferenceStatus } from "../output-types.js";

const REFERENCE_FIELDS = `${WORK_LIST_FIELDS},is_retracted,is_pulled`;

// OpenAlex leaves retracted, withdrawn and removed works out of every search
// unless asked. A reference check has to see them: they are what it looks for.
const INCLUDE_PULLED = { include_pulled: true } as const;

/** Title guesses tried per citation before falling back to semantic search */
const TITLE_ATTEMPTS = 2;
/** Candidates looked at per search */
const CANDIDATES = 5;

const ID_PREFIX = { doi: "", pmid: "pmid:", pmcid: "pmcid:", openalex_id: "" } as const;
const ID_LABEL = { doi: "DOI", pmid: "PMID", pmcid: "PMCID", openalex_id: "OpenAlex ID" } as const;

type Found = Omit<ResolvedReference, "index" | "input">;

const NOT_FOUND: Found = {
  status: "not_found", method: null, work: null, work_is_basic: false, problems: [],
  is_retracted: false, is_withdrawn: false, title_similarity: null, notes: []
};

function found(work: Work, method: Found["method"], status: ReferenceStatus, similarity: number | null, notes: string[]): Found {
  // OpenAlex's retraction flag misses some works whose title carries the publisher's retraction note
  const flagged = Boolean(work.is_retracted);
  const retracted = flagged || titleSaysRetracted(work.display_name ?? "");
  const retractionNote = flagged
    ? "This work has been retracted."
    : "The title of this work in OpenAlex marks it as retracted.";
  // Pulled without being retracted: withdrawn or removed by the publisher, host or authors
  const withdrawn = !retracted && Boolean(work.is_pulled);
  const warning = retracted ? [retractionNote] : withdrawn ? ["This work has been withdrawn or removed."] : [];
  return {
    status,
    method,
    work: formatWorkJson(work, { compact: true }),
    work_is_basic: false,
    problems: [],
    is_retracted: retracted,
    is_withdrawn: withdrawn,
    title_similarity: similarity,
    notes: [...warning, ...notes]
  };
}

/** True when OpenAlex or the work's own title marks it retracted, withdrawn or removed. */
function isPulled(work: Work): boolean {
  return Boolean(work.is_retracted) || Boolean(work.is_pulled) || titleSaysRetracted(work.display_name ?? "");
}

async function searchByTitle(reference: string, semantic: ReturnType<typeof spacedQueue>): Promise<Found> {
  const pick = (works: Work[], method: Found["method"]): Found | null => {
    const byId = new Map(works.map(w => [w.id, w]));
    const best = bestCandidate(works.map(w => formatWorkJson(w, { compact: true })), reference);
    if (!best || best.judgement.status === "not_found") return null;
    const chosen = byId.get(best.work.id)!;
    // OpenAlex can hold two records of one title, such as a withdrawn preprint and
    // the published paper. When an equally good match differs on this, say so.
    const twin = works.find(w => {
      if (w.id === chosen.id || isPulled(w) === isPulled(chosen)) return false;
      const j = judgeSearchCandidate(formatWorkJson(w, { compact: true }), reference);
      return j.status === best.judgement.status && j.similarity === best.judgement.similarity;
    });
    const twinNote = twin
      ? [isPulled(chosen)
        ? `OpenAlex also holds a record of this title that is not retracted or withdrawn (${shortId(twin.id)}). Check which version the reference means.`
        : `OpenAlex also holds a record of this title that is retracted or withdrawn (${shortId(twin.id)}). Check which version the reference means.`]
      : [];
    return found(chosen, method, best.judgement.status, best.judgement.similarity, [...best.judgement.notes, ...twinNote]);
  };

  let fallback: Found | null = null;
  // A title search needs every word to be in the title, so try the likeliest pieces of the citation in turn
  for (const title of titleCandidates(reference).slice(0, TITLE_ATTEMPTS)) {
    const value = titleSearchValue(title);
    if (words(value).length < 2) continue;
    const data = await openalexRequest<OpenAlexListResponse<Work>>({
      endpoint: "works",
      params: { filter: `title.search:${value}`, ...INCLUDE_PULLED },
      perPage: CANDIDATES,
      select: REFERENCE_FIELDS,
    });
    const result = pick(data.results, "title_search");
    if (result?.status === "likely") return result;
    fallback ??= result;
  }

  // Citations without clear punctuation defeat the title guess; semantic search copes with those
  const data = await semantic(() => openalexRequest<OpenAlexListResponse<Work>>({
    endpoint: "works",
    params: { "search.semantic": reference, ...INCLUDE_PULLED },
    perPage: CANDIDATES,
    select: REFERENCE_FIELDS,
  }));
  const result = pick(data.results, "semantic_search");
  if (result?.status === "likely") return result;
  return fallback ?? result ?? NOT_FOUND;
}

// ============================================
// OpenAlex's reference check
// ============================================

/**
 * The full records of the works a check matched, by ID. The check gives only
 * basic details, without citation counts or access. It has been paid for by
 * now, so a failure here leaves records out rather than losing its results.
 */
async function fullRecords(ids: string[]): Promise<Map<string, Work>> {
  if (ids.length === 0) return new Map();
  try {
    const data = await openalexRequest<OpenAlexListResponse<Work>>({
      endpoint: "works",
      params: { filter: `openalex_id:${ids.map(shortId).join("|")}`, ...INCLUDE_PULLED },
      perPage: ids.length,
      select: `${WORK_BRIEF_FIELDS},is_retracted,is_pulled`,
    });
    return new Map(data.results.map(w => [w.id, w]));
  } catch {
    return new Map();
  }
}

function fromCheck(check: ReferenceCheck, status: ReferenceStatus, records: Map<string, Work>): Found {
  const problems = problemsOf(check);
  const notes = notesOf(check);
  if (!check.work || status === "not_found") return { ...NOT_FOUND, problems, notes };
  const full = records.get(check.work.id);
  const basic = asWork(check.work);
  // Either record may carry the mark; a retraction must not be lost to a difference between them
  const work = {
    ...(full ?? basic),
    is_retracted: Boolean(full?.is_retracted || basic.is_retracted),
    is_pulled: Boolean(full?.is_pulled || basic.is_pulled),
  };
  return { ...found(work, methodOf(check), status, null, notes), work_is_basic: !full, problems };
}

/** Checks the references at `indices` with OpenAlex. Those it could not check are left out. */
async function checkWithOpenAlex(references: string[], indices: number[]): Promise<Map<number, Found>> {
  const checks = await checkReferences(indices.map(i => references[i]));
  const ids = new Set(checks.flatMap(c => (c.work ? [c.work.id] : [])));
  const records = await fullRecords([...ids]);
  const results = new Map<number, Found>();
  checks.forEach((check, n) => {
    const status = statusOf(check);
    if (status) results.set(indices[n], fromCheck(check, status, records));
  });
  return results;
}

// ============================================
// This app's own check
// ============================================

async function resolveOne(reference: string, semantic: ReturnType<typeof spacedQueue>): Promise<Found> {
  const parsed = parseReference(reference);

  if (parsed.id) {
    try {
      const work = await getEntity<Work>("works", `${ID_PREFIX[parsed.id.kind]}${parsed.id.value}`, REFERENCE_FIELDS);
      const judgement = judgeIdentifiedWork(formatWorkJson(work, { compact: true }), reference, parsed.hasText);
      return found(work, parsed.id.kind, judgement.status, judgement.similarity, judgement.notes);
    } catch (error) {
      if (!(error instanceof OpenAlexError) || error.status !== 404) throw error;
      const label = ID_LABEL[parsed.id.kind];
      const note = `The ${label} ${parsed.id.value} is not in OpenAlex.`;
      if (!parsed.hasText) return { ...NOT_FOUND, notes: [note] };
      // The identifier may be mistyped; the rest of the citation can still be matched
      const byTitle = await searchByTitle(reference, semantic);
      return { ...byTitle, notes: [note, ...byTitle.notes] };
    }
  }

  return searchByTitle(reference, semantic);
}

const STATUS_LABEL: Record<ReferenceStatus, string> = {
  matched: "Found",
  likely: "Likely match",
  possible: "Possible match, check it",
  not_found: "Not found",
  error: "Could not be checked"
};

/** In a list longer than this, a reference with nothing to report takes one line of the text. */
const SHORT_LIST = 25;

function referenceText(r: ResolvedReference, brief: boolean): string {
  const pulled = r.is_retracted ? " · RETRACTED" : r.is_withdrawn ? " · WITHDRAWN OR REMOVED" : "";
  if (brief && r.work && r.status === "matched" && r.problems.length === 0 && r.notes.length === 0 && !pulled) {
    const year = r.work.publication_year ? ` (${r.work.publication_year})` : "";
    return `${r.index}. **${STATUS_LABEL[r.status]}** ${[`${r.work.title}${year}`, r.work.doi, shortId(r.work.id)].filter(Boolean).join(" · ")}`;
  }
  const shown = r.input.length > 200 ? `${r.input.slice(0, 200)}…` : r.input;
  const how = r.method === "title_search" || r.method === "semantic_search"
    ? ` (title match ${percent(r.title_similarity ?? 0)})`
    : "";
  const lines = [
    `${r.index}. **${STATUS_LABEL[r.status]}**${how}${pulled}${r.problems.map(p => ` · ${p.label}`).join("")}`,
    `   Reference: ${shown}`
  ];
  if (r.work && r.work_is_basic) {
    const w = r.work;
    lines.push(
      `   Work: **${w.title}**${w.publication_year ? ` (${w.publication_year})` : ""}`,
      `   ${[w.source?.name, w.doi, shortId(w.id)].filter(Boolean).join(" · ")}`
    );
  } else if (r.work) {
    // Reuse the list layout without its number or abstract
    const entry = workListEntry({ ...r.work, abstract: null }, 0).split("\n");
    lines.push(`   Work: ${entry[0].replace(/^0\. /, "")}`, ...entry.slice(1));
  }
  for (const note of r.notes) lines.push(`   Note: ${note}`);
  return lines.join("\n");
}

/** As many entries, in order, as fit in `room` characters. */
function referenceList(results: ResolvedReference[], room: number): string {
  const brief = results.length > SHORT_LIST;
  const kept: string[] = [];
  let used = 0;
  for (const r of results) {
    const entry = referenceText(r, brief);
    if (used + entry.length + 2 > room) {
      kept.push(`References ${r.index} to ${results.length} are left out of this text for length; the view lists them all.`);
      break;
    }
    kept.push(entry);
    used += entry.length + 2;
  }
  return kept.join("\n\n");
}

/** "Reference 3", "References 3 and 7", "References 3, 7 and 9" */
function referenceNumbers(indices: number[]): string {
  const n = indices.map(i => String(i + 1));
  if (n.length === 1) return `Reference ${n[0]}`;
  return `References ${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
}

const SIMPLER_CHECK = "It can miss a wrong title, author or year when a reference's identifier is right.";

/** Says which references this app checked itself, and why. */
function simplerCheckNotice(reasons: Map<string, number[]>, total: number): string | null {
  if (reasons.size === 0) return null;
  const parts = [...reasons].map(([reason, indices]) => {
    const which = indices.length === total && total > 1 ? "The references" : referenceNumbers(indices);
    return `${which} ${indices.length === 1 ? "was" : "were"} checked by this app's simpler check, not OpenAlex's reference check: ${reason}`;
  });
  return [...parts, SIMPLER_CHECK].join(" ");
}

/** A reason as the end of a sentence. */
const asReason = (error: unknown): string => {
  const message = (error instanceof Error ? error.message : String(error)).trim();
  return /[.!?]$/.test(message) ? message : `${message}.`;
};

export function registerReferencesTools(server: McpServer): void {
  registerAppTool(server, "openalex_resolve_references", {
    title: "Check References Against OpenAlex",
    description: `Check a list of references against OpenAlex: confirm each one exists, get its correct details, and flag any that are retracted, withdrawn or removed.

Use this to:
- Verify a reference list or bibliography, including references written by an AI model
- Turn loosely written citations into records with DOIs and OpenAlex IDs
- Spot retracted papers in a reference list

Each reference can be a DOI, a PMID, a PMCID, an OpenAlex ID, or a citation in any style. Give citations whole, as printed. ${OPENALEX_API_KEY
  ? "OpenAlex's reference check finds the work a citation describes, and says whether its identifiers belong to that work and whether its title, authors or year differ."
  : "A citation containing a DOI is looked up by that DOI, and its title is compared with the work the DOI leads to. A citation without an identifier is matched by its title. With an OPENALEX_API_KEY set, OpenAlex's reference check would also catch wrong authors and years."}

Args:
  - references (string[]): 1-${MAX_REFERENCES} references, one per item

Returns: For each reference, in the order given, a status and the matching work if there is one:
  - Found: the work is in OpenAlex. The reference can still get something wrong, which is named beside the status (such as "DOI belongs to another work" or "Year differs"): tell the user
  - Likely match: located by title; nearly all of the title, an author and the year agree
  - Possible match: something similar exists but it differs (the labels and notes say how); check it by hand
  - Not found: nothing close enough in OpenAlex. This does not prove the reference is invented: OpenAlex is large but not complete, and books and older works are less well covered.

Cost: ${OPENALEX_API_KEY
  ? "a bare identifier is free. Each citation costs $0.001, with or without an identifier. OpenAlex passes citations through an AI model at an outside provider."
  : "references with an identifier are free. Each citation without one costs $0.001 to $0.003."}`,
    inputSchema: z.object(ResolveReferencesInputSchema),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://openalex/resolve-references.html" } },
  }, async ({ references }) => {
    try {
      // A bare identifier has nothing to compare, so the free lookup does for it
      const parsed = references.map(parseReference);
      const citations = references.flatMap((_, i) => (parsed[i].hasText ? [i] : []));

      const checked = new Map<number, Found>();
      // Why this app checks a citation itself, and which ones
      const reasons = new Map<string, number[]>();
      if (OPENALEX_API_KEY) {
        const sent = citations.filter(i => fitsReferenceCheck(references[i]));
        const unfit = citations.filter(i => !fitsReferenceCheck(references[i]));
        if (unfit.length > 0) reasons.set("OpenAlex takes references of 3 to 1,000 characters.", unfit);
        if (sent.length > 0) {
          try {
            for (const [i, result] of await checkWithOpenAlex(references, sent)) checked.set(i, result);
            const missed = sent.filter(i => !checked.has(i));
            if (missed.length > 0) reasons.set("OpenAlex reported an error.", missed);
          } catch (error) {
            reasons.set(asReason(error), sent);
          }
        }
      } else if (citations.length > 0) {
        reasons.set("it needs an OPENALEX_API_KEY, and none is set.", citations);
      }

      const semantic = spacedQueue(SEMANTIC_INTERVAL_MS);
      let searches = 0;
      let firstError: unknown;
      const results = await mapLimit(references, REQUEST_CONCURRENCY, async (input, i): Promise<ResolvedReference> => {
        const done = checked.get(i);
        if (done) return { index: i + 1, input, ...done };
        if (!parsed[i].id && ++searches > FALLBACK_MAX_SEARCHES) {
          return {
            index: i + 1, input, ...NOT_FOUND, status: "error",
            notes: [`Not checked: this app searches for at most ${FALLBACK_MAX_SEARCHES} citations in one call. Send it again.`]
          };
        }
        try {
          return { index: i + 1, input, ...(await resolveOne(input, semantic)) };
        } catch (error) {
          firstError ??= error;
          const message = error instanceof Error ? error.message : String(error);
          return { index: i + 1, input, ...NOT_FOUND, status: "error", notes: [message] };
        }
      });

      // If nothing could be checked, report the cause as an error instead of a list of failures
      if (results.every(r => r.status === "error")) throw firstError;

      const count = (status: ReferenceStatus): number => results.filter(r => r.status === status).length;
      const output: ResolveReferencesOutput = {
        results,
        notice: simplerCheckNotice(reasons, results.length),
        summary: {
          total: results.length,
          matched: count("matched"),
          with_problems: results.filter(r => r.status === "matched" && r.problems.length > 0).length,
          likely: count("likely"),
          possible: count("possible"),
          not_found: count("not_found"),
          errors: count("error"),
          retracted: results.filter(r => r.is_retracted).length,
          withdrawn: results.filter(r => r.is_withdrawn).length,
        },
      };

      const s = output.summary;
      const tally = [
        `${s.matched} found${s.with_problems > 0 ? ` (${s.with_problems} with errors)` : ""}`,
        `${s.likely} likely`,
        `${s.possible} possible`,
        `${s.not_found} not found`,
        s.errors > 0 ? `${s.errors} could not be checked` : null,
      ].filter(Boolean).join(", ");
      const head = [
        `## ${s.total} reference${s.total === 1 ? "" : "s"} checked`,
        `${tally}.${s.retracted > 0 ? ` ${s.retracted} retracted.` : ""}${s.withdrawn > 0 ? ` ${s.withdrawn} withdrawn or removed.` : ""}`,
        ...(output.notice ? ["", output.notice] : []),
        "",
      ].join("\n");
      // Leaves room for the note about the budget that may follow
      const text = `${head}\n${referenceList(results, CHARACTER_LIMIT - head.length - 1000)}`;
      return toolResult(text, output);
    } catch (error) {
      return toolError("checking references", error);
    }
  });
}
