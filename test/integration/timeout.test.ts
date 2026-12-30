// The time limit on requests to OpenAlex. The limit is shortened here, so a
// test waits milliseconds for an answer that never comes.
import "../helpers/without-key.js";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { REFERENCE_CHECK_TIMEOUT_MS, REQUEST_TIMEOUT_MS } from "../../server/constants.js";
import { openalexPost } from "../../server/services/openalex-client.js";
import { get, list, startHarness, textOf, work, type Harness } from "../helpers/harness.js";

/** Makes every time limit run out at once; returns the limits that were asked for. */
function shortenLimits(t: TestContext): number[] {
  const asked: number[] = [];
  t.mock.method(AbortSignal, "timeout", (ms: number) => {
    asked.push(ms);
    // An ordinary timer, because the real one does not keep Node running, and
    // with no connection open nothing else here would
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException("The operation was aborted due to timeout", "TimeoutError")), 20);
    return controller.signal;
  });
  return asked;
}

/** Fails as `fetch` does when its signal gives up. Without a signal it would wait for ever, so that fails the test. */
function untilAborted(signal: AbortSignal | null | undefined): Promise<never> {
  return new Promise((_, reject) => {
    if (!signal) return reject(new Error("the request was sent without a time limit"));
    if (signal.aborted) return reject(signal.reason);
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

/** OpenAlex takes the request and never answers. */
const silent = ((_input: unknown, init?: RequestInit) => untilAborted(init?.signal)) as typeof fetch;

/** OpenAlex answers, sends the start of the reply, and stops. */
const stalled = (async (_input: unknown, init?: RequestInit) => new Response(new ReadableStream({
  start(controller) {
    controller.enqueue(new TextEncoder().encode('{"results":['));
    untilAborted(init?.signal).catch(reason => controller.error(reason));
  },
}), { headers: { "content-type": "application/json" } })) as typeof fetch;

async function withFetch(replacement: typeof fetch, run: (client: Harness["client"]) => Promise<void>): Promise<void> {
  const h = await startHarness([]);
  // The harness puts the real fetch back when it closes
  globalThis.fetch = replacement;
  try {
    await run(h.client);
  } finally {
    await h.close();
  }
}

const LIMIT_REACHED = `OpenAlex did not answer within ${REQUEST_TIMEOUT_MS / 1000} seconds. Try again shortly.`;

for (const [what, replacement] of [["never answers", silent], ["stops halfway through a reply", stalled]] as const) {
  test(`when OpenAlex ${what}, a tool gives up and says so`, async t => {
    const asked = shortenLimits(t);
    await withFetch(replacement, async client => {
      const searched = await client.callTool({ name: "openalex_search_works", arguments: { query: "x" } });
      assert.equal(searched.isError, true);
      assert.equal(textOf(searched), `Error searching works: ${LIMIT_REACHED}`);
      const got = await client.callTool({ name: "openalex_get_work", arguments: { id: "W1" } });
      assert.equal(got.isError, true);
      assert.ok(textOf(got).includes(LIMIT_REACHED), textOf(got));
      // Not tried again: a second wait as long as the first would outlast the client
      assert.deepEqual(asked, [REQUEST_TIMEOUT_MS, REQUEST_TIMEOUT_MS]);
    });
  });

  test(`when OpenAlex ${what}, a posted request gives up too, and keeps a longer limit it asked for`, async t => {
    const asked = shortenLimits(t);
    await withFetch(replacement, async () => {
      await assert.rejects(openalexPost("query", {}), { name: "OpenAlexError", status: 0, message: LIMIT_REACHED });
      await assert.rejects(openalexPost("references/check", {}, { timeoutMs: REFERENCE_CHECK_TIMEOUT_MS }), {
        name: "OpenAlexError", status: 0,
        message: `OpenAlex did not answer within ${REFERENCE_CHECK_TIMEOUT_MS / 1000} seconds. Try again shortly.`,
      });
      assert.deepEqual(asked, [REQUEST_TIMEOUT_MS, REFERENCE_CHECK_TIMEOUT_MS]);
    });
  });
}

test("the server still answers after a request ran out of time", async t => {
  shortenLimits(t);
  const h = await startHarness([{ name: "search", match: get("/works"), reply: list([work(1)]) }]);
  const canned = globalThis.fetch;
  try {
    globalThis.fetch = silent;
    assert.equal((await h.client.callTool({ name: "openalex_search_works", arguments: { query: "x" } })).isError, true);
    globalThis.fetch = canned;
    const next = await h.client.callTool({ name: "openalex_search_works", arguments: { query: "x" } });
    assert.notEqual(next.isError, true);
    assert.match(textOf(next), /Example work 1/);
  } finally {
    await h.close();
  }
});
