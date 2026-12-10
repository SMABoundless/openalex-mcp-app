// Reading and presenting the result of a query written in OQL.
// Pure (no network), so it can be tested directly.
import type { QueryColumn, QueryEntity, QueryRow, QueryTable } from "../output-types.js";
import { num } from "./format-utils.js";
import { shortId } from "./openalex-client.js";

/** The parts of a query response this module reads. */
export interface QueryResponse {
  meta?: {
    count?: number;
    more_groups?: boolean;
    measures?: { key?: string; oql?: string }[];
    splits?: { oql?: string }[];
    cost_usd?: number;
    x_query?: { oql?: string | null } | null;
    [key: string]: unknown;
  };
  results?: Record<string, unknown>[];
  group_by?: Record<string, unknown>[];
  summary?: { all?: Record<string, unknown> } | null;
}

/** The validation messages in a refused query's response body, each with its suggested fix. */
export function validationMessages(body: string): string[] {
  try {
    const errors = (JSON.parse(body) as { validation?: { errors?: { message?: unknown }[] } }).validation?.errors ?? [];
    return errors.map(e => (typeof e.message === "string" ? e.message.replace(/\s+/g, " ").trim() : "")).filter(Boolean);
  } catch {
    return [];
  }
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function toRow(raw: Record<string, unknown>, measures: QueryColumn[]): QueryRow {
  const key = String(raw.key ?? "");
  const row: QueryRow = {
    key,
    name: String(raw.key_display_name ?? raw.key ?? ""),
    values: Object.fromEntries(measures.map(m => [m.key, numberOrNull(raw[m.key])]))
  };
  if (Array.isArray(raw.groups)) {
    row.groups = (raw.groups as Record<string, unknown>[]).map(g => toRow(g, measures));
  }
  return row;
}

/** True when the response holds numbers (a table) and not a list of records. */
export function isTableResponse(response: QueryResponse): boolean {
  return (response.meta?.measures?.length ?? 0) > 0;
}

export function parseTable(response: QueryResponse): QueryTable {
  const measures: QueryColumn[] = (response.meta?.measures ?? [])
    .filter(m => typeof m.key === "string" && m.key !== "")
    .map(m => ({ key: m.key!, label: m.oql || m.key! }));
  const all = response.summary?.all;
  return {
    splits: (response.meta?.splits ?? []).map(s => s.oql ?? "").filter(Boolean),
    measures,
    rows: (response.group_by ?? []).map(g => toRow(g, measures)),
    summary: all ? Object.fromEntries(measures.map(m => [m.key, numberOrNull(all[m.key])])) : null,
    more_rows: Boolean(response.meta?.more_groups)
  };
}

/**
 * Keeps at most `limit` rows at each level. OpenAlex does not apply the
 * requested page size to a table split two ways, which can return hundreds of rows.
 */
export function limitRows(table: QueryTable, limit: number): QueryTable {
  let cut = table.rows.length > limit;
  const rows = table.rows.slice(0, limit).map(row => {
    if (!row.groups || row.groups.length <= limit) return row;
    cut = true;
    return { ...row, groups: row.groups.slice(0, limit) };
  });
  return { ...table, rows, more_rows: table.more_rows || cut };
}

export function parseEntities(results: Record<string, unknown>[]): QueryEntity[] {
  const entities = results.map(r => {
    const entity: QueryEntity = {
      id: String(r.id ?? ""),
      name: String(r.display_name ?? r.id ?? ""),
      works_count: numberOrNull(r.works_count),
      cited_by_count: numberOrNull(r.cited_by_count)
    };
    // Authors carry an h-index and where they work now
    const stats = r.summary_stats as { h_index?: unknown } | null | undefined;
    if (stats && typeof stats === "object") entity.h_index = numberOrNull(stats.h_index);
    if (Array.isArray(r.last_known_institutions)) {
      // OpenAlex can list one institution twice under different IDs; a name is shown once
      const names = (r.last_known_institutions as { display_name?: unknown }[])
        .map(i => (typeof i?.display_name === "string" ? i.display_name.trim() : ""))
        .filter(Boolean);
      entity.current_institutions = [...new Set(names)];
    }
    const orcid = bareOrcid(r.orcid);
    if (orcid) entity.orcid = orcid;
    return entity;
  });
  return markSharedOrcids(entities);
}

/** "https://orcid.org/0000-0002-1825-0097" or the bare iD, as the bare iD; null when it is not one. */
export function bareOrcid(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = /(\d{4}-\d{4}-\d{4}-\d{3}[\dX])\s*$/i.exec(value.trim());
  return match ? match[1].toUpperCase() : null;
}

/**
 * One person can be split across several OpenAlex author profiles, each
 * counted as a separate author. Profiles that share an ORCID are the same
 * person, so each is given the names of the others on the page.
 */
export function markSharedOrcids(entities: QueryEntity[]): QueryEntity[] {
  const byOrcid = new Map<string, QueryEntity[]>();
  for (const e of entities) {
    if (!e.orcid) continue;
    byOrcid.set(e.orcid, [...(byOrcid.get(e.orcid) ?? []), e]);
  }
  for (const group of byOrcid.values()) {
    if (group.length < 2) continue;
    for (const e of group) e.same_orcid_as = group.filter(other => other !== e).map(other => other.name);
  }
  return entities;
}

/**
 * "authors at (I...)" reads as people who work there, but OpenAlex matches
 * anyone who has ever listed the institution on a paper. This returns a
 * caution when a query for authors was read that way, from the plain API
 * address OpenAlex translates the query into.
 */
export function affiliationNote(entity: string, oxurl: string | null | undefined): string | null {
  if (entity !== "authors" || !oxurl) return null;
  let address = oxurl;
  try { address = decodeURIComponent(oxurl); } catch { /* keep it as given */ }
  if (!/[=,]affiliations\.institution\./.test(address)) return null;
  return 'This list includes everyone who has ever listed the institution on a paper, such as former staff, visitors and co-authors on large collaborations. For people who work there now, use "where last known institution is (I...)" in place of "at (I...)".';
}

/** A number as the table shows it: whole numbers with separators, others to two places, percents marked. */
export function formatMeasure(column: QueryColumn, value: number | null): string {
  if (value == null) return "n/a";
  const percent = column.key.startsWith("percent_");
  const text = Number.isInteger(value) ? num(value) : value.toLocaleString("en-US", { maximumFractionDigits: 2 });
  return percent ? `${text}%` : text;
}

function rowLine(row: QueryRow, measures: QueryColumn[], indent: string): string {
  // Show the ID when the row is an OpenAlex entity, so it can be used in a further query
  const id = row.key.startsWith("https://openalex.org/") ? ` [${shortId(row.key)}]` : "";
  const values = measures.map(m => `${m.label} ${formatMeasure(m, row.values[m.key])}`).join(" · ");
  return `${indent}- ${row.name}${id}: ${values}`;
}

/** Inner rows shown per outer row when a table has two splits */
const INNER_ROWS_IN_TEXT = 10;

export function tableMarkdown(table: QueryTable): string {
  const lines: string[] = [];
  if (table.summary) {
    lines.push(`**All works:** ${table.measures.map(m => `${m.label} ${formatMeasure(m, table.summary![m.key])}`).join(" · ")}`);
  }
  if (table.rows.length > 0) {
    lines.push("", `By ${table.splits.join(", then ") || "group"}:`);
    for (const row of table.rows) {
      lines.push(rowLine(row, table.measures, ""));
      const inner = row.groups ?? [];
      for (const sub of inner.slice(0, INNER_ROWS_IN_TEXT)) lines.push(rowLine(sub, table.measures, "  "));
      if (inner.length > INNER_ROWS_IN_TEXT) lines.push(`  - and ${inner.length - INNER_ROWS_IN_TEXT} more`);
    }
  }
  if (table.more_rows) lines.push("", "There are more rows than shown; raise limit to see more.");
  return lines.join("\n").trim();
}

/** Up to three institutions by name, then how many more: a long list buries the first. */
export function institutionList(names: string[], max = 3): string {
  if (names.length <= max) return names.join("; ");
  return `${names.slice(0, max).join("; ")} and ${names.length - max} more`;
}

export function entityLine(e: QueryEntity, index: number): string {
  const facts = [
    e.works_count != null ? `${num(e.works_count)} works` : null,
    e.cited_by_count != null ? `${num(e.cited_by_count)} citations` : null,
    e.h_index != null ? `h-index ${num(e.h_index)}` : null,
    e.current_institutions?.length ? `now at ${institutionList(e.current_institutions)}` : null,
    e.orcid ? `ORCID ${e.orcid}` : null,
    shortId(e.id),
    e.same_orcid_as?.length ? `SAME PERSON as ${e.same_orcid_as.join(" and ")} (shared ORCID)` : null
  ].filter(Boolean);
  return `${index}. **${e.name}**\n   ${facts.join(" · ")}`;
}
