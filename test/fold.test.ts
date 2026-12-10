import { test } from "node:test";
import assert from "node:assert/strict";
import { foldKey, startsOpen, withFold } from "../ui/shared/utils/fold-state.js";
import { viewSettings, withViewSettings } from "../server/services/view-settings.js";

test("views start folded unless the installation asks for open", () => {
  assert.deepEqual(viewSettings({}), { start: "folded", warning: null });
  assert.deepEqual(viewSettings({ VIEWS_START: " Open " }), { start: "open", warning: null });
  assert.deepEqual(viewSettings({ VIEWS_START: "folded" }), { start: "folded", warning: null });
});

test("a setting that cannot be used is ignored with a warning", () => {
  const s = viewSettings({ VIEWS_START: "collapsed" });
  assert.equal(s.start, "folded");
  assert.match(s.warning ?? "", /VIEWS_START is "collapsed"/);
});

test("the choice is written on the view's page, where the view reads it", () => {
  const html = withViewSettings('<!DOCTYPE html>\n<html lang="en"><head></head></html>', "open");
  assert.equal(html, '<!DOCTYPE html>\n<html data-views-start="open" lang="en"><head></head></html>');
});

test("the export view starts open whatever the setting; others follow it", () => {
  assert.equal(startsOpen("openalex_export_works", undefined), true);
  assert.equal(startsOpen("openalex_search_works", undefined), false);
  assert.equal(startsOpen("openalex_search_works", "folded"), false);
  assert.equal(startsOpen("openalex_search_works", "open"), true);
});

test("a view is only remembered when the host says which call made it", () => {
  assert.equal(foldKey("openalex_search_works", { query: "a" }, undefined), null);
  const a = foldKey("openalex_search_works", { query: "a" }, 7);
  assert.ok(a);
  assert.equal(a, foldKey("openalex_search_works", { query: "a" }, 7));
  assert.notEqual(a, foldKey("openalex_search_works", { query: "b" }, 7));
  assert.notEqual(a, foldKey("openalex_search_works", { query: "a" }, 8));
});

test("remembered choices keep the newest and drop the oldest past the limit", () => {
  let entries: Record<string, boolean> = {};
  for (const key of ["a", "b", "c"]) entries = withFold(entries, key, true, 2);
  assert.deepEqual(Object.keys(entries), ["b", "c"]);
  entries = withFold(entries, "b", false, 2);
  assert.deepEqual(entries, { c: true, b: false });
});
