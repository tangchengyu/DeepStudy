// Before a build, only programs started from this project's own build folders may be stopped.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { isBuildLeftover } = require("../scripts/build-leftovers");

const root = path.resolve("project", "deepstudy-vue");
const inProject = (...parts) => ({ Id: 1, Path: path.join(root, ...parts) });

test("programs running from dist/ and the project's packer are leftovers", () => {
  assert.equal(isBuildLeftover(inProject("dist", "win-unpacked", "DeepStudy.exe"), root), true);
  assert.equal(isBuildLeftover(inProject("node_modules", "7zip-bin", "win", "x64", "7za.exe"), root), true);
});

test("the installed app and other programs are left alone", () => {
  assert.equal(isBuildLeftover({ Id: 2, Path: path.resolve("apps", "deepstudy", "DeepStudy.exe") }, root), false);
  assert.equal(isBuildLeftover({ Id: 3, Path: path.resolve("tools", "7za.exe") }, root), false);
  assert.equal(isBuildLeftover({ Id: 4, Path: `${root}-copy${path.sep}dist${path.sep}DeepStudy.exe` }, root), false);
  assert.equal(isBuildLeftover(inProject("dist-old", "DeepStudy.exe"), root), false);
  assert.equal(isBuildLeftover(inProject("node_modules", "electron", "dist", "electron.exe"), root), false);
  assert.equal(isBuildLeftover({ Id: 5, Path: null }, root), false);
});
