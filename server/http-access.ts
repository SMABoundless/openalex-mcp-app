import type { RequestHandler } from "express";
import { localhostAllowedHostnames, localhostAllowedOrigins, validateHostHeader, validateOriginHeader } from "@modelcontextprotocol/server";
import { oauthConfig } from "./oauth.js";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1"]);

export interface HttpAccess {
  /** The address to listen on */
  host: string;
  /** True when only programs on this computer can connect */
  local: boolean;
  /** Set when the settings would leave the server open to anyone; it should not start */
  problem: string | null;
}

/**
 * Where the HTTP transport listens. Every search is charged to one person's
 * OpenAlex budget, so other computers can reach the server only when requests
 * must carry the shared secret or an OAuth token. Throws when the OAuth
 * settings are incomplete.
 */
export function httpAccess(env: NodeJS.ProcessEnv): HttpAccess {
  const guarded = Boolean(env.MCP_AUTH_TOKEN?.trim()) || oauthConfig(env) !== undefined;
  const host = env.HOST?.trim() || (guarded ? "0.0.0.0" : "127.0.0.1");
  const local = LOOPBACK.has(host);
  // Render sets RENDER on its servers. A server listening only to itself there
  // would look like a failed deployment with no reason given.
  const problem = !guarded && (!local || env.RENDER)
    ? "Other computers would be able to use this server, and your OpenAlex budget, without permission. " +
      "Set MCP_AUTH_TOKEN to a secret or configure OAuth. To serve this computer only, leave HOST unset."
    : null;
  return { host, local, problem };
}

/**
 * Refuses requests a web page or browser extension could send to a server on
 * this computer. The Host header gives away a DNS-rebinding page, which reaches
 * this computer under its own name; the Origin header gives away any other.
 * Programs that are not browsers send no Origin, and pages served from this
 * computer (the MCP Inspector, for one) are allowed.
 */
export const localRequestsOnly: RequestHandler = (req, res, next) => {
  const host = validateHostHeader(req.headers.host, localhostAllowedHostnames());
  const origin = validateOriginHeader(req.headers.origin, localhostAllowedOrigins());
  if (host.ok && origin.ok) return next();
  res.status(403).json({
    jsonrpc: "2.0",
    error: { code: -32000, message: "This server answers only requests from this computer." },
    id: null,
  });
};
