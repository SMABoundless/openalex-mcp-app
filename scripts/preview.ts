// Makes a page per view that shows the built view with made-up data, for
// looking at the views in a browser without a host or a network connection.
//
//   npm run build && npm run preview
//   open dist/preview/search-works.html     (add #dark for the dark theme,
//                                            #open for views that start open,
//                                            or #dark-open for both)
//   open dist/preview/all.html              (every view stacked, as in a chat)
//
// Every view has a page of its own name. The extra pages show other states of
// a view: "query-table" and "query-entities" are the query view with a table
// and with a list of authors, and "search-works-empty" is a search that found
// nothing.
//
// Each page embeds the built view in a frame and plays the host's part of the
// MCP Apps handshake: it answers the view's hello, then hands it a tool result.
// Buttons that call the server (paging, sorting, export) get a refusal, since
// there is no server. The Expand button works: the page grants the request,
// and on all.html the frame then covers the window, as a host's fullscreen
// does. This checks layout and colour only; the sandbox, links, clipboard and
// downloads have to be tested in a real host.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type {
  AnalyzeWorksOutput, AuthorOutput, AuthorWorksOutput, CitationsOutput, ExportWorksOutput, FindKeywordsOutput,
  FunderDetailOutput, FunderOutput, GetReviewsOutput, GroupOutput, GroupWorksOutput, InstitutionOutput,
  InstitutionWorksOutput, KeywordSearchOutput, PaginationInfo, PublisherDetailOutput, PublisherOutput, QueryOutput,
  ReadDocsOutput, ReferencesOutput, RelatedWorksOutput, ResolveReferencesOutput, SearchAuthorsOutput,
  SearchFundersOutput, SearchInstitutionsOutput, SearchPublishersOutput, SearchSourcesOutput, SearchTopicsOutput,
  SearchWorksOutput, SnowballCandidate, SnowballLink, SnowballOutput, SnowballSeed, SourceOutput, TopicCount, TopicDetailOutput, TopicOutput, WorkOutput, YearCount,
} from "../server/output-types.js";

const UI = "dist/ui";
const OUT = "dist/preview";

// ---------- Made-up data ----------

const page = (total: number, count: number, pageNumber = 2): PaginationInfo => ({
  total, count, page: pageNumber, perPage: 25, hasMore: total > pageNumber * 25, nextPage: total > pageNumber * 25 ? pageNumber + 1 : undefined,
});

const years = (works = true): YearCount[] =>
  [2021, 2022, 2023, 2024, 2025, 2026].map((year, i) => ({ year, cited_by_count: 120 + i * 85, ...(works ? { works_count: 8 + i * 3 } : {}) }));

const topicCounts: TopicCount[] = [
  { name: "Preview Data in Interface Design", id: "T90001", count: 42, field: "Computer Science", domain: "Physical Sciences" },
  { name: "Layout of Result Cards", id: "T90002", count: 31, field: "Computer Science", domain: "Physical Sciences" },
  { name: "Made-up Findings in Scholarly Communication", id: "T90003", count: 12, field: "Social Sciences", domain: "Social Sciences" },
];

const work = (n: number, over: Partial<WorkOutput> = {}): WorkOutput => ({
  id: `W900000000${n}`,
  doi: n % 3 === 2 ? null : `10.1234/preview.${n}`,
  title: [
    "An invented study of sample titles in preview data",
    "Placeholder findings on the layout of result cards: a made-up review",
    "Example record with a longer title that wraps onto a second line to show how the card copes with it",
  ][n % 3],
  publication_year: 2025 - n,
  publication_date: `${2025 - n}-0${(n % 9) + 1}-15`,
  type: ["article", "review", "preprint"][n % 3],
  authors: [
    { name: "Ada Example", id: "A9000000001", orcid: "0000-0000-0000-0001", position: "first" },
    { name: "Ben Sample", id: "A9000000002", orcid: null, position: "middle" },
    { name: "Cy Placeholder", id: "A9000000003", orcid: null, position: "last" },
  ].slice(0, 3 - (n % 3)),
  authors_count: n % 3 === 0 ? 7 : 3 - (n % 3),
  source: n % 3 === 2 ? null : { name: ["Journal of Preview Data", "Annals of Examples"][n % 2], id: `S900000000${n % 2}`, type: "journal", is_oa: n % 2 === 0 },
  cited_by_count: [1280, 42, 0][n % 3],
  open_access: { is_oa: n % 3 !== 1, status: ["gold", "closed", "green"][n % 3], url: n % 3 !== 1 ? `https://example.org/preview-${n}.pdf` : null },
  abstract: n % 3 === 2 ? null : "This abstract is invented for the preview. It runs to a few sentences so the expanded card shows how body text sits under the title and badges. Nothing here describes a real paper.",
  abstract_truncated: n % 3 === 0,
  topics: [{ name: "Preview Data in Interface Design", id: "T90001", score: 0.98 }, { name: "Layout of Result Cards", id: "T90002", score: 0.71 }].slice(0, 2 - (n % 2)),
  referenced_works_count: 30 + n,
  full_text: n % 3 === 2 ? null : { url: `https://libkey.io/10.1234/preview.${n}`, via: "LibKey" },
  ...over,
});

const works = (count = 4): WorkOutput[] => Array.from({ length: count }, (_, n) => work(n));

const fullWork: WorkOutput = work(0, {
  abstract_truncated: false,
  authors: [
    { name: "Ada Example", id: "A9000000001", orcid: "0000-0000-0000-0001", position: "first", institutions: [{ name: "University of Examples", id: "I9000000001", country: "US" }] },
    { name: "Ben Sample", id: "A9000000002", orcid: null, position: "middle", institutions: [{ name: "Institute for Made-up Reports", id: "I9000000002", country: "GB" }, { name: "University of Examples", id: "I9000000001", country: "US" }] },
    { name: "Cy Placeholder", id: "A9000000003", orcid: null, position: "last", institutions: [] },
  ],
  authors_count: 3,
});

const OQL = "get works where title and abstract contains (preview data and layout) and year is 2020-2026";

const author = (n: number, full: boolean): AuthorOutput => ({
  id: `A900000000${n + 1}`,
  orcid: n === 0 ? "0000-0000-0000-0001" : null,
  display_name: ["Ada Example", "Ben Sample", "Cy Placeholder"][n % 3],
  display_name_alternatives: full ? ["A. Example", "Ada B. Example", "Example, Ada"] : [],
  works_count: [214, 37, 5][n % 3],
  cited_by_count: [9120, 410, 12][n % 3],
  h_index: [48, 11, 2][n % 3],
  i10_index: [130, 12, 0][n % 3],
  two_year_mean_citedness: [4.2, 1.1, null][n % 3],
  last_known_institutions: n % 3 === 2 ? [] : [{ id: "I9000000001", name: "University of Examples", country: "US", type: "education" }],
  affiliations: full
    ? [
        { institution: { id: "I9000000001", name: "University of Examples", country: "US" }, years: [2026, 2025, 2024, 2023, 2022] },
        { institution: { id: "I9000000002", name: "Institute for Made-up Reports", country: "GB" }, years: [2021, 2020, 2019] },
      ]
    : [],
  top_topics: topicCounts.slice(0, full ? 3 : 2),
  counts_by_year: full ? years() : [],
});

const institution = (n: number, full: boolean): InstitutionOutput => ({
  id: `I900000000${n + 1}`,
  ror: n === 2 ? null : `https://ror.org/00preview${n}`,
  display_name: ["University of Examples", "Institute for Made-up Reports", "Sampleton College of Placeholder Studies"][n % 3],
  display_name_alternatives: full ? ["Examples University", "Université des Exemples"] : [],
  display_name_acronyms: n === 0 ? ["UoE"] : [],
  type: ["education", "nonprofit", "education"][n % 3],
  country_code: ["US", "GB", "CA"][n % 3],
  geo: { city: ["Sampleton", "Placeholder-on-Sea", "Exampleville"][n % 3], region: n === 0 ? "Illinois" : null, country: ["United States", "United Kingdom", "Canada"][n % 3] },
  works_count: [182340, 4210, 310][n % 3],
  cited_by_count: [6120450, 88120, 2140][n % 3],
  h_index: [612, 98, 21][n % 3],
  i10_index: [98000, 1900, 60][n % 3],
  two_year_mean_citedness: [3.4, 2.2, null][n % 3],
  homepage_url: n === 2 ? null : "https://example.org",
  top_topics: topicCounts.slice(0, full ? 3 : 2),
  associated_institutions: full
    ? [
        { id: "I9000000004", name: "Examples University Hospital", relationship: "child", country: "US" },
        { id: "I9000000005", name: "Examples University System", relationship: "parent", country: "US" },
      ]
    : [],
  counts_by_year: full ? years() : [],
});

const source = (n: number, full: boolean): SourceOutput => ({
  id: `S900000000${n}`,
  display_name: ["Journal of Preview Data", "Annals of Examples", "Sampleton Repository of Placeholder Papers"][n % 3],
  type: ["journal", "journal", "repository"][n % 3],
  issn_l: n === 2 ? null : `1234-567${n}`,
  issn: n === 2 ? [] : [`1234-567${n}`, `8765-432${n}`],
  publisher: n === 2 ? null : "Preview Press",
  country_code: ["US", "NL", null][n % 3],
  is_oa: n !== 1,
  is_in_doaj: n === 0,
  apc_usd: n === 0 ? 1850 : null,
  works_count: [18230, 4210, 310][n % 3],
  cited_by_count: [412300, 88120, 2140][n % 3],
  h_index: [212, 98, 21][n % 3],
  two_year_mean_citedness: [5.1, 2.2, null][n % 3],
  homepage_url: n === 2 ? null : "https://example.org/journal",
  top_topics: full ? topicCounts : [],
  counts_by_year: full ? years() : [],
});

const topic = (n: number): TopicOutput => ({
  id: `T9000${n + 1}`,
  display_name: topicCounts[n % 3].name,
  description: n === 2 ? null : "This description is invented for the preview. It says what a cluster of works is about in a sentence or two.",
  keywords: ["preview data", "layout", "result cards", "sample records", "interface design"].slice(0, 5 - n),
  subfield: "Human-Computer Interaction",
  field: "Computer Science",
  domain: "Physical Sciences",
  works_count: [48210, 9120, 640][n % 3],
  cited_by_count: [912300, 120400, 3100][n % 3],
});

const funder = (n: number): FunderOutput => ({
  id: `F900000000${n + 1}`,
  display_name: ["National Foundation for Example Research", "Placeholder Trust", "Sampleton Council for Made-up Science"][n % 3],
  alternate_titles: n === 0 ? ["NFER", "Example Research Foundation"] : [],
  country_code: ["US", "GB", null][n % 3],
  description: n === 2 ? null : "A made-up funding body, described in a sentence for the preview.",
  homepage_url: n === 2 ? null : "https://example.org/funder",
  ror: n === 0 ? "https://ror.org/00previewf" : null,
  awards_count: [41200, 3100, null][n % 3],
  works_count: [312400, 21800, 940][n % 3],
  cited_by_count: [9120300, 412000, 8100][n % 3],
  h_index: [540, 180, 31][n % 3],
});

const publisher = (n: number, full: boolean): PublisherOutput => ({
  id: `P900000000${n + 1}`,
  display_name: ["Preview Press", "Example Imprint", "Sampleton University Press"][n % 3],
  alternate_titles: n === 0 ? ["Preview Press Ltd", "PP"] : [],
  country_codes: [["US", "GB"], ["US"], []][n % 3],
  parent: n === 1 ? { id: "P9000000001", name: "Preview Press" } : null,
  hierarchy_level: n === 1 ? 1 : 0,
  homepage_url: n === 2 ? null : "https://example.org/press",
  ror: n === 0 ? "https://ror.org/00previewp" : null,
  works_count: [1824000, 42100, 3100][n % 3],
  cited_by_count: [41230000, 881200, 21400][n % 3],
  h_index: [980, 210, 44][n % 3],
  two_year_mean_citedness: [3.1, 1.9, null][n % 3],
  counts_by_year: full ? years() : [],
  other_roles: full ? [{ role: "funder", id: "F9000000009", works_count: 1200 }, { role: "institution", id: "I9000000009", works_count: 340 }] : [],
});

const groups = (names: string[], total = 1234): GroupOutput[] =>
  names.map((name, i) => {
    const count = Math.round(total / (i + 2));
    return { key: `K${i}`, name, count, share: count / total };
  });

const searchWorks: SearchWorksOutput = { pagination: page(1234, 4), works: works(), oql: OQL, reranked: false };

const analyze: AnalyzeWorksOutput = {
  query: "preview data layout",
  filter: "publication_year:2020-2026",
  total_works: 1234,
  open_access_share: 0.62,
  by_oa_status: groups(["gold", "green", "hybrid", "bronze", "closed"]),
  by_year: [2020, 2021, 2022, 2023, 2024, 2025, 2026].map((year, i) => ({ year, works_count: 90 + i * 35 })),
  by_type: groups(["article", "review", "preprint", "book-chapter"]),
  top_fields: groups(["Computer Science", "Social Sciences", "Medicine", "Engineering"]),
  top_topics: groups(topicCounts.map(t => t.name)),
  top_authors: groups(["Ada Example", "Ben Sample", "Cy Placeholder", "Di Invented"], 300),
  top_institutions: groups(["University of Examples", "Institute for Made-up Reports", "Sampleton College of Placeholder Studies"]),
  top_countries: groups(["United States", "United Kingdom", "Canada", "Netherlands", "Germany"]),
  top_sources: groups(["Journal of Preview Data", "Annals of Examples", "Sampleton Repository of Placeholder Papers"]),
  top_funders: groups(["National Foundation for Example Research", "Placeholder Trust"]),
  international_share: 0.27,
  works_with_known_countries: 1010,
  top_10_percent_share: 0.14,
  most_cited: works(3),
  citations: { total: 48210, mean: 39.1, median: 12, mean_fwci: 1.42 },
  oql: OQL,
  unavailable: ["funders"],
};

const groupWorks: GroupWorksOutput = {
  group_by: "primary_location.source.publisher_lineage",
  label: "publisher",
  query: "preview data layout",
  filter: "publication_year:2020-2026",
  total_works: 1234,
  groups: groups(["Preview Press", "Example Imprint", "Sampleton University Press", "A Publisher With a Much Longer Name Than the Others (Made Up)", "Placeholder Books", "Invented Media"]),
  more_groups: true,
  oql: `${OQL}; then, group those works by publisher`,
};

const queryWorks: QueryOutput = {
  oql: OQL, kind: "works", entity: "works", total: 1234, cost_usd: 0.001,
  pagination: page(1234, 4), works: works(), entities: [], table: null,
};

const queryEntities: QueryOutput = {
  oql: "get authors at [University of Examples](I9000000001) since 2022 who published works where title contains preview",
  kind: "entities", entity: "authors", total: 37, cost_usd: 0.001, pagination: page(37, 3, 1), works: [],
  entities: [
    { id: "A9000000001", name: "Ada Example", works_count: 214, cited_by_count: 9120, h_index: 48, current_institutions: ["University of Examples"], orcid: "0000-0002-1825-0097", same_orcid_as: ["A. Example"] },
    { id: "A9000000004", name: "A. Example", works_count: 31, cited_by_count: 800, h_index: 12, current_institutions: ["University of Examples"], orcid: "0000-0002-1825-0097", same_orcid_as: ["Ada Example"] },
    { id: "A9000000002", name: "Ben Sample", works_count: 37, cited_by_count: 410, h_index: 11, current_institutions: ["Sample Institute of Technology", "Placeholder Hospital", "Example Laboratory", "Institute of Samples", "Preview College"] },
    { id: "A9000000003", name: "Cy Placeholder", works_count: 5, cited_by_count: null, h_index: null, current_institutions: [] },
  ],
  table: null,
  note: 'This list includes everyone who has ever listed the institution on a paper, such as former staff, visitors and co-authors on large collaborations. For people who work there now, use "where last known institution is (I...)" in place of "at (I...)".',
};

const queryTable: QueryOutput = {
  oql: `${OQL}; then, group those works by country and year; finally, summarize using count and mean citations`,
  kind: "table", entity: "works", total: 1234, cost_usd: 0.002, pagination: null, works: [], entities: [],
  table: {
    splits: ["country", "year"],
    measures: [{ key: "count", label: "works" }, { key: "mean_citations", label: "mean citations" }],
    rows: ["United States", "United Kingdom", "Canada"].map((name, i) => ({
      key: ["US", "GB", "CA"][i], name, values: { count: 600 - i * 220, mean_citations: i === 2 ? null : 41.2 - i * 9 },
      groups: [2024, 2025, 2026].map((year, j) => ({ key: String(year), name: String(year), values: { count: 200 - i * 70 - j * 10, mean_citations: 30 - j * 8 } })),
    })),
    summary: { count: 1234, mean_citations: 39.1 },
    more_rows: true,
  },
};

const keywords: FindKeywordsOutput = {
  keywords: [
    { id: "preview-data", name: "Preview data", description: "Made-up records used to check how an interface looks.", alternatives: ["sample data", "placeholder data"], works_count: 4103, top_titles: ["An invented study of sample titles in preview data (2025)", "Placeholder findings on the layout of result cards (2024)"], found_by: ["preview data"], score: 0.91 },
    { id: "result-card-layout", name: "Result card layout", description: null, alternatives: [], works_count: 812, top_titles: ["Example record with a longer title that wraps onto a second line (2023)"], found_by: ["layout", "result cards"], score: 0.64 },
    { id: "interface-design", name: "Interface design", description: "The design of what people see and use on screen.", alternatives: ["UI design"], works_count: 98210, top_titles: [], found_by: ["layout"], score: null },
  ],
  phrases: ["preview data", "layout", "result cards"],
  used_description: true,
  truncated: true,
};

const keywordSearch: KeywordSearchOutput = {
  total: 1234,
  text_only: 910,
  added_by_keywords: 324,
  parts: [
    { label: "Preview data", text: "preview data OR sample records", keywords: [{ id: "preview-data", name: "Preview data" }], text_count: 3100, keyword_count: 4103, either_count: 5210 },
    { label: "Layout", text: "layout OR card design", keywords: [{ id: "result-card-layout", name: "Result card layout" }, { id: "interface-design", name: "Interface design" }], text_count: 88000, keyword_count: 98900, either_count: 141000 },
    { label: "Higher education", text: null, keywords: [{ id: "higher-education", name: "Higher education" }], text_count: null, keyword_count: 412000, either_count: 412000 },
  ],
  filters: ["published 2020 to 2026", "articles and reviews only"],
  sample: works(3),
  oql: OQL,
  seeds: {
    total: 3, found: 2,
    results: [
      { id: "W9000000000", title: "An invented study of sample titles in preview data", year: 2025, found: true, missing_parts: [], excluded_by_filters: false, keywords: [] },
      { id: "W9000000001", title: "Placeholder findings on the layout of result cards: a made-up review", year: 2024, found: true, missing_parts: [], excluded_by_filters: false, keywords: [] },
      { id: "W9000000002", title: "Example record with a longer title that wraps onto a second line to show how the card copes with it", year: 2019, found: false, missing_parts: ["Layout"], excluded_by_filters: false, keywords: [{ id: "card-design", name: "Card design" }, { id: "typography", name: "Typography" }] },
    ],
    not_in_openalex: ["10.1234/not-a-real-doi"],
  },
};

const references: ResolveReferencesOutput = {
  results: [
    { index: 1, input: "Example A, Sample B. An invented study of sample titles in preview data. J Preview Data. 2025. doi:10.1234/preview.0", status: "matched", method: "doi", work: work(0), work_is_basic: false, problems: [], is_retracted: false, is_withdrawn: false, title_similarity: null, notes: [] },
    { index: 2, input: "Sample B (2024) Placeholder findings on the layout of result cards.", status: "likely", method: "title_search", work: work(1), work_is_basic: false, problems: [], is_retracted: true, is_withdrawn: false, title_similarity: 0.86, notes: ["This work has been retracted."] },
    { index: 3, input: "Placeholder C. Example record with a longer title, 2023.", status: "possible", method: "reference_text", work: work(2), work_is_basic: false, problems: [{ field: "authors", label: "Authors differ" }], is_retracted: false, is_withdrawn: false, title_similarity: null, notes: ["None of the authors printed is an author of this work."] },
    { index: 4, input: "Invented D. A paper that does not exist anywhere. 2022.", status: "not_found", method: null, work: null, work_is_basic: false, problems: [], is_retracted: false, is_withdrawn: false, title_similarity: null, notes: [] },
    { index: 5, input: "doi:10.1234/broken", status: "error", method: null, work: null, work_is_basic: false, problems: [], is_retracted: false, is_withdrawn: false, title_similarity: null, notes: ["The lookup failed; try again."] },
    { index: 6, input: "Example A, Sample B. An invented study of sample titles in preview data. J Preview Data. 2019. doi:10.1234/preview.9", status: "matched", method: "reference_text", work: work(3), work_is_basic: true, problems: [{ field: "identifier", label: "DOI belongs to another work" }, { field: "year", label: "Year differs" }], is_retracted: false, is_withdrawn: false, title_similarity: null, notes: ["The printed DOI 10.1234/preview.9 belongs to a different work.", "10.1234/preview.9 leads to “Another made-up record” (2021)."] },
  ],
  notice: "Reference 2 was checked by this app's simpler check, not OpenAlex's reference check: OpenAlex reported an error. It can miss a wrong title, author or year when a reference's identifier is right.",
  summary: { total: 6, matched: 2, with_problems: 1, likely: 1, possible: 1, not_found: 1, errors: 1, retracted: 1, withdrawn: 0 },
};

const reviews: GetReviewsOutput = {
  reviewed_work: { id: "W9000000000", title: work(0).title, total_reviews: 3 },
  reviews: [
    { work: work(1, { type: "peer-review", title: "Reviewer #1: An invented study of sample titles in preview data" }), link: "https://doi.org/10.1234/review.1", text: "This review text is invented for the preview.\n\nThe manuscript is clearly written. My main concern is that every finding in it is made up, which the authors acknowledge.", text_source: "elife", text_truncated: true, note: null, has_stored_text: false },
    { work: work(2, { type: "peer-review", title: "Reviewer #2: An invented study of sample titles in preview data" }), link: "https://example.org/review-2", text: null, text_source: null, text_truncated: false, note: "The text of this review could not be fetched.", has_stored_text: true },
  ],
  more_reviews: true,
  include_text: true,
  paid_downloads: 1,
};

const exported: ExportWorksOutput = {
  format: "ris", filename: "openalex-export-2026-12-04.ris", mime_type: "application/x-research-info-systems",
  content: "TY  - JOUR\nTI  - An invented study of sample titles in preview data\nAU  - Example, Ada\nAU  - Sample, Ben\nPY  - 2025\nJO  - Journal of Preview Data\nAB  - This abstract is invented for the preview.\nDO  - 10.1234/preview.0\nUR  - https://doi.org/10.1234/preview.0\nER  - \n\nTY  - JOUR\nTI  - Placeholder findings on the layout of result cards: a made-up review\nAU  - Example, Ada\nPY  - 2024\nER  - ",
  records: 2, matched: 1234, truncated: true, duplicates_removed: 1, removed_ids: ["W9000000009"], not_found: ["10.1234/not-a-real-doi"],
  oql: OQL, exported_at: "2026-12-04T12:00:00.000Z", abstracts: true,
};

const docs: ReadDocsOutput = {
  topic: "filter-works", title: "Filter works", url: "https://help.openalex.org/preview", section: "Date ranges", mode: "sections",
  content: "## Date ranges\n\nThis page is invented for the preview. Use `from_publication_date` and `to_publication_date` to keep works published between two dates.\n\n- Dates are written `YYYY-MM-DD`.\n- Either end may be left out.\n\n```\nfrom_publication_date:2020-01-01,to_publication_date:2026-12-31\n```\n\n| Filter | Meaning |\n|---|---|\n| `publication_year` | A year or a range of years |\n| `is_oa` | Open access in any form |",
  truncated: true,
  headings: [{ level: 1, text: "Filter works" }, { level: 2, text: "Date ranges" }, { level: 2, text: "Open access" }, { level: 3, text: "Status values" }],
  fetched_at: "2026-12-04T12:00:00.000Z",
};

// Preview page name -> the built view it shows and the data handed to it.
// Typed per view, so a field renamed in output-types.ts fails the type-check here.
const snowSeed = (n: number, over: Partial<SnowballSeed> = {}): SnowballSeed => ({
  number: n + 1, id: `W90000001${n}0`, title: work(n).title, year: 2024 - n, doi: n % 3 === 2 ? null : `10.1234/seed.${n}`,
  cited_by_count: [320, 256076, 88, 143, 12, 2104][n % 6], references_listed: [45, 30, 61, 0, 52, 38][n % 6], is_retracted: false, is_withdrawn: false,
  state: "read", references_read: [43, 30, 57, 0, 52, 38][n % 6], citations_total: [318, 256399, 88, 143, 12, 2101][n % 6],
  citations_read: [318, 1000, 88, 143, 12, 1000][n % 6], citations_cut: n % 6 === 1 || n % 6 === 5, linked_seeds: [2, 1, 3, 2, 0, 1][n % 6], problem: null,
  ...over,
});
const link = (seed: number, kind: SnowballLink["kind"]): SnowballLink => ({ seed, kind });
const snowCandidate = (n: number, links: SnowballLink[], over: Partial<SnowballCandidate> = {}): SnowballCandidate => ({
  work: work(n),
  seeds: new Set(links.map(l => l.seed)).size,
  cited_by_seeds: links.filter(l => l.kind === "cited_by_seed").length,
  cites_seeds: links.filter(l => l.kind === "cites_seed").length,
  links, is_retracted: false, is_withdrawn: false,
  ...over,
});
const SEED_IDS = [0, 1, 2, 3, 4, 5].map(n => snowSeed(n).id);
const snowball: SnowballOutput = {
  direction: "both", not_found: ["10.9999/none"], citations_per_seed: 1000, citing_order: "most_cited",
  filter: { year: null, types: [], filter: null, min_seeds: 1 },
  seeds: [0, 1, 2, 3, 4, 5].map(n => snowSeed(n, n === 4 ? { is_retracted: true } : {})), waiting: 0, stopped_by: null,
  candidates_total: 3265,
  by_seeds: [{ seeds: 5, works: 1 }, { seeds: 4, works: 3 }, { seeds: 3, works: 9 }, { seeds: 2, works: 111 }, { seeds: 1, works: 3141 }],
  candidates: [
    snowCandidate(4, [link(2, "cites_seed"), link(3, "cites_seed"), link(4, "cites_seed"), link(5, "cites_seed"), link(6, "cites_seed")]),
    snowCandidate(5, [link(1, "cited_by_seed"), link(3, "cited_by_seed"), link(4, "cited_by_seed"), link(6, "cites_seed")]),
    snowCandidate(6, [link(2, "cites_seed"), link(4, "cites_seed"), link(5, "cites_seed"), link(6, "cites_seed")], { is_retracted: true }),
    snowCandidate(7, [link(1, "cited_by_seed"), link(3, "cited_by_seed"), link(5, "cited_by_seed")]),
    snowCandidate(8, [link(1, "cites_seed"), link(3, "cites_seed")]),
    snowCandidate(9, [link(4, "cited_by_seed"), link(4, "cites_seed")], { is_withdrawn: true }),
    snowCandidate(10, [link(6, "cites_seed")]),
    snowCandidate(11, [link(3, "cited_by_seed")]),
  ],
  sets: {
    backward: { total: 214, oql: `get works where it's cited by (${SEED_IDS.join(" or ")})`, filter: `cited_by:${SEED_IDS.join("|")}` },
    forward: { total: 258412, oql: `get works where it cites (${SEED_IDS.join(" or ")})`, filter: `cites:${SEED_IDS.join("|")}` },
  },
  cost_usd: 0.0031, searched_at: "2026-12-13T15:04:05.000Z",
  methods_note: "Citation searching was carried out in OpenAlex (https://openalex.org) on 13 December 2026, starting from 6 seed works. Backward: the works in each seed's reference list, as OpenAlex records it (214 works; OpenAlex holds no reference list for seed 4). Forward: the works OpenAlex lists as citing each seed (3,058 works; for 2 seeds with more than 1,000 citing works, only the 1,000 most cited were taken). Retracted and withdrawn works were not left out. After repeats and the seeds themselves were removed, 3,265 works remained.",
};
const snowballWaiting: SnowballOutput = {
  ...snowball, not_found: [], filter: { year: "2022-", types: ["review"], filter: "language:en", min_seeds: 2 },
  seeds: Array.from({ length: 14 }, (_, n) => (n < 9 ? snowSeed(n, { references_listed: 40 + n, references_read: 6 + n, citations_cut: false, citations_total: 60 + 9 * n, citations_read: 60 + 9 * n })
    : n === 9 ? snowSeed(n, { state: "failed", references_read: null, citations_total: null, citations_read: null, citations_cut: false, linked_seeds: 0, problem: "OpenAlex API error (503): no details" })
    : snowSeed(n, { state: "waiting", references_read: null, citations_total: null, citations_read: null, citations_cut: false, linked_seeds: 0 }))),
  waiting: 4, stopped_by: "time", candidates_total: 112,
  by_seeds: [{ seeds: 4, works: 2 }, { seeds: 3, works: 14 }, { seeds: 2, works: 96 }, { seeds: 1, works: 800 }],
  candidates: snowball.candidates.slice(1, 6).map(c => ({ ...c, is_retracted: false, is_withdrawn: false })),
  sets: { backward: null, forward: null }, methods_note: null, cost_usd: 0.0019,
};

const PAGES: Record<string, { view: string; data: object }> = {
  "search-works": { view: "search-works", data: searchWorks },
  "search-works-empty": { view: "search-works", data: { pagination: page(0, 0, 1), works: [], oql: OQL, reranked: false } satisfies SearchWorksOutput },
  "get-work": { view: "get-work", data: fullWork },
  "get-citations": { view: "get-citations", data: { cited_work: { id: fullWork.id, title: fullWork.title, total_citations: 1280, counts_by_year: years(false) }, pagination: page(1280, 4), citing_works: works(), oql: `get works that cite ${fullWork.id}` } satisfies CitationsOutput },
  "get-references": { view: "get-references", data: { source_work: { id: fullWork.id, title: fullWork.title, total_references: 30 }, pagination: page(30, 4, 1), references: works() } satisfies ReferencesOutput },
  "get-related-works": { view: "get-related-works", data: { source_work: { id: fullWork.id, title: fullWork.title, total_related: 10 }, pagination: page(10, 4, 1), related_works: works() } satisfies RelatedWorksOutput },
  "search-authors": { view: "search-authors", data: { pagination: page(37, 3, 1), authors: [0, 1, 2].map(n => author(n, false)) } satisfies SearchAuthorsOutput },
  "get-author": { view: "get-author", data: author(0, true) },
  "get-author-works": { view: "get-author-works", data: { author: { id: "A9000000001", name: "Ada Example", total_works: 214 }, pagination: page(214, 4), works: works(), oql: "get works by [Ada Example](A9000000001)" } satisfies AuthorWorksOutput },
  "search-institutions": { view: "search-institutions", data: { pagination: page(3, 3, 1), institutions: [0, 1, 2].map(n => institution(n, false)) } satisfies SearchInstitutionsOutput },
  "get-institution": { view: "get-institution", data: institution(0, true) },
  "get-institution-works": { view: "get-institution-works", data: { institution: { id: "I9000000001", name: "University of Examples", total_works: 182340 }, pagination: page(182340, 4), works: works(), oql: "get works at [University of Examples](I9000000001)" } satisfies InstitutionWorksOutput },
  "search-sources": { view: "search-sources", data: { pagination: page(3, 3, 1), sources: [0, 1, 2].map(n => source(n, false)) } satisfies SearchSourcesOutput },
  "get-source": { view: "get-source", data: source(0, true) },
  "search-topics": { view: "search-topics", data: { pagination: page(3, 3, 1), topics: [0, 1, 2].map(topic) } satisfies SearchTopicsOutput },
  "get-topic": { view: "get-topic", data: { ...topic(0), siblings: [{ id: "T90002", name: topicCounts[1].name }, { id: "T90003", name: topicCounts[2].name }], wikipedia_url: "https://en.wikipedia.org/wiki/Example", works_by_year: analyze.by_year } satisfies TopicDetailOutput },
  "search-funders": { view: "search-funders", data: { pagination: page(3, 3, 1), funders: [0, 1, 2].map(funder) } satisfies SearchFundersOutput },
  "get-funder": { view: "get-funder", data: { ...funder(0), i10_index: 210000, two_year_mean_citedness: 3.8, counts_by_year: years(), other_roles: [{ role: "institution", id: "I9000000009", works_count: 340 }] } satisfies FunderDetailOutput },
  "search-publishers": { view: "search-publishers", data: { pagination: page(3, 3, 1), publishers: [0, 1, 2].map(n => publisher(n, false)) } satisfies SearchPublishersOutput },
  "get-publisher": { view: "get-publisher", data: { ...publisher(0, true), sources_count: 2410, top_sources: [0, 1, 2].map(n => ({ id: `S900000000${n}`, name: source(n, false).display_name, type: source(n, false).type, is_oa: n !== 1, works_count: 18230 - n * 6000, cited_by_count: 412300 - n * 150000 })) } satisfies PublisherDetailOutput },
  "group-works": { view: "group-works", data: groupWorks },
  "analyze-works": { view: "analyze-works", data: analyze },
  query: { view: "query", data: queryWorks },
  "query-entities": { view: "query", data: queryEntities },
  "query-table": { view: "query", data: queryTable },
  "find-keywords": { view: "find-keywords", data: keywords },
  "keyword-search": { view: "keyword-search", data: keywordSearch },
  "resolve-references": { view: "resolve-references", data: references },
  "get-reviews": { view: "get-reviews", data: reviews },
  "snowball-works": { view: "snowball-works", data: snowball },
  "snowball-works-waiting": { view: "snowball-works", data: snowballWaiting },
  "export-works": { view: "export-works", data: exported },
  "read-docs": { view: "read-docs", data: docs },
};

// ---------- Pages ----------

if (!existsSync(UI)) {
  console.error(`${UI}/ not found. Run "npm run build" first.`);
  process.exit(1);
}

// A view added later without preview data should not go unnoticed
const built = readdirSync(UI).filter(f => f.endsWith(".html")).map(f => basename(f, ".html"));
const shown = new Set(Object.values(PAGES).map(p => p.view));
const missing = built.filter(view => !shown.has(view));
if (missing.length > 0) {
  console.error(`No preview data for: ${missing.join(", ")}. Add them to PAGES in scripts/preview.ts.`);
  process.exit(1);
}

// What the tool was asked, for the views whose folded label quotes it
const ARGS: Record<string, Record<string, unknown>> = {
  "search-works": { query: "preview data layout", filter: "publication_year:2020-2026" },
  "search-works-empty": { query: "a search that finds nothing" },
  "search-authors": { query: "ada example" },
  "search-institutions": { query: "university of examples" },
  "search-sources": { query: "journal of preview data" },
  "search-topics": { query: "interface design" },
  "search-funders": { query: "national foundation" },
  "search-publishers": { query: "example press" },
  "snowball-works": { seed_ids: SEED_IDS },
  "snowball-works-waiting": { seed_ids: SEED_IDS, year: "2022-", types: ["review"], filter: "language:en", min_seeds: 2 },
};

const json = (value: unknown): string => JSON.stringify(value).replace(/</g, "\\u003c");

// Plays the host for every frame on the page. The page's address can end in
// #dark, #open or #dark-open: dark theme, and views that start open.
const HOST_SCRIPT = `
  const flags = location.hash.slice(1).split("-");
  const stacked = document.body.classList.contains("stacked");
  for (const page of PAGES) {
    const frame = document.createElement("iframe");
    frame.title = page.name;
    // A frame takes its light or dark preference from the colour scheme of the element that embeds it
    frame.style.colorScheme = flags.includes("dark") ? "dark" : "light";
    frame.srcdoc = flags.includes("open") ? page.html.replace("<html", '<html data-views-start="open"') : page.html;
    document.body.appendChild(frame);
    const send = (message) => frame.contentWindow.postMessage({ jsonrpc: "2.0", ...message }, "*");
    window.addEventListener("message", (event) => {
      const m = event.data;
      if (event.source !== frame.contentWindow || !m || m.jsonrpc !== "2.0") return;
      if (m.method === "ui/initialize") {
        send({ id: m.id, result: {
          protocolVersion: m.params.protocolVersion,
          hostInfo: { name: "preview", version: "1.0.0" },
          hostCapabilities: { serverTools: {}, openLinks: {} },
          hostContext: { displayMode: "inline", availableDisplayModes: ["inline", "fullscreen"] },
        } });
      } else if (m.method === "ui/notifications/initialized") {
        send({ method: "ui/notifications/tool-input", params: { arguments: page.args } });
        send({ method: "ui/notifications/tool-result", params: { content: [{ type: "text", text: "preview" }], structuredContent: page.data } });
      } else if (m.method === "ui/notifications/size-changed") {
        // As a host does: the frame is as tall as the view says it is
        if (stacked && m.params && m.params.height) frame.style.height = m.params.height + "px";
      } else if (m.method === "ui/request-display-mode") {
        // As a host does: grant the mode, then say that the context changed
        const mode = m.params && m.params.mode === "fullscreen" ? "fullscreen" : "inline";
        frame.classList.toggle("is-fullscreen", mode === "fullscreen");
        send({ id: m.id, result: { mode } });
        send({ method: "ui/notifications/host-context-changed", params: { displayMode: mode } });
      } else if (m.id !== undefined && m.method) {
        send({ id: m.id, result: { isError: true, content: [{ type: "text", text: "This is a preview: there is no server to ask." }] } });
      }
    });
  }
`;

function writePage(file: string, title: string, names: string[], stacked: boolean): void {
  const pages = names.map((name) => {
    const { view, data } = PAGES[name];
    return { name, html: readFileSync(join(UI, `${view}.html`), "utf8"), data, args: ARGS[name] ?? {} };
  });
  const pageHtml = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>Preview: ${title}</title>
<style>
  html, body { margin: 0; height: 100%; background: #888; }
  iframe { display: block; width: 100%; height: 100%; border: 0; }
  body.stacked { height: auto; max-width: 760px; margin: 0 auto; padding: 12px; background: #e9e6df; }
  body.stacked iframe { height: 60px; margin-bottom: 10px; border-radius: 8px; }
  body.stacked iframe.is-fullscreen { position: fixed; inset: 0; z-index: 1; width: 100%; height: 100% !important; margin: 0; border-radius: 0; }
</style>
</head>
<body${stacked ? ' class="stacked"' : ""}>
<script>
  const PAGES = ${json(pages)};
${HOST_SCRIPT}
</script>
</body>
</html>
`;
  writeFileSync(join(OUT, file), pageHtml);
}

mkdirSync(OUT, { recursive: true });
for (const name of Object.keys(PAGES)) writePage(`${name}.html`, name, [name], false);
// Every view in one column, each frame as tall as its view asks, the way a
// conversation stacks them. This is the page for checking the folded labels.
writePage("all.html", "all views", Object.keys(PAGES), true);
console.log(`${Object.keys(PAGES).length} preview pages and all.html in ${OUT}/`);
