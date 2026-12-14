import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import express from "express";
import { generateKeyPair, SignJWT } from "jose";
import { installAuth, oauthConfig } from "../server/oauth.js";

const resource = "https://mcp.example.org/mcp";
const issuer = "https://login.example.org/";
const env = {
  MCP_OAUTH_RESOURCE: resource,
  MCP_OAUTH_ISSUER: issuer,
  MCP_OAUTH_JWKS_URI: issuer + ".well-known/jwks.json",
  MCP_OAUTH_SUBJECTS: "one, two",
};

test("partial or insecure OAuth settings fail at startup", () => {
  assert.equal(oauthConfig({}), undefined);
  for (const name of Object.keys(env)) {
    assert.throws(() => oauthConfig({ ...env, [name]: "" }));
  }
  assert.throws(() => oauthConfig({ ...env, MCP_OAUTH_RESOURCE: "https://example.org/" }));
  assert.throws(() => oauthConfig({ ...env, MCP_OAUTH_ISSUER: "http://example.org/" }));
  assert.throws(() => oauthConfig({ ...env, MCP_OAUTH_JWKS_URI: "https://user:pass@example.org" }));
  assert.throws(() => oauthConfig({ ...env, MCP_OAUTH_SUBJECTS: " , " }));
});

test("HTTP discovery, token checks and legacy access", async t => {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const app = express();
  const config = installAuth(app, env, async () => publicKey);
  const ok = (_req: express.Request, res: express.Response) => res.sendStatus(200);
  app.post("/mcp", config, ok);
  const mixed = express();
  mixed.post("/", installAuth(mixed, { ...env, MCP_AUTH_TOKEN: "old" }, async () => publicKey), ok);
  app.use("/mixed", mixed);
  app.post("/open", installAuth(app, {}), ok);
  app.post("/legacy", installAuth(app, { MCP_AUTH_TOKEN: "old" }), ok);
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const base = "http://127.0.0.1:" + addr.port;
  const post = (path: string, token?: string) => fetch(base + path, {
    method: "POST", headers: token ? { Authorization: "Bearer " + token } : {},
  });
  const metadata = "/.well-known/oauth-protected-resource";
  for (const path of [metadata, metadata + "/mcp"]) {
    assert.deepEqual(await (await fetch(base + path)).json(), {
      resource, authorization_servers: [issuer], scopes_supported: ["openalex:read"],
      bearer_methods_supported: ["header"],
    });
  }
  const denied = await post("/mcp");
  assert.equal(denied.status, 401);
  assert.equal(denied.headers.get("www-authenticate"),
    'Bearer resource_metadata="https://mcp.example.org' + metadata + '", scope="openalex:read"');
  const sign = (overrides = {}, key = privateKey) => new SignJWT({
    iss: issuer, aud: resource, sub: "two", scope: "other openalex:read",
    exp: Math.floor(Date.now() / 1000) + 300, ...overrides,
  }).setProtectedHeader({ alg: "RS256" }).sign(key);
  for (const claims of [{ exp: 1 }, { exp: undefined }, { iss: "wrong" }, { aud: "wrong" }, { nbf: 4102444800 }]) {
    assert.equal((await post("/mcp", await sign(claims))).status, 401);
  }
  assert.equal((await post("/mcp", await sign({}, (await generateKeyPair("RS256")).privateKey))).status, 401);
  assert.equal((await post("/mcp", await sign({ sub: "other" }))).status, 403);
  const insufficient = await post("/mcp", await sign({ scope: "openalex:reader" }));
  assert.equal(insufficient.status, 403);
  assert.match(insufficient.headers.get("www-authenticate")!, /insufficient_scope/);
  const jwt = await sign();
  assert.equal((await post("/mcp", jwt)).status, 200);
  assert.equal((await post("/mcp?key=old")).status, 401);
  assert.equal((await post("/mixed", jwt)).status, 200);
  assert.equal((await post("/mixed", "old")).status, 200);
  assert.equal((await post("/mixed?key=old")).status, 200);
  assert.equal((await post("/mixed", "bad")).status, 401);
  assert.equal((await post("/legacy")).status, 401);
  assert.equal((await post("/legacy", "old")).status, 200);
  assert.equal((await post("/open")).status, 200);
});
