// What the tools say when the connection fails, or the reply cannot be read.
// Node's own messages for these are "fetch failed", "terminated" and a JSON
// parser's complaint, which tell a user nothing.
import "../helpers/without-key.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { clearDocsCache } from "../../server/services/docs.js";
import { startHarness, textOf, type Harness } from "../helpers/harness.js";

type Fetch = typeof fetch;

/** The connection fails before any reply, as Node reports it. */
const drops = (code: string): Fetch => (async () => {
  throw new TypeError("fetch failed", { cause: Object.assign(new Error(code), { code }) });
}) as Fetch;

/** The connection closes partway through the reply. */
const cutOff: Fetch = (async () => new Response(new ReadableStream({
  start: controller => controller.enqueue(new TextEncoder().encode('{"a":[')),
  pull: controller => controller.error(new TypeError("terminated", { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) })),
}, { highWaterMark: 0 }), { headers: { "content-type": "application/json" } })) as Fetch;

/** A web page, with a status that says all is well. */
const page: Fetch = (async () => new Response("<html><body>Down for maintenance</body></html>", { headers: { "content-type": "text/html" } })) as Fetch;

async function withFetch(replacement: Fetch, run: (h: Harness) => Promise<void>): Promise<void> {
  const h = await startHarness([]);
  // The harness puts the real fetch back when it closes
  globalThis.fetch = replacement;
  try {
    await run(h);
  } finally {
    await h.close();
  }
}

const CASES: [string, Fetch, string][] = [
  ["a connection that cannot be made", drops("ENOTFOUND"), "Error searching works: Could not reach the OpenAlex API (network error)."],
  ["a reply cut off partway", cutOff, "Error searching works: The connection to OpenAlex closed before the whole reply arrived. Try again shortly."],
  ["a web page in place of the reply", page, "Error searching works: OpenAlex sent a reply that could not be read. It may be down for maintenance; try again shortly."],
];

for (const [what, replacement, said] of CASES) {
  test(`${what} is explained`, () => withFetch(replacement, async ({ client }) => {
    const result = await client.callTool({ name: "openalex_search_works", arguments: { query: "cats" } });
    assert.equal(result.isError, true);
    assert.equal(textOf(result), said);
  }));
}

test("a documentation page cut off partway gives its address", () => withFetch(cutOff, async ({ client }) => {
  clearDocsCache();
  const result = await client.callTool({ name: "openalex_read_docs", arguments: { topic: "oql" } });
  assert.equal(result.isError, true);
  assert.equal(textOf(result), "Error reading the documentation: Could not reach the OpenAlex documentation site. The page is at https://help.openalex.org/access/oql/");
}));
