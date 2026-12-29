// OpenAlex's own reference check, POST /references/check.
//
// It reads each reference as printed, finds the work cited, and says whether
// the printed identifiers belong to that work and whether the title, authors or
// year differ. The matching in references.ts does less, but is free for
// references with an identifier and needs no API key, so it stays as the
// fallback: see tools/references.ts.
//
// Documented at https://help.openalex.org/api/checking-references. Everything
// here but the request itself is pure, so it can be tested directly.
import { REFERENCE_CHECK_MAX_CHARS, REFERENCE_CHECK_MIN_CHARS, REFERENCE_CHECK_TIMEOUT_MS } from "../constants.js";
import type { ReferenceMethod, ReferenceProblem, ReferenceStatus } from "../output-types.js";
import type { Work } from "../types.js";
import { spacedQueue } from "./concurrency.js";
import { OpenAlexError, openalexPost } from "./openalex-client.js";

/** The short record of a work the check returns. */
export interface CheckedWork {
  id: string;
  doi?: string | null;
  title?: string | null;
  publication_year?: number | null;
  /** Names of the first ten authors */
  authors?: string[];
  source?: string | null;
  is_retracted?: boolean;
  is_pulled?: boolean;
}

/** An identifier printed in a reference. Types and statuses are open strings: OpenAlex may add to them. */
export interface CheckedIdentifier {
  type: string;
  value: string;
  status: string;
  work_id?: string | null;
  work?: CheckedWork | null;
}

/** One reference's result, in the order sent. */
export interface ReferenceCheck {
  status: string;
  matched_on?: string | null;
  work_id?: string | null;
  work?: CheckedWork | null;
  differences?: string[];
  identifiers?: CheckedIdentifier[];
  note?: string | null;
}

/** A reference as it is sent: on one line. */
export function printedReference(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

/** True when a reference has a length the check accepts. One outside it would have the whole list refused. */
export function fitsReferenceCheck(raw: string): boolean {
  const { length } = printedReference(raw);
  return length >= REFERENCE_CHECK_MIN_CHARS && length <= REFERENCE_CHECK_MAX_CHARS;
}

// OpenAlex checks one list at a time per account and refuses a second one
const queue = spacedQueue(0);

/** Checks up to 100 references. The results are in the order of the list. */
export async function checkReferences(references: string[]): Promise<ReferenceCheck[]> {
  const data = await queue(() => openalexPost<{ results?: ReferenceCheck[] }>(
    "references/check",
    { references: references.map(printedReference) },
    { timeoutMs: REFERENCE_CHECK_TIMEOUT_MS, keyInHeader: true },
  ));
  // Results are matched to references by position, so a short list cannot be used
  if (!Array.isArray(data.results) || data.results.length !== references.length) {
    throw new OpenAlexError("OpenAlex's reference check sent back an incomplete list.", 0);
  }
  return data.results;
}

/** A result's status in this app's terms; null when OpenAlex could not check the reference. */
export function statusOf(check: ReferenceCheck): ReferenceStatus | null {
  if (check.status === "not_found") return "not_found";
  if (!check.work) return null;
  if (check.status === "found") return "matched";
  if (check.status === "uncertain") return "possible";
  return null;
}

type IdMethod = Extract<ReferenceMethod, "doi" | "pmid" | "pmcid" | "arxiv" | "openalex_id">;

const ID_TYPES: Record<string, { method: IdMethod; label: string }> = {
  doi: { method: "doi", label: "DOI" },
  pmid: { method: "pmid", label: "PMID" },
  pmcid: { method: "pmcid", label: "PMCID" },
  arxiv: { method: "arxiv", label: "arXiv ID" },
  openalex: { method: "openalex_id", label: "OpenAlex ID" },
};

function idType(type: string): { method: IdMethod; label: string } | null {
  return ID_TYPES[type.toLowerCase().replace(/_id$/, "")] ?? null;
}

/** How the work was found. */
export function methodOf(check: ReferenceCheck): ReferenceMethod | null {
  if (!check.work) return null;
  if (check.matched_on !== "identifier") return "reference_text";
  const by = (check.identifiers ?? []).find(i => i.status !== "mismatch" && i.work_id === check.work!.id);
  return (by && idType(by.type)?.method) ?? "identifier";
}

const DIFFERENCES: Record<string, ReferenceProblem> = {
  title: { field: "title", label: "Title differs" },
  authors: { field: "authors", label: "Authors differ" },
  year: { field: "year", label: "Year differs" },
};

/** What the reference gets wrong, as short labels. */
export function problemsOf(check: ReferenceCheck): ReferenceProblem[] {
  const identifiers = (check.identifiers ?? []).flatMap((i): ReferenceProblem[] => {
    const label = idType(i.type)?.label ?? "Identifier";
    if (i.status === "mismatch") return [{ field: "identifier", label: `${label} belongs to another work` }];
    if (i.status === "not_found") return [{ field: "identifier", label: `${label} not in OpenAlex` }];
    return [];
  });
  return [...identifiers, ...(check.differences ?? []).flatMap(d => DIFFERENCES[d] ?? [])];
}

/** OpenAlex's own remark, and which work each wrong identifier belongs to. */
export function notesOf(check: ReferenceCheck): string[] {
  const owners = (check.identifiers ?? [])
    .filter(i => i.status === "mismatch" && i.work?.title)
    .map(i => `${i.value} leads to “${i.work!.title}”${i.work!.publication_year ? ` (${i.work!.publication_year})` : ""}.`);
  return [check.note?.trim(), ...owners].filter((n): n is string => Boolean(n));
}

/** The check's short record in the shape of a work, for when the full record cannot be read. */
export function asWork(checked: CheckedWork): Work {
  return {
    id: checked.id,
    doi: checked.doi ?? undefined,
    display_name: checked.title ?? "",
    publication_year: checked.publication_year ?? undefined,
    authorships: (checked.authors ?? []).map(name => ({ author: { id: "", display_name: name } })),
    primary_location: checked.source ? { source: { id: "", display_name: checked.source } } : undefined,
    is_retracted: checked.is_retracted,
    is_pulled: checked.is_pulled,
  } as unknown as Work;
}
