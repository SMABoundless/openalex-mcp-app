// The one-line label a folded view shows: what was asked for, the headline
// result, and anything the reader should not miss while the view is shut.
//
// Every function here is pure, so the labels can be tested without a browser.

import type {
  AnalyzeWorksOutput, AuthorOutput, AuthorWorksOutput, CitationsOutput, ExportWorksOutput, FindKeywordsOutput,
  FunderDetailOutput, GetReviewsOutput, GroupWorksOutput, InstitutionOutput, InstitutionWorksOutput,
  KeywordSearchOutput, PaginationInfo, PublisherDetailOutput, QueryOutput, ReadDocsOutput, ReferencesOutput,
  RelatedWorksOutput, ResolveReferencesOutput, SearchAuthorsOutput, SearchFundersOutput, SearchInstitutionsOutput,
  SearchPublishersOutput, SearchSourcesOutput, SearchTopicsOutput, SearchWorksOutput, SnowballOutput, SourceOutput,
  TopicDetailOutput, WorkOutput,
} from "../../../server/output-types";

export interface SummaryAlert {
  /** bad: something is wrong with a work, such as a retraction. warn: worth a look. */
  tone: "bad" | "warn";
  text: string;
}

export interface ViewSummary {
  /** What was asked for, e.g. Search: “open access” */
  title: string;
  /** Headline results, most important first */
  facts: string[];
  /** Shown as badges, so they stand out in a folded view */
  alerts: SummaryAlert[];
}

type Args = Record<string, unknown>;

const num = (n: number): string => Math.round(n).toLocaleString("en-US");
const count = (n: number, one: string, many: string = `${one}s`): string => `${num(n)} ${n === 1 ? one : many}`;
const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const quote = (value: string): string => `“${value}”`;
const shorten = (value: string, max = 70): string => (value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value);
const percent = (share: number): string => `${Math.round(share * 100)}%`;
const present = (items: (string | null | undefined | false)[]): string[] => items.filter((s): s is string => Boolean(s));

/** "1 author", "12 authors", "3 countries": a count of whatever a query returned. */
function countOf(n: number, entity: string): string {
  const many = entity.trim().toLowerCase().replace(/[-_]+/g, " ") || "works";
  const one = many.endsWith("ies") ? `${many.slice(0, -3)}y` : many.endsWith("s") ? many.slice(0, -1) : many;
  return count(n, one, many);
}

const NOTHING: SummaryAlert = { tone: "warn", text: "Nothing found" };

/** "showing 26–50", or nothing when the whole set is on the page. */
export function shownRange(p: PaginationInfo): string | null {
  if (p.count === 0 || p.count >= p.total) return null;
  if (p.cursorMode) return `showing ${num(p.count)}`;
  const start = (p.page - 1) * p.perPage + 1;
  return `showing ${num(start)}–${num(start + p.count - 1)}`;
}

/** The title of a search: its words if it had any, otherwise its filter. */
function searchTitle(args: Args): string {
  const query = text(args.query);
  const filter = text(args.filter);
  if (query) return `Search: ${quote(shorten(query))}`;
  if (filter) return `Search by filter: ${shorten(filter)}`;
  return "Search";
}

function listSummary(title: string, p: PaginationInfo, one: string, many?: string, extra: (string | null)[] = []): ViewSummary {
  if (p.total === 0) return { title, facts: [], alerts: [NOTHING] };
  return { title, facts: present([count(p.total, one, many), shownRange(p), ...extra]), alerts: [] };
}

/** A search that also had a filter says so, since the filter changes the count. */
const filterFact = (args: Args): string | null =>
  text(args.query) && text(args.filter) ? `filter: ${shorten(text(args.filter), 40)}` : null;

const search = (one: string, many?: string) =>
  (data: { pagination: PaginationInfo }, args: Args): ViewSummary =>
    listSummary(searchTitle(args), data.pagination, one, many, [filterFact(args)]);

const firstAuthor = (work: WorkOutput): string | null => {
  const name = work.authors[0]?.name;
  if (!name) return null;
  return work.authors_count > 1 ? `${name} et al.` : name;
};

// Each view's data has its own shape, so each entry names the type it expects.
const on = <T>(fn: (data: T, args: Args) => ViewSummary) => fn as (data: unknown, args: Args) => ViewSummary;

const SUMMARIES: Record<string, (data: unknown, args: Args) => ViewSummary> = {
  openalex_search_works: on<SearchWorksOutput>((d, a) =>
    listSummary(searchTitle(a), d.pagination, "work", undefined, [filterFact(a), d.reranked ? "re-ranked" : null])),
  openalex_search_authors: on<SearchAuthorsOutput>(search("author")),
  openalex_search_institutions: on<SearchInstitutionsOutput>(search("institution")),
  openalex_search_sources: on<SearchSourcesOutput>(search("source")),
  openalex_search_topics: on<SearchTopicsOutput>(search("topic")),
  openalex_search_funders: on<SearchFundersOutput>(search("funder")),
  openalex_search_publishers: on<SearchPublishersOutput>(search("publisher")),

  openalex_get_work: on<WorkOutput>((d) => ({
    title: d.title,
    facts: present([
      firstAuthor(d),
      d.publication_year ? String(d.publication_year) : null,
      d.source?.name,
      `cited by ${num(d.cited_by_count)}`,
    ]),
    alerts: [],
  })),
  openalex_get_citations: on<CitationsOutput>((d) =>
    listSummary(`Citing: ${d.cited_work.title}`, d.pagination, "citing work")),
  openalex_get_references: on<ReferencesOutput>((d) =>
    listSummary(`References of: ${d.source_work.title}`, d.pagination, "reference")),
  openalex_get_related_works: on<RelatedWorksOutput>((d) =>
    listSummary(`Related to: ${d.source_work.title}`, d.pagination, "related work")),

  openalex_get_author: on<AuthorOutput>((d) => ({
    title: d.display_name,
    facts: present([
      d.last_known_institutions[0]?.name,
      count(d.works_count, "work"),
      `cited by ${num(d.cited_by_count)}`,
      d.h_index != null ? `h-index ${d.h_index}` : null,
    ]),
    alerts: [],
  })),
  openalex_get_author_works: on<AuthorWorksOutput>((d) =>
    listSummary(`Works by ${d.author.name}`, d.pagination, "work")),

  openalex_get_institution: on<InstitutionOutput>((d) => ({
    title: d.display_name,
    facts: present([d.geo?.country, count(d.works_count, "work"), `cited by ${num(d.cited_by_count)}`]),
    alerts: [],
  })),
  openalex_get_institution_works: on<InstitutionWorksOutput>((d) =>
    listSummary(`Works from ${d.institution.name}`, d.pagination, "work")),

  openalex_get_source: on<SourceOutput>((d) => ({
    title: d.display_name,
    facts: present([d.publisher, count(d.works_count, "work"), d.is_oa ? "open access" : null]),
    alerts: [],
  })),
  openalex_get_topic: on<TopicDetailOutput>((d) => ({
    title: d.display_name,
    facts: present([d.field, count(d.works_count, "work")]),
    alerts: [],
  })),
  openalex_get_funder: on<FunderDetailOutput>((d) => ({
    title: d.display_name,
    facts: present([
      d.country_code,
      count(d.works_count, "work"),
      d.awards_count != null ? count(d.awards_count, "award") : null,
    ]),
    alerts: [],
  })),
  openalex_get_publisher: on<PublisherDetailOutput>((d) => ({
    title: d.display_name,
    facts: present([
      count(d.works_count, "work"),
      d.sources_count != null ? count(d.sources_count, "source") : null,
    ]),
    alerts: [],
  })),

  openalex_group_works: on<GroupWorksOutput>((d) => {
    const title = `Works counted by ${d.label.toLowerCase()}`;
    if (d.total_works === 0) return { title, facts: [], alerts: [NOTHING] };
    const top = d.groups[0];
    return {
      title,
      facts: present([
        d.query ? quote(shorten(d.query, 40)) : null,
        count(d.total_works, "work"),
        top ? `most: ${shorten(top.name, 30)} (${num(top.count)})` : null,
      ]),
      alerts: [],
    };
  }),

  openalex_analyze_works: on<AnalyzeWorksOutput>((d) => {
    const scope = d.query ? quote(shorten(d.query)) : d.filter ? shorten(d.filter) : "";
    const title = scope ? `Summary: ${scope}` : "Summary of a set of works";
    if (d.total_works === 0) return { title, facts: [], alerts: [NOTHING] };
    return {
      title,
      facts: present([
        count(d.total_works, "work"),
        d.citations ? count(d.citations.total, "citation") : null,
        d.open_access_share != null ? `${percent(d.open_access_share)} open access` : null,
      ]),
      alerts: d.unavailable.length > 0 ? [{ tone: "warn", text: "Some parts missing" }] : [],
    };
  }),

  openalex_resolve_references: on<ResolveReferencesOutput>((d) => {
    const s = d.summary;
    const alerts: SummaryAlert[] = [];
    if (s.retracted > 0) alerts.push({ tone: "bad", text: `${num(s.retracted)} retracted` });
    if (s.withdrawn > 0) alerts.push({ tone: "bad", text: `${num(s.withdrawn)} withdrawn or removed` });
    if (s.with_problems > 0) alerts.push({ tone: "warn", text: `${num(s.with_problems)} with errors` });
    if (s.not_found > 0) alerts.push({ tone: "warn", text: `${num(s.not_found)} not found` });
    if (s.errors > 0) alerts.push({ tone: "warn", text: `${num(s.errors)} not checked` });
    return {
      title: "Reference check",
      facts: present([
        count(s.total, "reference"),
        `${num(s.matched + s.likely)} found`,
        s.possible > 0 ? `${num(s.possible)} to check` : null,
      ]),
      alerts,
    };
  }),

  openalex_get_reviews: on<GetReviewsOutput>((d) => ({
    title: `Reviews of: ${d.reviewed_work.title}`,
    facts: d.reviewed_work.total_reviews > 0 ? [count(d.reviewed_work.total_reviews, "open review")] : [],
    alerts: d.reviewed_work.total_reviews === 0 ? [{ tone: "warn", text: "No open reviews" }] : [],
  })),

  openalex_query: on<QueryOutput>((d) => {
    const title = `Query: ${d.oql}`;
    if (d.kind === "table") {
      const rows = d.table?.rows.length ?? 0;
      return { title, facts: [countOf(d.total, d.entity), count(rows, "row")], alerts: rows === 0 ? [NOTHING] : [] };
    }
    if (d.total === 0) return { title, facts: [], alerts: [NOTHING] };
    const alerts: SummaryAlert[] = d.note ? [{ tone: "warn", text: "Includes past affiliations" }] : [];
    // Each group of records sharing an ORCID is one person counted more than once
    const repeats = d.entities.filter((e) => e.same_orcid_as?.length).length;
    const people = new Set(d.entities.filter((e) => e.same_orcid_as?.length).map((e) => e.orcid)).size;
    if (repeats > people) alerts.push({ tone: "warn", text: `${count(repeats - people, "duplicate profile")} on this page` });
    return { title, facts: present([countOf(d.total, d.entity), d.pagination ? shownRange(d.pagination) : null]), alerts };
  }),

  openalex_find_keywords: on<FindKeywordsOutput>((d) => ({
    title: d.phrases.length > 0 ? `Keywords for: ${shorten(d.phrases.join(", "))}` : "Keywords from a description",
    facts: d.keywords.length > 0 ? [count(d.keywords.length, "keyword")] : [],
    alerts: d.keywords.length === 0 ? [NOTHING] : [],
  })),

  openalex_keyword_search: on<KeywordSearchOutput>((d) => {
    const title = `Keyword search: ${shorten(d.parts.map((p) => p.label).join(" + "))}`;
    const alerts: SummaryAlert[] = [];
    if (d.total === 0) alerts.push(NOTHING);
    const missed = d.seeds ? d.seeds.total - d.seeds.found : 0;
    if (missed > 0) alerts.push({ tone: "warn", text: `${count(missed, "seed")} missed` });
    return {
      title,
      facts: present([
        d.total > 0 ? count(d.total, "work") : null,
        d.seeds && d.seeds.total > 0 && missed === 0 ? `all ${num(d.seeds.total)} seeds retrieved` : null,
      ]),
      alerts,
    };
  }),

  openalex_snowball_works: on<SnowballOutput>((d) => {
    const n = d.seeds.length;
    const read = d.seeds.filter((s) => s.state === "read").length;
    const failed = d.seeds.filter((s) => s.state === "failed").length;
    const pulled = d.seeds.filter((s) => s.is_retracted || s.is_withdrawn).length + d.candidates.filter((c) => c.is_retracted || c.is_withdrawn).length;
    const top = d.by_seeds[0];
    const alerts: SummaryAlert[] = [];
    if (n === 0) alerts.push({ tone: "warn", text: "No seeds found" });
    if (pulled > 0) alerts.push({ tone: "bad", text: `${num(pulled)} retracted or withdrawn` });
    if (d.waiting > 0) alerts.push({ tone: "warn", text: `${num(read)} of ${num(n)} seeds read` });
    if (failed > 0) alerts.push({ tone: "bad", text: `${num(failed)} not read` });
    if (n > 0 && d.waiting === 0 && failed === 0 && d.candidates_total === 0) alerts.push(NOTHING);
    if (n > 0 && d.not_found.length > 0) alerts.push({ tone: "warn", text: `${num(d.not_found.length)} not found` });
    return {
      title: `Snowballing from ${count(n, "seed")}`,
      facts: present([
        d.candidates_total > 0 ? count(d.candidates_total, "candidate") : null,
        // The best-connected works are the point of the exercise
        top && top.seeds > 1 ? `${num(top.works)} linked to ${top.seeds === n ? `all ${top.seeds}` : top.seeds} seeds` : null,
      ]),
      alerts,
    };
  }),

  openalex_export_works: on<ExportWorksOutput>((d) => {
    const format = d.format === "bibtex" ? "BibTeX" : d.format.toUpperCase();
    const alerts: SummaryAlert[] = [];
    if (d.records === 0) alerts.push({ tone: "warn", text: "Nothing to export" });
    if (d.truncated) alerts.push({ tone: "warn", text: "Cut short" });
    if (d.not_found.length > 0) alerts.push({ tone: "warn", text: `${num(d.not_found.length)} not found` });
    return { title: `Export: ${count(d.records, "record")} as ${format}`, facts: [d.filename], alerts };
  }),

  openalex_read_docs: on<ReadDocsOutput>((d) => ({
    title: d.title,
    facts: present([d.section ? `section: ${shorten(d.section, 40)}` : null, d.mode === "overview" ? "overview" : null]),
    alerts: [],
  })),
};

/**
 * The label for a tool's view. A tool with no entry, or data that does not
 * fit, gets a plain label: a label that fails must never stop the view.
 */
export function summarize(toolName: string, data: unknown, args: Args = {}): ViewSummary {
  const plain: ViewSummary = { title: "Results", facts: [], alerts: [] };
  const fn = SUMMARIES[toolName];
  if (!fn || data == null) return plain;
  try {
    const summary = fn(data, args);
    return summary.title ? summary : { ...summary, title: plain.title };
  } catch {
    return plain;
  }
}

/** The tools that have a label of their own; used by the tests. */
export const SUMMARIZED_TOOLS = Object.keys(SUMMARIES);
