// Helpers for the reference checker's view.

import type { ResolvedReference } from "../../../server/output-types";

/**
 * The works the checker is confident about: those found or likely, each once,
 * in the order of the list. A "possible" match is left out, since it may be
 * the wrong work, and so are retracted, withdrawn and removed works, since a
 * reader exporting a checked list should add those on purpose.
 */
export function confidentWorkIds(results: ResolvedReference[]): string[] {
  const ids = new Set<string>();
  for (const r of results) {
    if (!r.work || r.is_retracted || r.is_withdrawn) continue;
    if (r.status === "matched" || r.status === "likely") ids.add(r.work.id);
  }
  return [...ids];
}
