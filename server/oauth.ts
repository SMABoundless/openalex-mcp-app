import type { Express, RequestHandler } from "express";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { isAuthorized } from "./auth.js";

const scope = "openalex:read";
const metadataPath = "/.well-known/oauth-protected-resource";

function httpsUrl(name: string, value: string): URL {
  const url = URL.parse(value);
  if (!url || url.protocol !== "https:" || url.username || url.password ||
      value.includes("?") || value.includes("#") || /\s/.test(value)) {
    throw new Error(`${name} must be an HTTPS URL without credentials, query or fragment`);
  }
  return url;
}

/** All-or-nothing configuration. Never infer the audience or issuer from a request. */
export function oauthConfig(env: NodeJS.ProcessEnv) {
  const names = ["MCP_OAUTH_RESOURCE", "MCP_OAUTH_ISSUER", "MCP_OAUTH_JWKS_URI", "MCP_OAUTH_SUBJECTS"];
  if (!names.some(name => env[name] !== undefined)) return undefined;
  const [resource, issuer, jwks, subjects] = names.map(name => {
    const value = env[name]?.trim();
    if (!value) throw new Error(`Missing ${name} for OAuth`);
    return value;
  });
  const url = httpsUrl(names[0], resource);
  if (resource !== url.origin + "/mcp") throw new Error("MCP_OAUTH_RESOURCE must be https://<host>/mcp");
  httpsUrl(names[1], issuer);
  const allowed = new Set(subjects.split(",").map(s => s.trim()).filter(Boolean));
  if (!allowed.size) throw new Error("MCP_OAUTH_SUBJECTS must list approved subject IDs");
  return { resource, issuer, allowed, jwks: httpsUrl(names[2], jwks), metadata: url.origin + metadataPath };
}

/** Protect the entire HTTP transport, including initialize and tools/list. */
export function installAuth(app: Express, env: NodeJS.ProcessEnv, keys?: JWTVerifyGetKey): RequestHandler {
  const secret = env.MCP_AUTH_TOKEN?.trim();
  const config = oauthConfig(env);
  const getKey = config && (keys ?? createRemoteJWKSet(config.jwks));
  if (config) {
    app.get([metadataPath, metadataPath + "/mcp"], (_req, res) => {
      res.json({
        resource: config.resource,
        authorization_servers: [config.issuer],
        scopes_supported: [scope],
        bearer_methods_supported: ["header"],
      });
    });
  }

  return async (req, res, next) => {
    const header = req.headers.authorization;
    if ((!config && !secret) || (secret && isAuthorized(header, req.query.key, secret))) {
      return next();
    }

    const token = header?.match(/^Bearer\s+(\S+)$/i)?.[1];
    let challenge = "Bearer";
    if (config && getKey) {
      challenge += ` resource_metadata="${config.metadata}", scope="${scope}"`;
      if (token) {
        try {
          const { payload } = await jwtVerify(token, getKey, {
            issuer: config.issuer,
            audience: config.resource,
            algorithms: ["RS256", "ES256"],
            requiredClaims: ["exp", "sub"],
          });
          if (!payload.sub || !config.allowed.has(payload.sub)) {
            res.status(403).json({ error: "access_denied" });
            return;
          }
          if (typeof payload.scope !== "string" || !payload.scope.split(" ").includes(scope)) {
            res.status(403).set("WWW-Authenticate", challenge + ', error="insufficient_scope"')
              .json({ error: "insufficient_scope" });
            return;
          }
          return next();
        } catch {
          // Never log a token or send verification details to the caller.
          challenge += ', error="invalid_token"';
        }
      }
    }
    res.status(401).set("WWW-Authenticate", challenge).json({
      jsonrpc: "2.0",
      error: { code: -32001, message: "Unauthorized: valid credentials required." },
      id: null,
    });
  };
}
