/** The kinds of record OpenAlex colour-codes. Each view shows one. */
export type Category = "works" | "authors" | "institutions" | "sources" | "topics" | "funders";

const CATEGORY_OF_TOOL: Record<string, { category: Category; label: string }> = {
  openalex_search_authors: { category: "authors", label: "Authors" },
  openalex_get_author: { category: "authors", label: "Author" },
  openalex_search_institutions: { category: "institutions", label: "Institutions" },
  openalex_get_institution: { category: "institutions", label: "Institution" },
  openalex_search_sources: { category: "sources", label: "Sources" },
  openalex_get_source: { category: "sources", label: "Source" },
  openalex_search_publishers: { category: "sources", label: "Publishers" },
  openalex_get_publisher: { category: "sources", label: "Publisher" },
  openalex_search_topics: { category: "topics", label: "Topics" },
  openalex_get_topic: { category: "topics", label: "Topic" },
  openalex_find_keywords: { category: "topics", label: "Keywords" },
  openalex_search_funders: { category: "funders", label: "Funders" },
  openalex_get_funder: { category: "funders", label: "Funder" },
  openalex_get_work: { category: "works", label: "Work" },
  openalex_snowball_works: { category: "works", label: "Snowballing" },
  openalex_read_docs: { category: "topics", label: "Documentation" },
};

/** What a query can return, and the colour group each kind belongs to. */
const CATEGORY_OF_ENTITY: Record<string, Category> = {
  works: "works",
  authors: "authors",
  institutions: "institutions",
  sources: "sources",
  publishers: "sources",
  topics: "topics",
  keywords: "topics",
  funders: "funders",
};

/**
 * The label for what a query returned, e.g. "authors" gives Authors in the
 * authors colour. A kind outside the six colour groups, such as countries,
 * keeps its own name and takes the works colour.
 */
export function categoryOfEntity(entity: string): { category: Category; label: string } {
  const name = entity.trim().toLowerCase().replace(/[-_]+/g, " ");
  if (!name) return { category: "works", label: "Works" };
  return {
    category: CATEGORY_OF_ENTITY[name] ?? "works",
    label: name.charAt(0).toUpperCase() + name.slice(1),
  };
}

/**
 * The record kind a tool's view shows; anything not listed shows works. A
 * query can return any kind, so its label follows the result once it has
 * arrived, and reads "Query" until then.
 */
export function categoryOf(toolName: string, data?: unknown): { category: Category; label: string } {
  if (toolName === "openalex_query") {
    const entity = (data as { entity?: unknown } | null | undefined)?.entity;
    return typeof entity === "string" ? categoryOfEntity(entity) : { category: "works", label: "Query" };
  }
  return CATEGORY_OF_TOOL[toolName] ?? { category: "works", label: "Works" };
}

/**
 * Where the data comes from, at the top of an open view. The kind of record
 * shown is on the fold strip above it. It deliberately carries no logo or
 * symbol, and no OpenAlex wordmark, so the app is not mistaken for theirs.
 */
export function BrandNote() {
  return (
    <p class="brand-note">
      Unofficial app · data from{" "}
      <a href="https://openalex.org" target="_blank" rel="noopener noreferrer">OpenAlex</a>
    </p>
  );
}
