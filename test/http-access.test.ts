// Who can reach the HTTP transport: where it listens, and what it refuses.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { request } from "node:http";
import { createServer, type AddressInfo } from "node:net";
import { networkInterfaces } from "node:os";
import { test, type TestContext } from "node:test";
import { httpAccess } from "../server/http-access.js";

const SECRET = "a-long-enough-secret";
const OAUTH = {
  MCP_OAUTH_RESOURCE: "https://mcp.example.org/mcp",
  MCP_OAUTH_ISSUER: "https://login.example.org/",
  MCP_OAUTH_JWKS_URI: "https://login.example.org/jwks.json",
  MCP_OAUTH_SUBJECTS: "one",
};

test("without a secret or OAuth, only this computer is served", () => {
  assert.deepEqual(httpAccess({}), { host: "127.0.0.1", local: true, problem: null });
  assert.deepEqual(httpAccess({ MCP_AUTH_TOKEN: "  ", HOST: " " }), { host: "127.0.0.1", local: true, problem: null });
  assert.equal(httpAccess({ HOST: "::1" }).problem, null);
});

test("with a secret or OAuth, other computers are served unless HOST says otherwise", () => {
  for (const env of [{ MCP_AUTH_TOKEN: SECRET }, OAUTH]) {
    assert.deepEqual(httpAccess(env), { host: "0.0.0.0", local: false, problem: null });
    assert.equal(httpAccess({ ...env, RENDER: "true" }).problem, null);
    assert.deepEqual(httpAccess({ ...env, HOST: "localhost" }), { host: "localhost", local: true, problem: null });
  }
});

test("an address others can reach needs a secret or OAuth", () => {
  for (const env of [{ HOST: "0.0.0.0" }, { HOST: "::" }, { HOST: "192.168.1.5" }, { RENDER: "true" }]) {
    assert.match(httpAccess(env).problem ?? "", /MCP_AUTH_TOKEN/);
  }
  assert.throws(() => httpAccess({ MCP_OAUTH_ISSUER: OAUTH.MCP_OAUTH_ISSUER }), /Missing/);
});

async function freePort(): Promise<number> {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as AddressInfo;
  probe.close();
  await once(probe, "close");
  return port;
}

/** Starts the real entry point over HTTP and waits until it listens or exits. */
async function start(t: TestContext, env: Record<string, string>) {
  const port = await freePort();
  const child = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], {
    env: { PATH: process.env.PATH, TRANSPORT: "http", PORT: String(port), ...env },
    stdio: ["ignore", "ignore", "pipe"],
  });
  t.after(() => child.kill());
  let log = "";
  const code = await new Promise<number | null>(resolve => {
    child.stderr.on("data", chunk => {
      log += chunk;
      if (log.includes("running on")) resolve(null);
    });
    child.on("close", resolve);
  });
  return { port, log, code };
}

/** Lists the tools. node:http is used because fetch does not let a caller set Host. */
function listTools(port: number, headers: Record<string, string> = {}, address = "127.0.0.1"): Promise<number | string> {
  return new Promise(resolve => {
    const req = request({
      host: address, port, path: "/mcp", method: "POST", timeout: 5000,
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
    }, res => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("timeout", () => req.destroy(Object.assign(new Error("timeout"), { code: "TIMEOUT" })));
    req.on("error", (error: NodeJS.ErrnoException) => resolve(error.code ?? "error"));
    req.end(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }));
  });
}

/** This computer's address on its network, if it has one */
const lanAddress = Object.values(networkInterfaces()).flat().find(a => a && !a.internal && a.family === "IPv4")?.address;

test("the server for this computer refuses other names, web pages and other computers", async t => {
  const { port, log } = await start(t, {});
  assert.match(log, new RegExp(`http://127\\.0\\.0\\.1:${port}/mcp`));
  assert.equal(await listTools(port), 200);
  assert.equal(await listTools(port, { host: `localhost:${port}` }), 200);
  assert.equal(await listTools(port, { origin: "http://localhost:6274" }), 200);
  assert.equal(await listTools(port, { host: "evil.example" }), 403);
  assert.equal(await listTools(port, { origin: "https://evil.example" }), 403);
  assert.equal(await listTools(port, { origin: "chrome-extension://abcdefgh" }), 403);
  assert.equal(await listTools(port, { origin: "null" }), 403);
  if (lanAddress) assert.equal(await listTools(port, {}, lanAddress), "ECONNREFUSED");
});

test("the server for other computers asks for the secret", async t => {
  const { port } = await start(t, { MCP_AUTH_TOKEN: SECRET });
  const headers = { host: "mcp.example.org", origin: "https://client.example" };
  assert.equal(await listTools(port, headers), 401);
  assert.equal(await listTools(port, { ...headers, authorization: `Bearer ${SECRET}` }), 200);
  if (lanAddress) assert.equal(await listTools(port, {}, lanAddress), 401);
});

test("the server does not start open to other computers", async t => {
  const { code, log } = await start(t, { HOST: "0.0.0.0" });
  assert.equal(code, 1);
  assert.match(log, /Set MCP_AUTH_TOKEN/);
});
