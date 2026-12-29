// What every client reads on connecting. Kept short, as it costs context in
// every conversation; the detail is in each tool's description.

import {
  EXPORT_MAX_RECORDS, MAX_PAGED_RESULTS, MAX_REFERENCES, SEMANTIC_MAX_RESULTS, SNOWBALL_MAX_SEEDS,
} from "./constants.js";

const num = (n: number): string => n.toLocaleString("en-US");

export const INSTRUCTIONS = `OpenAlex is an open catalog of scholarly works in every field, with their citations, authors, institutions, journals, publishers, funders and topics. A work ID is an OpenAlex ID (W...), a DOI, a PMID or a PMCID. Requests spend a daily budget, so prefer one call that counts or summarises to paging through lists.
Find works: openalex_search_works matches words, or meaning with mode "semantic" (at most ${SEMANTIC_MAX_RESULTS} results). Pages reach the first ${num(MAX_PAGED_RESULTS)} results; a cursor goes further. For a thorough search: openalex_find_keywords, then openalex_keyword_search. openalex_snowball_works chases citations both ways from up to ${SNOWBALL_MAX_SEEDS} seed works.
One work: openalex_get_work, then openalex_get_citations, openalex_get_references, openalex_get_related_works and openalex_get_reviews (open peer reviews). openalex_resolve_references checks that up to ${MAX_REFERENCES} references exist, and flags wrong details and retracted works.
Other records, found by name and read by ID: openalex_search_authors, openalex_get_author, openalex_get_author_works; openalex_search_institutions, openalex_get_institution, openalex_get_institution_works; openalex_search_sources, openalex_get_source (journals and repositories); openalex_search_topics, openalex_get_topic; openalex_search_funders, openalex_get_funder; openalex_search_publishers, openalex_get_publisher. Their IDs go in a works filter.
Counts: openalex_group_works counts works by year, type, country and more. openalex_analyze_works profiles a whole set in one call. openalex_query runs OQL for what the others cannot express; openalex_read_docs looks up its syntax and the filter names.
Files: openalex_export_works writes RIS, BibTeX or CSV, up to ${EXPORT_MAX_RECORDS} works by ID or from a search.
Without an API key the budget is small and shared. Say so when OpenAlex refuses a request; retrying at once does not help.`;
