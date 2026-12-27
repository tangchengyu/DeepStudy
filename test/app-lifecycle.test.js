const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createAppReadyRunner } = require("../renderer/app-lifecycle");
const { mainModule, rendererModule, wholeLongTaskPage, wholeMainPage, wholeMainProcess } = require("./helpers/source");

const root = path.join(__dirname, "..");
const appJs = fs.readFileSync(path.join(root, "renderer", "app.js"), "utf8");
const aiSettingsJs = rendererModule("features", "long-tasks", "ai-settings.js");
const appSettingsJs = rendererModule("features", "settings", "app-settings.js");
const longTasksJs = fs.readFileSync(path.join(root, "renderer", "long-tasks.js"), "utf8");
const windowsJs = mainModule("platform", "windows.js");
const aiPromptsJs = mainModule("services", "ai-prompts.js");
const aiClientJs = mainModule("services", "ai-client.js");
const longTaskAiJs = mainModule("services", "long-task-ai-service.js");

test("defers macOS window restoration until Electron is ready", async () => {
  let ready = false;
  let resolveReady;
  const readyPromise = new Promise((resolve) => { resolveReady = resolve; });
  const runWhenAppReady = createAppReadyRunner({
    isReady: () => ready,
    whenReady: () => readyPromise,
  });
  let windowCreated = false;

  const restoration = runWhenAppReady(() => { windowCreated = true; });
  await Promise.resolve();
  assert.equal(windowCreated, false);

  ready = true;
  resolveReady();
  await restoration;
  assert.equal(windowCreated, true);
});

test("runs window restoration on the next microtask after Electron is ready", async () => {
  const runWhenAppReady = createAppReadyRunner({
    isReady: () => true,
    whenReady: () => Promise.resolve(),
  });
  let restored = false;

  const restoration = runWhenAppReady(() => { restored = true; });
  assert.equal(restored, false);
  await restoration;
  assert.equal(restored, true);
});

test("initializes mode state before startup code can invoke switchMode", () => {
  const position = (source, text) => {
    assert.ok(source.includes(text), text);
    return source.indexOf(text);
  };
  const navigationJs = rendererModule("features", "navigation", "mode-navigation.js");
  assert.ok(
    position(navigationJs, 'let activeMode = "focus";') < position(navigationJs, "function switchMode(mode)"),
    "activeMode must be initialized before anything can call switchMode",
  );
  for (const user of ["const FocusMode =", "const DistractionModal =", "const RestMode =", "const FocusBall =", "setupWindowControls("]) {
    assert.ok(position(appJs, "createModeNavigation(") < position(appJs, user), `navigation must exist before ${user}`);
  }
});

test("window focus recovery preserves the user's always-on-top state", () => {
  assert.match(windowsJs, /const wasAlwaysOnTop = mainWindow\.isAlwaysOnTop\(\)/);
  assert.match(windowsJs, /setTimeout\(\(\) => \{\s*if \(!mainWindow \|\| mainWindow\.isDestroyed\(\)\) return;\s*mainWindow\.setAlwaysOnTop\(wasAlwaysOnTop/s);
});

test("planner network errors report the configured API base URL", () => {
  assert.match(aiClientJs, /modelNetworkError\(error,\s*settings\.api\.baseUrl\)/);
  assert.doesNotMatch(wholeMainProcess(), /modelNetworkError\(error,\s*api\.baseUrl\)/);
});

test("the API test path uses a dedicated Gemini-aware request", () => {
  assert.match(aiClientJs, /function testApiConfiguration\(input = \{\}\)/);
  assert.match(aiClientJs, /buildApiTestMessages/);
  assert.match(aiClientJs, /buildChatCompletionBody/);
  assert.match(aiClientJs, /function testApiConfiguration\(input = \{\}\)[\s\S]*max_tokens:\s*128/s);
  assert.doesNotMatch(wholeMainProcess(), /max_tokens:\s*16/);
  assert.match(aiClientJs, /reasoning_effort/);
  assert.match(aiClientJs, /gemini-3\.5-flash/);
});

test("long-task AI still has a structured request helper for the shared Gemini path", () => {
  assert.match(aiClientJs, /async function requestStructuredModel\(messages, signal, settingsOverride\)/);
  assert.match(longTaskAiJs, /requestStructuredModel\(messages, null, settings\)/);
  assert.match(aiClientJs, /buildChatCompletionBody\(messages, settings, \{\s*max_tokens:\s*700,\s*temperature:\s*0,\s*\}\)/s);
});

test("new API profiles clear stale fields before creating a blank config", () => {
  assert.match(appSettingsJs, /function startNewApiProfile\(\)[\s\S]*\$\("#api-base-url"\)\.value = ""/s);
  assert.match(appSettingsJs, /function startNewApiProfile\(\)[\s\S]*\$\("#api-model"\)\.value = ""/s);
  assert.match(appSettingsJs, /function startNewApiProfile\(\)[\s\S]*\$\("#api-model-preset"\)\.value = "custom"/s);
  assert.match(aiSettingsJs, /function startNewProfile\(\)[\s\S]*\$\("#long-api-base-url"\)\.value = ""/s);
  assert.match(aiSettingsJs, /function startNewProfile\(\)[\s\S]*\$\("#long-api-model"\)\.value = ""/s);
  assert.match(aiSettingsJs, /function startNewProfile\(\)[\s\S]*\$\("#long-api-model-preset"\)\.value = "custom"/s);
});

test("settings modals no longer close from backdrop clicks", () => {
  assert.doesNotMatch(wholeMainPage(), /modal\.addEventListener\("click", \(event\) => \{\s*if \(event\.target === modal\) close\(\);\s*\}\);/s);
  assert.doesNotMatch(wholeLongTaskPage(), /modal\.addEventListener\("click", \(event\) => \{ if \(event\.target === modal\) close\(\); \}\);/s);
});

test("default daily AI preference prompt owns optional reading and exercise suggestions", () => {
  assert.match(aiPromptsJs, /DEFAULT_DAILY_USER_PROMPT[\s\S]*读书[\s\S]*运动/);
  assert.match(appSettingsJs, /daily: "请根据我的表达习惯[\s\S]*读书[\s\S]*运动/);
  assert.match(aiPromptsJs, /LEGACY_DAILY_USER_PROMPTS/);
});
