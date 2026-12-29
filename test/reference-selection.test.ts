import { test } from "node:test";
import assert from "node:assert/strict";
import { confidentWorkIds } from "../ui/shared/utils/references.js";
import type { ResolvedReference, WorkOutput } from "../server/output-types.js";

const work = (id: string) => ({ id: `https://openalex.org/${id}`, title: id }) as WorkOutput;
const row = (index: number, patch: Partial<ResolvedReference>): ResolvedReference => ({
  index,
  input: `reference ${index}`,
  status: "matched",
  method: "doi",
  work: null,
  work_is_basic: false,
  problems: [],
  is_retracted: false,
  is_withdrawn: false,
  title_similarity: 1,
  notes: [],
  ...patch,
});

test("the reference checker's select button takes found and likely works, each once", () => {
  const ids = confidentWorkIds([
    row(1, { work: work("W1") }),
    row(2, { status: "likely", work: work("W2") }),
    row(3, { work: work("W1") }),
  ]);
  assert.deepEqual(ids, ["https://openalex.org/W1", "https://openalex.org/W2"]);
});

test("it leaves out possible matches, pulled works and references with no work", () => {
  const ids = confidentWorkIds([
    row(1, { status: "possible", work: work("W1") }),
    row(2, { work: work("W2"), is_retracted: true }),
    row(3, { status: "likely", work: work("W3"), is_withdrawn: true }),
    row(4, { status: "not_found", method: null }),
    row(5, { status: "error", method: null }),
  ]);
  assert.deepEqual(ids, []);
});
