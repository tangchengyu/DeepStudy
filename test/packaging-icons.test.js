const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const pkg = require("../package.json");
const mobilePkg = require("../deepstudy-app/package.json");
const packScript = fs.readFileSync(path.join(root, "scripts", "pack.js"), "utf8");
const androidBuildGradle = fs.readFileSync(path.join(root, "deepstudy-app", "android", "app", "build.gradle"), "utf8");
const androidMainActivity = fs.readFileSync(path.join(
  root, "deepstudy-app", "android", "app", "src", "main", "java", "com", "deepstudy", "focus", "MainActivity.java",
), "utf8");

function pngDimensions(filePath) {
  const data = fs.readFileSync(filePath);
  assert.equal(data.subarray(1, 4).toString("ascii"), "PNG");
  return [data.readUInt32BE(16), data.readUInt32BE(20)];
}

test("master desktop package uses the next public master version", () => {
  assert.equal(pkg.version, "1.2.55");
  assert.doesNotMatch(pkg.version, /local/i);
});

test("Android pilot package uses the same public version as the desktop app", () => {
  assert.equal(mobilePkg.version, pkg.version);
  assert.match(androidBuildGradle, new RegExp(`versionName "${pkg.version}"`));
  assert.match(androidBuildGradle, /versionCode 1255/);
});

test("Android WebView enables the storage and cookie capabilities required by Turnstile", () => {
  assert.match(androidMainActivity, /if \(bridge == null\) \{\s*return;\s*\}/);
  assert.match(androidMainActivity, /if \(webView == null\) \{\s*return;\s*\}/);
  assert.match(androidMainActivity, /setJavaScriptEnabled\(true\)/);
  assert.match(androidMainActivity, /setDomStorageEnabled\(true\)/);
  assert.match(androidMainActivity, /setAcceptCookie\(true\)/);
  assert.match(androidMainActivity, /setAcceptThirdPartyCookies\(webView, true\)/);
  assert.match(androidMainActivity, /setUserAgentString\(webSettings\.getUserAgentString\(\)\)/);
});

test("macOS releases build one signed universal DMG for Apple silicon and Intel", () => {
  assert.match(pkg.scripts["pack:mac"], /--mac dmg --universal\b/);
  assert.deepEqual(pkg.build.mac.target, [{ target: "dmg", arch: ["universal"] }]);
  assert.notEqual(pkg.build.mac.identity, null);
});

test("packaging uses the DeepStudy clock icon on macOS and Windows", () => {
  assert.equal(pkg.build.mac.icon, "build/deepstudy.icns");
  assert.equal(pkg.build.win.icon, "build/deepstudy.ico");

  const icns = fs.readFileSync(path.join(root, pkg.build.mac.icon));
  assert.equal(icns.subarray(0, 4).toString("ascii"), "icns");
});

test("packaging PNG icon names match their real dimensions", () => {
  for (const size of [16, 32, 48, 64, 128, 256, 512]) {
    assert.deepEqual(
      pngDimensions(path.join(root, "build", "icons", `${size}x${size}.png`)),
      [size, size],
    );
  }
});

test("pack script invokes electron-builder through node for paths with spaces", () => {
  assert.match(packScript, /require\.resolve\(['"]electron-builder\/out\/cli\/cli\.js['"]\)/);
  assert.match(packScript, /spawn\(process\.execPath,\s*\[builderCliPath,\s*\.\.\.args\]/);
  assert.doesNotMatch(packScript, /shell:\s*true/);
});
