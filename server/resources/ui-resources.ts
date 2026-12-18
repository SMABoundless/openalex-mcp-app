import fs from "node:fs/promises";
import path from "node:path";
import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppResource, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { viewSettings, withViewSettings } from "../services/view-settings.js";

const UI_DIR = path.join(import.meta.dirname, "..", "..", "ui");

/** Every view, by file name. Each belongs to the tool of the same name. */
export const UI_FILES = [
  "search-works", "get-work", "get-citations", "get-references",
  "search-authors", "get-author", "get-author-works",
  "search-institutions", "get-institution", "get-institution-works",
  "search-sources", "get-source", "search-topics", "search-funders", "group-works",
  "get-related-works", "get-topic", "get-funder", "search-publishers", "get-publisher",
  "analyze-works", "resolve-references", "get-reviews", "query",
  "find-keywords", "keyword-search", "snowball-works", "export-works", "read-docs",
];

/**
 * Views with enough in them to be worth the whole window. Each has an Expand
 * button (its AppShell is marked expandable), and its resource tells the host
 * it can be shown inline or in fullscreen.
 */
export const EXPANDABLE_VIEWS = ["analyze-works", "group-works", "snowball-works"];
const EXPANDABLE_MODES: ("inline" | "fullscreen")[] = ["inline", "fullscreen"];

export function registerAllUiResources(server: McpServer): void {
  const { start } = viewSettings();
  for (const name of UI_FILES) {
    const uri = `ui://openalex/${name}.html`;
    const modes = EXPANDABLE_VIEWS.includes(name) ? { availableDisplayModes: EXPANDABLE_MODES } : {};
    // The modes go on the list entry and on the page itself, the two places a host may read them
    registerAppResource(server, `OpenAlex ${name}`, uri, EXPANDABLE_VIEWS.includes(name) ? { _meta: { ui: modes } } : {}, async () => {
      const html = await fs.readFile(path.join(UI_DIR, `${name}.html`), "utf-8");
      return {
        contents: [{
          uri,
          mimeType: RESOURCE_MIME_TYPE,
          // The page carries the installation's choice of folded or open views
          text: withViewSettings(html, start),
          // Views run in a sandboxed frame. Without this permission the copy
          // buttons' clipboard writes silently do nothing.
          _meta: { ui: { permissions: { clipboardWrite: {} }, ...modes } },
        }],
      };
    });
  }
}
