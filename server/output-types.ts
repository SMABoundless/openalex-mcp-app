// Shapes of the structured data each tool returns.
// These are imported by both the server and the UI, so a field renamed here
// fails the UI type-check instead of silently rendering nothing.
// Keep this file free of runtime imports.

export interface PaginationInfo {
  total: number;
  count: number;
  page: number;
  perPage: number;
  hasMore: boolean;
  nextPage?: number;
  // Set when the request used cursor paging: there are no page numbers, and
  // the next batch is fetched by passing nextCursor back as `cursor`.
  cursorMode?: boolean;
  nextCursor?: string;
}

export interface YearCount {
  year: number;
  cited_by_count: number;
  works_count?: number;
}

// ---------- Works ----------

// Where a reader can get the full text through a library: LibKey by default,
// or the link resolver or proxy the app was set up with. `via` names the
// destination, e.g. "LibKey" or "Example University Library".
export interface FullTextLink {
  url: string;
  via: string;
}

export interface WorkAuthorOutput {
  name: string;
  id: string;
  orcid: string | null;
  position: string;
  // Omitted in result lists to keep them small
  institutions?: { name: string; id: string; country: string | null }[];
}

export interface WorkOutput {
  id: string;
  doi: string | null;
  title: string;
  publication_year: number | null;
  publication_date: string | null;
  type: string | null;
  // In result lists only the first few authors are included; see authors_count
  authors: WorkAuthorOutput[];
  authors_count: number;
  source: { name: string; id: string; type: string | null; is_oa: boolean } | null;
  cited_by_count: number;
  open_access: { is_oa: boolean; status: string; url: string | null };
  abstract: string | null;
  // True when abstract was shortened for a result list
  abstract_truncated: boolean;
  topics: { name: string; id: string; score: number | null }[];
  referenced_works_count: number;
  // null when the work cannot be linked (no DOI, for example) or links are turned off
  full_text: FullTextLink | null;
}

// `oql` on a result is the query that produced it, written in OpenAlex's query
// language, for rerunning or exporting on openalex.org. null when OpenAlex did
// not report one (semantic search, for example).

export interface SearchWorksOutput {
  pagination: PaginationInfo;
  works: WorkOutput[];
  oql: string | null;
  // True when OpenAlex re-ranked these results by how well each answers the query
  reranked: boolean;
}

export interface CitationsOutput {
  cited_work: { id: string; title: string; total_citations: number; counts_by_year: YearCount[] };
  pagination: PaginationInfo;
  citing_works: WorkOutput[];
  oql: string | null;
}

export interface ReferencesOutput {
  source_work: { id: string; title: string; total_references: number };
  pagination: PaginationInfo;
  references: WorkOutput[];
}

export interface RelatedWorksOutput {
  source_work: { id: string; title: string; total_related: number };
  pagination: PaginationInfo;
  related_works: WorkOutput[];
}

// ---------- Authors ----------

export interface TopicCount {
  name: string;
  id: string;
  count: number;
  field: string | null;
  domain: string | null;
}

// In search results the long fields (name variants, affiliation history,
// yearly counts) are left empty or shortened; the get_* tools return them in full.
export interface AuthorOutput {
  id: string;
  orcid: string | null;
  display_name: string;
  display_name_alternatives: string[];
  works_count: number;
  cited_by_count: number;
  h_index: number | null;
  i10_index: number | null;
  two_year_mean_citedness: number | null;
  last_known_institutions: { id: string; name: string; country: string | null; type: string | null }[];
  affiliations: { institution: { id: string; name: string; country: string | null }; years: number[] }[];
  top_topics: TopicCount[];
  counts_by_year: YearCount[];
}

export interface SearchAuthorsOutput {
  pagination: PaginationInfo;
  authors: AuthorOutput[];
}

export interface AuthorWorksOutput {
  author: { id: string; name: string; total_works: number };
  pagination: PaginationInfo;
  works: WorkOutput[];
  oql: string | null;
}

// ---------- Institutions ----------

export interface InstitutionOutput {
  id: string;
  ror: string | null;
  display_name: string;
  display_name_alternatives: string[];
  display_name_acronyms: string[];
  type: string | null;
  country_code: string | null;
  geo: { city: string | null; region: string | null; country: string | null } | null;
  works_count: number;
  cited_by_count: number;
  h_index: number | null;
  i10_index: number | null;
  two_year_mean_citedness: number | null;
  homepage_url: string | null;
  top_topics: TopicCount[];
  associated_institutions: { id: string; name: string; relationship: string; country: string | null }[];
  counts_by_year: YearCount[];
}

export interface SearchInstitutionsOutput {
  pagination: PaginationInfo;
  institutions: InstitutionOutput[];
}

export interface InstitutionWorksOutput {
  institution: { id: string; name: string; total_works: number };
  pagination: PaginationInfo;
  works: WorkOutput[];
  oql: string | null;
}

// ---------- Sources (journals, repositories, conferences) ----------

// In search results top_topics and counts_by_year are left empty;
// openalex_get_source returns them.
export interface SourceOutput {
  id: string;
  display_name: string;
  type: string | null;
  issn_l: string | null;
  issn: string[];
  publisher: string | null;
  country_code: string | null;
  is_oa: boolean;
  is_in_doaj: boolean;
  apc_usd: number | null;
  works_count: number;
  cited_by_count: number;
  h_index: number | null;
  two_year_mean_citedness: number | null;
  homepage_url: string | null;
  top_topics: TopicCount[];
  counts_by_year: YearCount[];
}

export interface SearchSourcesOutput {
  pagination: PaginationInfo;
  sources: SourceOutput[];
}

// ---------- Topics ----------

export interface TopicOutput {
  id: string;
  display_name: string;
  description: string | null;
  keywords: string[];
  subfield: string | null;
  field: string | null;
  domain: string | null;
  works_count: number;
  cited_by_count: number;
}

export interface SearchTopicsOutput {
  pagination: PaginationInfo;
  topics: TopicOutput[];
}

export interface NamedEntity {
  id: string;
  name: string;
}

// openalex_get_topic: every keyword, plus neighbouring topics and yearly output
export interface TopicDetailOutput extends TopicOutput {
  // Other topics in the same subfield
  siblings: NamedEntity[];
  wikipedia_url: string | null;
  // Works per year, oldest first. Empty when the count could not be fetched.
  works_by_year: { year: number; works_count: number }[];
}

// ---------- Funders ----------

export interface FunderOutput {
  id: string;
  display_name: string;
  alternate_titles: string[];
  country_code: string | null;
  description: string | null;
  homepage_url: string | null;
  ror: string | null;
  awards_count: number | null;
  works_count: number;
  cited_by_count: number;
  h_index: number | null;
}

export interface SearchFundersOutput {
  pagination: PaginationInfo;
  funders: FunderOutput[];
}

// The same organisation listed elsewhere in OpenAlex, e.g. a funder that is also an institution
export interface RoleOutput {
  role: string;
  id: string;
  works_count: number;
}

// openalex_get_funder: every alternate name, plus yearly output and other roles
export interface FunderDetailOutput extends FunderOutput {
  i10_index: number | null;
  two_year_mean_citedness: number | null;
  counts_by_year: YearCount[];
  other_roles: RoleOutput[];
}

// ---------- Publishers ----------

// In search results counts_by_year and other_roles are left empty;
// openalex_get_publisher returns them.
export interface PublisherOutput {
  id: string;
  display_name: string;
  alternate_titles: string[];
  country_codes: string[];
  // The publisher this one belongs to, when it is an imprint or subsidiary
  parent: NamedEntity | null;
  hierarchy_level: number;
  homepage_url: string | null;
  ror: string | null;
  works_count: number;
  cited_by_count: number;
  h_index: number | null;
  two_year_mean_citedness: number | null;
  counts_by_year: YearCount[];
  other_roles: RoleOutput[];
}

export interface SearchPublishersOutput {
  pagination: PaginationInfo;
  publishers: PublisherOutput[];
}

export interface PublisherSourceOutput {
  id: string;
  name: string;
  type: string | null;
  is_oa: boolean;
  works_count: number;
  cited_by_count: number;
}

export interface PublisherDetailOutput extends PublisherOutput {
  // Journals and other sources published, including those of its imprints.
  // null and empty when the list could not be fetched.
  sources_count: number | null;
  top_sources: PublisherSourceOutput[];
}

// ---------- Grouping ----------

export interface GroupOutput {
  // The OpenAlex ID when grouping by an entity, otherwise the raw value
  key: string;
  name: string;
  count: number;
  // Share of all matching works, 0-1. Shares can sum to more than 1 when a
  // work can belong to several groups (for example, several institutions).
  share: number;
}

export interface GroupWorksOutput {
  // The OpenAlex field the works were counted by
  group_by: string;
  // A plain name for that field, e.g. "publisher"
  label: string;
  query: string | null;
  filter: string | null;
  // Number of works matching the query and filter
  total_works: number;
  groups: GroupOutput[];
  // True when there are more groups than were returned
  more_groups: boolean;
  // For yes/no fields only: works that have no value, so are in neither group
  works_without_value?: number;
  oql: string | null;
}

// ---------- Summary of a set of works ----------

export interface CitationStats {
  total: number;
  mean: number | null;
  median: number | null;
  // Field-weighted citation impact: 1.0 is the world average for works of the
  // same year, type and subfield
  mean_fwci: number | null;
}

export interface AnalyzeWorksOutput {
  query: string | null;
  filter: string | null;
  total_works: number;
  // Share of the works that are open access in any form, 0-1
  open_access_share: number | null;
  by_oa_status: GroupOutput[];
  // Works per year, oldest first, for the most recent years
  by_year: { year: number; works_count: number }[];
  by_type: GroupOutput[];
  top_fields: GroupOutput[];
  top_topics: GroupOutput[];
  top_authors: GroupOutput[];
  top_institutions: GroupOutput[];
  top_countries: GroupOutput[];
  top_sources: GroupOutput[];
  top_funders: GroupOutput[];
  // Among works whose authors' countries are known: the share with authors in
  // two or more countries. null when no work has a known country.
  international_share: number | null;
  works_with_known_countries: number;
  // Among works that have a citation percentile: the share in the top 10% of
  // their year and subfield. null when none has one.
  top_10_percent_share: number | null;
  most_cited: WorkOutput[];
  // Citations to the whole set. null when they could not be fetched.
  citations: CitationStats | null;
  // The set of works summarised, as a query
  oql: string | null;
  // Parts that could not be fetched, by name. Empty when everything arrived.
  unavailable: string[];
}

// ---------- Checking references ----------

// matched: OpenAlex's reference check found the work, or its identifier did.
// It does not mean every detail is right: see problems. likely / possible:
// strong / partial agreement. not_found: nothing close enough.
export type ReferenceStatus = "matched" | "likely" | "possible" | "not_found" | "error";

export type ReferenceMethod =
  | "doi" | "pmid" | "pmcid" | "arxiv" | "openalex_id"
  // By an identifier of a kind this app does not know
  | "identifier"
  // By OpenAlex's reference check, from the words of the reference
  | "reference_text"
  | "title_search" | "semantic_search";

/** Something a reference gets wrong about the work it cites */
export interface ReferenceProblem {
  field: "identifier" | "title" | "authors" | "year";
  // For people, e.g. "DOI belongs to another work"
  label: string;
}

export interface ResolvedReference {
  // Position in the list that was submitted, starting at 1
  index: number;
  input: string;
  status: ReferenceStatus;
  // How the work was found; null when it was not
  method: ReferenceMethod | null;
  work: WorkOutput | null;
  // True when only the work's basic details could be read, so its citation
  // count, type and access are unknown, not zero or closed
  work_is_basic: boolean;
  // What the reference gets wrong. Only OpenAlex's reference check names these;
  // an empty list means no error was seen, not that every detail is right
  problems: ReferenceProblem[];
  is_retracted: boolean;
  // Withdrawn or removed by its publisher, host or authors, without being retracted
  is_withdrawn: boolean;
  // Share of the work's title words that appear in the reference, 0-1; null
  // when OpenAlex's reference check did the matching
  title_similarity: number | null;
  notes: string[];
}

export interface ResolveReferencesOutput {
  results: ResolvedReference[];
  // Why this app's simpler check was used for some or all of the list, and what it can miss
  notice: string | null;
  summary: {
    total: number;
    matched: number;
    // Of those matched, how many get something wrong
    with_problems: number;
    likely: number;
    possible: number;
    not_found: number;
    errors: number;
    retracted: number;
    withdrawn: number;
  };
}

// ---------- Open peer reviews ----------

export interface ReviewOutput {
  // The review's own record: reviews are works in OpenAlex
  work: WorkOutput;
  // Where to read the review: its DOI link, or its landing page
  link: string | null;
  // The review's text, when it was asked for and could be fetched
  text: string | null;
  text_source: "elife" | "review_commons" | "openalex_stored" | null;
  text_truncated: boolean;
  // Why there is no text, or another remark about this review
  note: string | null;
  // True when OpenAlex holds a stored full text for this review (not always the review itself)
  has_stored_text: boolean;
}

export interface GetReviewsOutput {
  reviewed_work: { id: string; title: string; total_reviews: number };
  reviews: ReviewOutput[];
  // True when there are more reviews than were returned
  more_reviews: boolean;
  include_text: boolean;
  // Paid downloads of stored text made by this call
  paid_downloads: number;
}

// ---------- Queries written in OQL ----------

export interface QueryColumn {
  // Field name of this number in each row's `values`
  key: string;
  // How the query named it, e.g. "mean citations"
  label: string;
}

export interface QueryRow {
  // The OpenAlex ID when the row is an entity, otherwise the raw value
  key: string;
  name: string;
  values: Record<string, number | null>;
  // Present when the query split by two things: this row's breakdown by the second
  groups?: QueryRow[];
}

// A row of a list of anything other than works (authors, institutions, journals, ...)
export interface QueryEntity {
  id: string;
  name: string;
  works_count: number | null;
  cited_by_count: number | null;
  // Authors only: their h-index, and where they work now (their last known institutions)
  h_index?: number | null;
  current_institutions?: string[];
  // Authors only: the bare ORCID iD, e.g. "0000-0002-1825-0097"
  orcid?: string | null;
  // Names of other records on this page with the same ORCID: one person split across profiles
  same_orcid_as?: string[];
}

export interface QueryTable {
  // What the rows are split by, outermost first, e.g. ["country", "year"]. Empty for a single total.
  splits: string[];
  measures: QueryColumn[];
  rows: QueryRow[];
  // The same numbers for the whole set
  summary: Record<string, number | null> | null;
  // True when there are more rows than were returned
  more_rows: boolean;
}

export interface QueryOutput {
  // The query as OpenAlex understood it
  oql: string;
  // works: a list of works. entities: a list of something else. table: numbers.
  kind: "works" | "entities" | "table";
  // What the query asked for: works, authors, institutions, ...
  entity: string;
  // Works or entities matching (for a table: works counted)
  total: number;
  cost_usd: number | null;
  pagination: PaginationInfo | null;
  works: WorkOutput[];
  entities: QueryEntity[];
  table: QueryTable | null;
  // A caution about how OpenAlex read the query, when the wording is easy to misread
  note?: string | null;
}

// ---------- Keywords ----------

export interface KeywordOutput {
  // The keyword's short ID, e.g. "citation-analysis", as used in filters and in openalex_keyword_search
  id: string;
  name: string;
  description: string | null;
  // Other phrasings OpenAlex treats as this keyword
  alternatives: string[];
  // Works that carry this keyword
  works_count: number;
  // Its most cited works, as "Title (year)", to judge what the keyword covers
  top_titles: string[];
  // The phrases whose search found it
  found_by: string[];
  // How well it matches the description, 0-1; null when it was found by a phrase only
  score: number | null;
}

export interface FindKeywordsOutput {
  keywords: KeywordOutput[];
  phrases: string[];
  used_description: boolean;
  // True when more keywords were found than are returned
  truncated: boolean;
}

export interface KeywordSearchPart {
  label: string;
  text: string | null;
  keywords: { id: string; name: string }[];
  // Works matching this part's words, its keywords, and either. null where the part has no words or no keywords.
  text_count: number | null;
  keyword_count: number | null;
  either_count: number;
}

export interface KeywordSearchOutput {
  // Works matching every part
  total: number;
  // What the same search finds on words alone; null when a part has no words
  text_only: number | null;
  // Works the chosen keywords add beyond the words
  added_by_keywords: number | null;
  parts: KeywordSearchPart[];
  // The filters applied, in words; empty when none
  filters: string[];
  // A random sample of the matching works, for checking they are on topic
  sample: WorkOutput[];
  oql: string;
  // How the search did against papers already known to be relevant; null when none were given
  seeds: SeedCheck | null;
}

export interface SeedResult {
  id: string;
  title: string;
  year: number | null;
  found: boolean;
  // The parts of the search this paper does not match; empty when it was found
  missing_parts: string[];
  // True when it matches every part and a filter left it out
  excluded_by_filters: boolean;
  // OpenAlex's keywords for this paper, as candidates to add to a part it misses
  keywords: { id: string; name: string }[];
}

export interface SeedCheck {
  total: number;
  found: number;
  results: SeedResult[];
  // Seed identifiers that are not in OpenAlex, so could not be checked
  not_in_openalex: string[];
}

// ---------- Snowballing ----------

/** One citation between a candidate and a seed. `seed` is the seed's number, from 1. */
export interface SnowballLink {
  seed: number;
  // cited_by_seed: the seed cites the candidate (backward). cites_seed: the candidate cites the seed (forward).
  kind: "cited_by_seed" | "cites_seed";
}

/** A work found by snowballing, with how it is linked to the seeds. */
export interface SnowballCandidate {
  work: WorkOutput;
  // How many of the seeds it is linked to, in either direction
  seeds: number;
  cited_by_seeds: number;
  cites_seeds: number;
  links: SnowballLink[];
  is_retracted: boolean;
  // Withdrawn or removed without being retracted
  is_withdrawn: boolean;
}

export interface SnowballSeed {
  number: number;
  // Short OpenAlex ID, e.g. W2741809807
  id: string;
  title: string;
  year: number | null;
  doi: string | null;
  cited_by_count: number;
  // How many references OpenAlex records for it; 0 means OpenAlex holds no reference list
  references_listed: number;
  is_retracted: boolean;
  is_withdrawn: boolean;
  // waiting: not read yet, because the call ran out of time or budget
  state: "read" | "waiting" | "failed";
  // References read as candidates; null when backward was not asked for or the seed is not read
  references_read: number | null;
  // Works OpenAlex lists as citing it (and passing the filters); null as above
  citations_total: number | null;
  citations_read: number | null;
  // True when it has more citing works than were read
  citations_cut: boolean;
  // How many of the other seeds it cites or is cited by
  linked_seeds: number;
  problem: string | null;
}

/** One whole side of the snowballing, as a single OpenAlex query. */
export interface SnowballSet {
  // Works in the set before any cap, repeats counted once
  total: number;
  oql: string | null;
  // The same set as a filter for openalex_search_works or openalex_export_works
  filter: string;
}

export interface SnowballOutput {
  direction: "both" | "backward" | "forward";
  // Seed identifiers that are not in OpenAlex or were not recognised
  not_found: string[];
  citations_per_seed: number;
  citing_order: "most_cited" | "newest";
  filter: {
    year: string | null;
    types: string[];
    // A filter in OpenAlex's own syntax, as given
    filter: string | null;
    min_seeds: number;
  };
  seeds: SnowballSeed[];
  // Seeds not read yet
  waiting: number;
  // Why seeds are waiting; null when none are
  stopped_by: "time" | "budget" | "failure" | null;
  // Candidates linked to at least min_seeds seeds
  candidates_total: number;
  // How many candidates are linked to each number of seeds, most seeds first
  by_seeds: { seeds: number; works: number }[];
  // The most connected candidates, in full
  candidates: SnowballCandidate[];
  // Each side as one query; null when that side was not asked for or could not be worked out
  sets: { backward: SnowballSet | null; forward: SnowballSet | null };
  // What OpenAlex charged for this call, in dollars
  cost_usd: number;
  // When the snowballing was run, as an ISO date and time
  searched_at: string;
  // A paragraph for a review's methods section; null until every seed has been read
  methods_note: string | null;
}

// ---------- Export ----------

export interface ExportWorksOutput {
  format: "ris" | "bibtex" | "csv";
  filename: string;
  mime_type: string;
  // The file itself
  content: string;
  // Records in the file
  records: number;
  // Works matching the search; null when exporting a list of identifiers
  matched: number | null;
  // True when the search matched more works than the file holds
  truncated: boolean;
  duplicates_removed: number;
  // OpenAlex IDs dropped as duplicates
  removed_ids: string[];
  // Identifiers given that were not found, or not recognised
  not_found: string[];
  // The search as a query, when there was one
  oql: string | null;
  // When the export was made, as an ISO date and time
  exported_at: string;
  abstracts: boolean;
}

// ---------- Documentation ----------

export interface ReadDocsOutput {
  topic: string;
  title: string;
  // The page on help.openalex.org
  url: string;
  // The heading asked for; null when the page was asked for as a whole
  section: string | null;
  // What is returned: the whole page, the matching sections, or the page's opening
  mode: "page" | "sections" | "overview";
  // Markdown
  content: string;
  // True when the content was cut to fit
  truncated: boolean;
  // The page's headings, for choosing a section
  headings: { level: number; text: string }[];
  // When the page was fetched from the documentation site, as an ISO date and time
  fetched_at: string;
}
