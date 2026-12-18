import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { EXPANDABLE_MODES, INLINE, expandWords, otherMode, showsExpand, withContext } from "../ui/shared/utils/display-mode.js";
import { EXPANDABLE_VIEWS } from "../server/resources/ui-resources.js";

test("the host's context says whether a view can expand and whether it has", () => {
  assert.deepEqual(withContext(INLINE, { displayMode: "inline", availableDisplayModes: ["inline", "fullscreen"] }), { expanded: false, offered: true });
  assert.deepEqual(withContext(INLINE, { displayMode: "fullscreen", availableDisplayModes: ["inline", "fullscreen"] }), { expanded: true, offered: true });
  assert.deepEqual(withContext(INLINE, { displayMode: "inline", availableDisplayModes: ["inline"] }), { expanded: false, offered: false });
  // A host that says nothing about display offers nothing
  assert.deepEqual(withContext(INLINE, {}), INLINE);
  assert.deepEqual(withContext(INLINE, undefined), INLINE);
});

test("a change that leaves something out keeps what was known", () => {
  const offered = { expanded: false, offered: true };
  assert.deepEqual(withContext(offered, { displayMode: "fullscreen" }), { expanded: true, offered: true });
  assert.deepEqual(withContext({ expanded: true, offered: true }, { displayMode: "inline" }), offered);
  assert.deepEqual(withContext(offered, { availableDisplayModes: ["inline"] }), { expanded: false, offered: false });
  // Picture-in-picture is not the whole window
  assert.deepEqual(withContext({ expanded: true, offered: true }, { displayMode: "pip" }), offered);
});

test("the button appears only on an expandable view, where the host can expand it", () => {
  assert.equal(showsExpand(true, { expanded: false, offered: true }), true);
  assert.equal(showsExpand(true, { expanded: false, offered: false }), false);
  assert.equal(showsExpand(false, { expanded: false, offered: true }), false);
  // An expanded view always shows the way back
  assert.equal(showsExpand(true, { expanded: true, offered: false }), true);
});

test("the button asks for the other mode and says so", () => {
  assert.equal(otherMode({ expanded: false, offered: true }), "fullscreen");
  assert.equal(otherMode({ expanded: true, offered: true }), "inline");
  assert.equal(expandWords({ expanded: false, offered: true }).label, "Expand");
  assert.equal(expandWords({ expanded: true, offered: true }).label, "Exit full view");
  assert.deepEqual(EXPANDABLE_MODES, ["inline", "fullscreen"]);
});

test("the views the server calls expandable are the views with the button", () => {
  // The server declares the modes on a view's resource and the view shows the
  // button; the two lists live on either side of the build, so they are compared here
  const ui = join(import.meta.dirname, "..", "ui");
  const marked = readdirSync(ui)
    .filter((file) => file.endsWith(".tsx"))
    .filter((file) => /<AppShell[^\n]*\sexpandable[\s>]/.test(readFileSync(join(ui, file), "utf8")))
    .map((file) => file.replace(/\.tsx$/, ""));
  assert.deepEqual(marked.sort(), [...EXPANDABLE_VIEWS].sort());
});
