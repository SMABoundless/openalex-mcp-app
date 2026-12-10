import { test } from "node:test";
import assert from "node:assert/strict";
import { categoryOf, categoryOfEntity } from "../ui/shared/components/BrandBar.js";

test("a query view is labelled by what the query returned", () => {
  assert.deepEqual(categoryOf("openalex_query", { entity: "authors" }), { category: "authors", label: "Authors" });
  assert.deepEqual(categoryOf("openalex_query", { entity: "works" }), { category: "works", label: "Works" });
  assert.deepEqual(categoryOf("openalex_query", { entity: "publishers" }), { category: "sources", label: "Publishers" });
  assert.deepEqual(categoryOf("openalex_query", { entity: "keywords" }), { category: "topics", label: "Keywords" });
});

test("a query view reads Query until its result arrives", () => {
  assert.deepEqual(categoryOf("openalex_query"), { category: "works", label: "Query" });
  assert.deepEqual(categoryOf("openalex_query", null), { category: "works", label: "Query" });
});

test("a kind outside the six colour groups keeps its own name", () => {
  assert.deepEqual(categoryOfEntity("countries"), { category: "works", label: "Countries" });
  assert.deepEqual(categoryOfEntity("work-types"), { category: "works", label: "Work types" });
  assert.deepEqual(categoryOfEntity(""), { category: "works", label: "Works" });
});

test("other views keep their fixed label whatever the data says", () => {
  assert.deepEqual(categoryOf("openalex_search_authors", { entity: "funders" }), { category: "authors", label: "Authors" });
  assert.deepEqual(categoryOf("openalex_search_works"), { category: "works", label: "Works" });
});
