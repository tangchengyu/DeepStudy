const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const PlannerUtils = require("../renderer/planner-utils");
const { rendererModule, sliceBetween } = require("./helpers/source");

const reflectionsJs = rendererModule("features", "reflections", "reflections.js");
const reloadFromStorageJs = [
  sliceBetween(reflectionsJs, "const todayEntry =", "function migrateLegacyAutoBlock()"),
  sliceBetween(reflectionsJs, "function reloadFromStorage()", "const selectedIds ="),
].join("\n");

test("background synchronization preserves an unsaved reflection draft", () => {
  const context = {
    items: [{ id: "today", date: "2026-09-20", content: "previous saved note" }],
    input: { value: "an unfinished local draft" }, editingId: null, shownId: "today", PlannerUtils, selectedIds: new Set(),
    KEYS: { reflections: "notes" }, todayKey: () => "2026-09-20", render() {},
    readJSON: () => [{ id: "today", date: "2026-09-20", content: "remote saved note" }],
  };
  vm.runInNewContext(`${reloadFromStorageJs}\nreloadFromStorage();`, context);
  assert.equal(context.input.value, "an unfinished local draft");
  assert.equal(context.items[0].content, "remote saved note");
});

test("background synchronization updates a reflection editor with no unsaved changes", () => {
  const context = {
    items: [{ id: "today", date: "2026-09-20", content: "previous saved note" }],
    input: { value: "previous saved note" }, editingId: null, shownId: "today", PlannerUtils, selectedIds: new Set(),
    KEYS: { reflections: "notes" }, todayKey: () => "2026-09-20", render() {},
    readJSON: () => [{ id: "today", date: "2026-09-20", content: "remote saved note" }],
  };
  vm.runInNewContext(`${reloadFromStorageJs}\nreloadFromStorage();`, context);
  assert.equal(context.input.value, "remote saved note");
});

test("desktop reflection history renders newest dates first", () => {
  const groupItemsByDate = sliceBetween(reflectionsJs, "function groupItemsByDate()", "function render()");
  assert.match(
    groupItemsByDate,
    /String\(b\.date \|\| ""\)\.localeCompare\(String\(a\.date \|\| ""\)\)/,
  );
  assert.doesNotMatch(
    groupItemsByDate,
    /\[\.\.\.items\]\.sort\(\(a, b\) => a\.date\.localeCompare\(b\.date\)/,
  );
});
