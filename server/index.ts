#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { NodeStreamableHTTPServerTransport } from "@modelcontextprotocol/node";
import express from "express";
import { installAuth } from "./oauth.js";
import cors from "cors";
import { createServer } from "./create-server.js";
import { MCP_AUTH_TOKEN } from "./auth.js";
import { describeFullTextConfig, fullTextConfig } from "./services/full-text.js";
import { viewSettings } from "./services/view-settings.js";

// ============================================
// Stdio transport (default, for Claude Desktop)
// ============================================

async function runStdio(): Promise<void> {
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("OpenAlex MCP App running on stdio");
}

// ============================================
// HTTP transport (for Render / remote deployment)
// ============================================

async function runHTTP(): Promise<void> {
  const app = express();
  app.use(cors());
  app.use(express.json());

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", server: "openalex-mcp-app" });
  });

  const authorize = installAuth(app, process.env);
  if (!MCP_AUTH_TOKEN && process.env.MCP_OAUTH_RESOURCE === undefined) {
    console.error("Warning: HTTP access is open. Set MCP_AUTH_TOKEN or configure OAuth to protect your OpenAlex budget.");
  }
  app.post("/mcp", authorize, async (req, res) => {
    const server = createServer();
    const transport = new NodeStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => transport.close());
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });

  const port = parseInt(process.env.PORT || "3000");
  app.listen(port, () => {
    console.error(`OpenAlex MCP App running on http://localhost:${port}/mcp`);
  });
}

// ============================================
// Entry point
// ============================================

const transport = process.env.TRANSPORT || "stdio";

if (!process.env.OPENALEX_API_KEY?.trim()) {
  console.error(
    "Warning: OPENALEX_API_KEY is not set. OpenAlex allows only a small number of " +
    "requests per day without a key. Get a free key at https://openalex.org/settings/api"
  );
}

// Where "Full text" links go. A setting that cannot be used is ignored, and said so here.
const fullText = fullTextConfig();
for (const warning of fullText.warnings) console.error(`Warning: ${warning}`);
if (fullText.mode !== "libkey" || fullText.libraryId) console.error(describeFullTextConfig(fullText));

// Whether views start folded or open
const views = viewSettings();
if (views.warning) console.error(`Warning: ${views.warning}`);

if (transport === "http") {
  runHTTP().catch(error => {
    console.error("Server error:", error);
    process.exit(1);
  });
} else {
  runStdio().catch(error => {
    console.error("Server error:", error);
    process.exit(1);
  });
}
