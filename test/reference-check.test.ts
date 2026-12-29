import { test } from "node:test";
import assert from "node:assert/strict";
import {
  fitsReferenceCheck, methodOf, notesOf, printedReference, problemsOf, statusOf, type ReferenceCheck
} from "../server/services/reference-check.js";

// The shapes OpenAlex sent back on 2026-12-29
const PRISMA = { id: "https://openalex.org/W3118615836", doi: "https://doi.org/10.1136/bmj.n71", title: "The PRISMA 2020 statement", publication_year: 2021 };
const DEEP = { id: "https://openalex.org/W2919115771", doi: "https://doi.org/10.1038/nature14539", title: "Deep learning", publication_year: 2015 };

const check = (over: Partial<ReferenceCheck>): ReferenceCheck => ({
  status: "found", matched_on: "identifier", work_id: PRISMA.id, work: PRISMA, differences: [],
  identifiers: [{ type: "doi", value: "10.1136/bmj.n71", status: "match", work_id: PRISMA.id, work: PRISMA }],
  note: null, ...over,
});

test("a right reference has a method and nothing to report", () => {
  const c = check({});
  assert.equal(statusOf(c), "matched");
  assert.equal(methodOf(c), "doi");
  assert.deepEqual(problemsOf(c), []);
  assert.deepEqual(notesOf(c), []);
});

test("a DOI of another work is an error on a work that was found, and its owner is named", () => {
  const c = check({
    matched_on: "text", note: "The printed DOI 10.1038/nature14539 belongs to a different work.",
    identifiers: [{ type: "doi", value: "10.1038/nature14539", status: "mismatch", work_id: DEEP.id, work: DEEP }],
  });
  assert.equal(statusOf(c), "matched");
  assert.equal(methodOf(c), "reference_text");
  assert.deepEqual(problemsOf(c), [{ field: "identifier", label: "DOI belongs to another work" }]);
  assert.deepEqual(notesOf(c), ["The printed DOI 10.1038/nature14539 belongs to a different work.", "10.1038/nature14539 leads to “Deep learning” (2015)."]);
});

test("differences and unknown identifiers are named, whatever the status", () => {
  assert.deepEqual(problemsOf(check({ differences: ["title", "authors", "year"] })).map(p => p.label), ["Title differs", "Authors differ", "Year differs"]);
  const labels = (type: string) => problemsOf(check({ identifiers: [{ type, value: "x", status: "not_found" }] })).map(p => p.label);
  assert.deepEqual(["doi", "pmid", "pmcid", "arxiv", "arxiv_id", "openalex", "openalex_id", "isbn"].flatMap(labels), [
    "DOI not in OpenAlex", "PMID not in OpenAlex", "PMCID not in OpenAlex", "arXiv ID not in OpenAlex", "arXiv ID not in OpenAlex",
    "OpenAlex ID not in OpenAlex", "OpenAlex ID not in OpenAlex", "Identifier not in OpenAlex",
  ]);
  // An identifier that could not be judged is not called wrong
  assert.deepEqual(problemsOf(check({ identifiers: [{ type: "doi", value: "x", status: "uncertain" }] })), []);
});

test("a status this app does not know, or a match without a work, is left for the app's own check", () => {
  assert.equal(statusOf(check({ status: "uncertain" })), "possible");
  assert.equal(statusOf(check({ status: "not_found", work: null })), "not_found");
  assert.equal(statusOf(check({ status: "error", work: null })), null);
  assert.equal(statusOf(check({ status: "something_new" })), null);
  assert.equal(statusOf(check({ status: "found", work: null })), null);
});

test("a reference is sent on one line, and only at a length OpenAlex accepts", () => {
  assert.equal(printedReference("  Page MJ.\n  The PRISMA\t2020 statement. "), "Page MJ. The PRISMA 2020 statement.");
  assert.equal(fitsReferenceCheck("ab"), false);
  assert.equal(fitsReferenceCheck("a".repeat(1000)), true);
  assert.equal(fitsReferenceCheck("a".repeat(1001)), false);
});
