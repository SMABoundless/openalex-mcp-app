import {
  API_BASE_URL,
  CONTENT_BASE_URL,
  API_KEY_URL,
  OPENALEX_API_KEY,
  DEFAULT_PER_PAGE,
  API_MAX_PER_PAGE,
  MAX_PAGED_RESULTS,
  REQUEST_TIMEOUT_MS
} from "../constants.js";
import type { PaginationInfo } from "../output-types.js";

// ============================================
// Usage budget (read from OpenAlex rate-limit headers)
// ============================================

export interface Budget {
  remainingUsd: number;
  limitUsd: number;
  resetSeconds: number | null;
}

let lastBudget: Budget | null = null;
// What OpenAlex has charged since the server started, by its own account
let spent = 0;

const MAX_RETRIES = 3;

function readBudget(headers: Headers): Budget | null {
  const remaining = Number.parseFloat(headers.get("x-ratelimit-remaining-usd") ?? "");
  const limit = Number.parseFloat(headers.get("x-ratelimit-limit-usd") ?? "");
  if (!Number.isFinite(remaining) || !Number.isFinite(limit)) return null;
  const reset = Number.parseInt(headers.get("x-ratelimit-reset") ?? "", 10);
  return { remainingUsd: remaining, limitUsd: limit, resetSeconds: Number.isFinite(reset) ? reset : null };
}

function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${Math.max(m, 1)}m`;
}

function describeBudget(b: Budget): string {
  const reset = b.resetSeconds != null ? `, resets in ${formatDuration(b.resetSeconds)}` : "";
  return `$${b.remainingUsd.toFixed(3)} of $${b.limitUsd.toFixed(2)} daily OpenAlex budget remaining${reset}`;
}

const KEY_HINT = OPENALEX_API_KEY
  ? ""
  : ` No OPENALEX_API_KEY is set, so requests share one small daily budget with everyone on this IP address. A free key has its own larger budget: get one at ${API_KEY_URL} and set the OPENALEX_API_KEY environment variable.`;

/** What is left of the day's budget, as the last reply from OpenAlex reported it; null before any reply. */
export function currentBudget(): Budget | null {
  return lastBudget;
}

/**
 * What OpenAlex has charged, in dollars, since the server started. A tool
 * that makes many requests reads it before and after to say what it spent.
 */
export function spentUsd(): number {
  return spent;
}

/** Forgets the budget last reported. For the tests. */
export function clearBudget(): void {
  lastBudget = null;
}

/**
 * A short warning to append to tool output when the daily budget is nearly
 * used up, or an empty string when there is nothing to report.
 */
export function budgetNotice(): string {
  if (!lastBudget || lastBudget.limitUsd <= 0) return "";
  if (lastBudget.remainingUsd / lastBudget.limitUsd > 0.2) return "";
  return `Note: ${describeBudget(lastBudget)}.${KEY_HINT}`;
}

// ============================================
// Errors
// ============================================

export class OpenAlexError extends Error {
  /**
   * @param body The start of the response body, kept so a caller can read a
   *   structured error such as the query language's validation messages.
   */
  constructor(message: string, readonly status: number, readonly body: string = "") {
    super(message);
    this.name = "OpenAlexError";
  }
}

// Reasons OpenAlex gives with a 429 that a short wait does not cure
const SPENT_REASONS = new Set(["insufficient_credits", "daily_budget"]);
const PACED_REASON = "first_dollar";

/** The reason OpenAlex gives in the body of a refusal, such as "insufficient_credits"; null when it gives none. */
function refusalReason(body: string): string | null {
  return body.match(/"reason"\s*:\s*"([a-z_]+)"/)?.[1] ?? null;
}

function buildError(status: number, body: string, budget: Budget | null): OpenAlexError {
  const error = describeError(status, body, budget);
  return new OpenAlexError(error.message, status, body.slice(0, 8000));
}

function describeError(status: number, body: string, budget: Budget | null): OpenAlexError {
  const detail = body.replace(/\s+/g, " ").trim().slice(0, 300);
  const budgetText = budget ? ` (${describeBudget(budget)})` : "";

  if (status === 429) {
    // 429 covers two cases: the daily budget is spent, or too many requests per second
    if (budget && budget.remainingUsd <= 0) {
      return new OpenAlexError(
        `OpenAlex daily budget used up${budgetText}.${KEY_HINT || " Wait for the reset or add credit to the key."}`,
        status
      );
    }
    const reason = refusalReason(body);
    if (reason && SPENT_REASONS.has(reason)) {
      return new OpenAlexError(`What is left of the OpenAlex daily budget does not cover this request${budgetText}.${KEY_HINT}`, status);
    }
    if (reason === PACED_REASON) {
      return new OpenAlexError("OpenAlex limits how fast a new account can spend its first dollar. Try again in a few minutes.", status);
    }
    return new OpenAlexError(
      `OpenAlex is rate-limiting requests right now${budgetText}. Try again in a few seconds.${KEY_HINT}`,
      status
    );
  }
  if (status === 401 || status === 403) {
    return new OpenAlexError(
      OPENALEX_API_KEY
        ? `OpenAlex rejected the configured OPENALEX_API_KEY. Check the key at ${API_KEY_URL}.`
        : `OpenAlex refused the request.${KEY_HINT}`,
      status
    );
  }
  if (status === 404) {
    return new OpenAlexError("Not found in OpenAlex. Check that the ID is valid.", status);
  }
  return new OpenAlexError(`OpenAlex API error (${status}): ${detail || "no details"}`, status);
}

// ============================================
// API Request Utilities
// ============================================

export interface RequestOptions {
  endpoint: string;
  params?: Record<string, string | number | boolean | undefined>;
  perPage?: number;
  page?: number;
  /** Cursor paging: "*" to start, then the next_cursor from the previous response. Replaces page. */
  cursor?: string;
  /** Comma-separated top-level fields to return. */
  select?: string;
}

/**
 * Make a request to the OpenAlex API
 */
export async function openalexRequest<T>(options: RequestOptions): Promise<T> {
  const url = new URL(`${API_BASE_URL}/${options.endpoint}`);

  if (OPENALEX_API_KEY) url.searchParams.set("api_key", OPENALEX_API_KEY);

  const perPage = Math.min(options.perPage ?? DEFAULT_PER_PAGE, API_MAX_PER_PAGE);
  url.searchParams.set("per_page", String(perPage));

  if (options.cursor) {
    url.searchParams.set("cursor", options.cursor);
  } else if (options.page) {
    url.searchParams.set("page", String(options.page));
  }
  if (options.select) {
    url.searchParams.set("select", options.select);
  }

  if (options.params) {
    for (const [key, value] of Object.entries(options.params)) {
      if (value !== undefined && value !== "") {
        url.searchParams.set(key, String(value));
      }
    }
  }

  return send(url, response => response.json() as Promise<T>);
}

const isTimeout = (error: unknown): boolean => error instanceof Error && error.name === "TimeoutError";

function timeoutError(timeoutMs: number): OpenAlexError {
  return new OpenAlexError(`OpenAlex did not answer within ${Math.round(timeoutMs / 1000)} seconds. Try again shortly.`, 0);
}

/** Why a successful reply gave nothing: a page in place of the JSON, or a connection that closed partway. */
function unreadableReply(error: unknown): OpenAlexError {
  return new OpenAlexError(
    error instanceof SyntaxError
      ? "OpenAlex sent a reply that could not be read. It may be down for maintenance; try again shortly."
      : "The connection to OpenAlex closed before the whole reply arrived. Try again shortly.",
    0
  );
}

/**
 * Sends a request to OpenAlex, with the time limit, retry, budget tracking and
 * error handling every call shares. `read` takes what is wanted from a
 * successful response; it runs here because the time limit covers the body
 * too, which can stall after the headers have arrived.
 */
async function send<T>(
  url: URL,
  read: (response: Response) => Promise<T>,
  init: { method?: "GET" | "POST"; body?: string; timeoutMs?: number; keyInHeader?: boolean } = {}
): Promise<T> {
  const timeoutMs = init.timeoutMs ?? REQUEST_TIMEOUT_MS;
  // Short bursts can trip the per-second limit; those are worth a brief retry.
  // A spent daily budget is not, so it fails immediately.
  for (let attempt = 0; ; attempt++) {
    let response: Response;
    try {
      response = await fetch(url, {
        method: init.method ?? "GET",
        body: init.body,
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          "Accept": "application/json",
          "User-Agent": "openalex-mcp-app/1.1.2",
          ...(init.body != null ? { "Content-Type": "application/json" } : {}),
          ...(init.keyInHeader && OPENALEX_API_KEY ? { "Authorization": `Bearer ${OPENALEX_API_KEY}` } : {})
        }
      });
    } catch (error) {
      if (isTimeout(error)) throw timeoutError(timeoutMs);
      // Deliberately not including the cause: it can contain the request URL,
      // which carries the API key.
      throw new OpenAlexError("Could not reach the OpenAlex API (network error).", 0);
    }

    const budget = readBudget(response.headers);
    if (budget) lastBudget = budget;
    const cost = Number.parseFloat(response.headers.get("x-ratelimit-cost-usd") ?? "");
    if (Number.isFinite(cost) && cost > 0) spent += cost;

    if (response.ok) {
      try {
        return await read(response);
      } catch (error) {
        throw isTimeout(error) ? timeoutError(timeoutMs) : unreadableReply(error);
      }
    }

    const errorText = await response.text().catch(() => "");
    const reason = refusalReason(errorText);
    const waitIsUseless = (budget != null && budget.remainingUsd <= 0)
      || (reason != null && (SPENT_REASONS.has(reason) || reason === PACED_REASON));
    if (response.status === 429 && !waitIsUseless && attempt < MAX_RETRIES) {
      const retryAfter = Number.parseFloat(response.headers.get("retry-after") ?? "");
      const waitMs = Number.isFinite(retryAfter) ? Math.min(retryAfter * 1000, 5000) : 600 * 2 ** attempt;
      await new Promise(resolve => setTimeout(resolve, waitMs + Math.random() * 250));
      continue;
    }

    throw buildError(response.status, errorText, budget);
  }
}

/**
 * POST a JSON body to the API. `path` is "" for the root, which runs a query
 * written in OQL, "query", which checks one without running it, or
 * "references/check". `keyInHeader` sends the key as a bearer token, which is
 * how the reference check asks for it.
 */
export async function openalexPost<T>(
  path: "" | "query" | "references/check",
  body: Record<string, unknown>,
  options: { timeoutMs?: number; keyInHeader?: boolean } = {}
): Promise<T> {
  const url = new URL(`${API_BASE_URL}/${path}`);
  if (OPENALEX_API_KEY && !options.keyInHeader) url.searchParams.set("api_key", OPENALEX_API_KEY);
  return send(url, response => response.json() as Promise<T>, { method: "POST", body: JSON.stringify(body), ...options });
}

/**
 * Download the full text OpenAlex stores for a work, as TEI XML.
 * Each download is charged ($0.01 at the time of writing) whatever it contains.
 */
export async function fetchStoredFullText(workId: string): Promise<string> {
  const url = new URL(`${CONTENT_BASE_URL}/works/${shortId(workId)}.grobid-xml`);
  if (OPENALEX_API_KEY) url.searchParams.set("api_key", OPENALEX_API_KEY);
  return send(url, response => response.text());
}

/** The query a response answered, written in OQL, when OpenAlex reports it. */
export function queryOql(meta: { x_query?: { oql?: string | null } | null } | null | undefined): string | null {
  const oql = meta?.x_query?.oql;
  return typeof oql === "string" && oql.trim() !== "" ? oql.replace(/\s+/g, " ").trim() : null;
}

/**
 * Fetch a single entity by ID
 */
export async function getEntity<T>(entityType: string, id: string, select?: string): Promise<T> {
  return openalexRequest<T>({
    endpoint: `${entityType}/${normalizeOpenAlexId(id)}`,
    select
  });
}

// ============================================
// ID Normalization
// ============================================

/**
 * Normalize various ID formats to something the OpenAlex API accepts.
 * Accepts: OpenAlex ID, DOI, PMID, PMCID, ORCID, ROR, ISSN
 */
/** The PubMed Central ID in a string that is one, e.g. "PMC5815332"; null when it is something else. */
export function pmcidOf(raw: string): string | null {
  const match = raw.trim().match(
    /^(?:pmcid:\s*)?(PMC\d{3,9})$|^https?:\/\/(?:www\.ncbi\.nlm\.nih\.gov\/pmc\/articles|pmc\.ncbi\.nlm\.nih\.gov\/articles)\/(PMC\d{3,9})\/?$/i
  );
  const found = match?.[1] ?? match?.[2];
  return found ? found.toUpperCase() : null;
}

export function normalizeOpenAlexId(rawId: string): string {
  const id = rawId.trim();

  // Already an OpenAlex ID
  if (id.startsWith("https://openalex.org/")) {
    return id;
  }

  // Short OpenAlex ID (W123456789, A123456789, etc.)
  if (/^[WAISPFT]\d+$/i.test(id)) {
    return `https://openalex.org/${id.toUpperCase()}`;
  }

  // DOI
  if (id.startsWith("10.") || id.startsWith("https://doi.org/")) {
    const doi = id.replace("https://doi.org/", "");
    return `https://doi.org/${doi}`;
  }

  // ISSN
  if (/^\d{4}-\d{3}[\dXx]$/.test(id)) {
    return `issn:${id.toUpperCase()}`;
  }

  // PMCID: PMC5815332, pmcid:PMC5815332, or a PubMed Central article address
  const pmcid = pmcidOf(id);
  if (pmcid) return `pmcid:${pmcid}`;

  // PMID
  if (/^\d+$/.test(id) && id.length >= 6 && id.length <= 9) {
    return `pmid:${id}`;
  }

  // ORCID
  if (id.includes("orcid.org") || /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(id)) {
    const orcid = id.replace("https://orcid.org/", "");
    return `https://orcid.org/${orcid}`;
  }

  // ROR
  if (id.startsWith("https://ror.org/") || /^0[a-z0-9]{8}$/.test(id)) {
    const ror = id.replace("https://ror.org/", "");
    return `https://ror.org/${ror}`;
  }

  // Return as-is and let the API handle it
  return id;
}

/** "https://openalex.org/W123" -> "W123" */
export function shortId(id: string): string {
  return id.replace("https://openalex.org/", "");
}

// ============================================
// Pagination
// ============================================

export function makePagination(total: number, page: number, perPage: number, count: number): PaginationInfo {
  const reachable = Math.min(total, MAX_PAGED_RESULTS);
  const hasMore = page * perPage < reachable;
  return {
    total,
    count,
    page,
    perPage,
    hasMore,
    ...(hasMore ? { nextPage: page + 1 } : {})
  };
}

export function extractPagination(
  meta: { count: number; page: number | null; per_page: number; next_cursor?: string | null },
  count: number,
  usedCursor: boolean = false
): PaginationInfo {
  if (usedCursor) {
    const nextCursor = count > 0 && meta.next_cursor ? meta.next_cursor : undefined;
    return {
      total: meta.count,
      count,
      page: 1,
      perPage: meta.per_page,
      hasMore: Boolean(nextCursor),
      cursorMode: true,
      ...(nextCursor ? { nextCursor } : {})
    };
  }
  return makePagination(meta.count, meta.page ?? 1, meta.per_page, count);
}
