// The AI assistant of the long task page: chat, preview, confirmation and its settings window.
const test = require("node:test");
const assert = require("node:assert/strict");
const { longTask, openLongTasksPage } = require("./helpers/pages");

const PROFILES = [
  { id: "p1", label: "配置一", baseUrl: "https://a.test/v1", model: "m1" },
  { id: "p2", label: "配置二", baseUrl: "https://b.test/v1", model: "m2" },
];
const config = (fields = {}) => ({ mode: "api", api: { baseUrl: "https://a.test/v1", model: "m1" }, apiProfiles: PROFILES, activeApiProfileId: "p1", systemPrompt: "偏好", ...fields });
const messages = (page) => page.$$(".long-ai-message").map((node) => [node.className.split(" ")[1], node.textContent]);
const ask = async (page, text) => { await page.type("#long-ai-input", text); await page.submit("#long-ai-form"); };

test("a request is previewed and only applied after confirmation", async () => {
  const operations = [{ action: "create", id: "", task: { title: "<b>论文</b>" } }, { action: "delete", id: "a", task: null }, { action: "update", id: "gone", task: null }];
  let answer = false;
  const page = await openLongTasksPage({ tasks: [longTask("a")], replies: { chatWithLongTasks: () => ({ operations }), confirm: () => answer } });
  await page.click("#long-ai-toggle");
  assert.equal(page.document.activeElement, page.$("#long-ai-input"));
  await ask(page, "  帮我安排  ");
  assert.deepEqual(page.callsTo("chatWithLongTasks"), [[{ message: "帮我安排", history: [] }]]);
  assert.deepEqual(messages(page), [["user", "帮我安排"], ["assistant", "已生成 3 项待确认变更。"]]);
  assert.deepEqual(page.$$(".operation-item").map((node) => node.textContent), ["新增 · <b>论文</b>", "删除 · 任务a", "修改 · gone"]);
  await page.click("#apply-ops");
  assert.deepEqual(page.callsTo("confirm"), [["变更中包含删除操作，确认继续？"]]);
  assert.equal(page.callsTo("applyLongTaskOperations").length, 0);
  answer = true;
  await page.click("#apply-ops");
  assert.deepEqual(page.callsTo("applyLongTaskOperations"), [[operations]]);
  assert.equal(page.$("#long-ai-preview").hidden, true);
});

test("the assistant answers and asks in the language of the page", async () => {
  const operations = ["create", "update", "delete", "restore"].map((action) => ({ action, id: "a", task: { title: "x" } }));
  let result = { operations };
  const page = await openLongTasksPage({
    storage: { "deepstudy.language.v1": "en-US" },
    replies: { getAppPreferences: () => ({ language: "en-US" }), getLongTaskAiConfig: () => config({ api: { baseUrl: "", model: "" } }), chatWithLongTasks: () => { if (!result) throw new Error("offline"); return result; }, confirm: () => false },
  });
  assert.equal(page.text("#long-ai-config-summary"), "Not configured · API");
  await ask(page, "a");
  await page.click("#apply-ops");
  result = { operations, fallback: true, warning: "Local rules" };
  await ask(page, "b");
  result = null;
  await ask(page, "c");
  assert.deepEqual(messages(page).filter(([role]) => role === "assistant").map(([, text]) => text), [
    "4 change(s) are waiting for your confirmation.",
    "Local rules\n4 change(s) are waiting for your confirmation. Check the reminder times and quadrants before you confirm.",
    "Could not generate changes: offline",
  ]);
  assert.deepEqual(page.$$(".operation-item strong").map((node) => node.textContent), ["Add", "Change", "Delete", "Restore"]);
  assert.deepEqual([page.text("#discard-ops"), page.text("#apply-ops")], ["Discard", "Apply"]);
  assert.deepEqual(page.callsTo("confirm"), [["The changes include deletions. Continue?"]]);
});

test("discarding or starting a new chat drops the proposal", async () => {
  const page = await openLongTasksPage({ replies: { chatWithLongTasks: () => ({ operations: [{ action: "create", id: "", task: { title: "一" } }], fallback: true, warning: "本地识别" }) } });
  await ask(page, "一");
  assert.equal(messages(page)[1][1], "本地识别\n已生成 1 项待确认变更。请检查提醒时间和象限后再确认。");
  await page.click("#discard-ops");
  assert.equal(page.$("#long-ai-preview").hidden, true);
  await ask(page, "二");
  assert.deepEqual(page.callsTo("chatWithLongTasks")[1][0].history.map(({ role }) => role), ["user", "assistant"]);
  await page.click("#long-ai-new");
  assert.deepEqual([messages(page), page.$("#long-ai-preview").hidden], [[], true]);
  await ask(page, "三");
  assert.deepEqual(page.callsTo("chatWithLongTasks")[2][0].history, []);
  assert.equal(page.callsTo("applyLongTaskOperations").length, 0);
});

test("only the last six messages are sent, blank input is ignored and errors are shown", async () => {
  const page = await openLongTasksPage({ replies: { chatWithLongTasks: ({ message }) => { if (message === "坏") throw new Error("没有网络"); return { operations: [] }; } } });
  await ask(page, "   ");
  for (const text of ["1", "2", "3", "4", "坏"]) await ask(page, text);
  const calls = page.callsTo("chatWithLongTasks");
  assert.equal(calls.length, 5);
  assert.deepEqual(calls[4][0].history.filter(({ role }) => role === "user").map(({ content }) => content), ["2", "3", "4"]);
  assert.deepEqual(messages(page).at(-1), ["assistant", "无法生成变更：没有网络"]);
  assert.equal(page.$("#long-ai-send").disabled, false);
});

test("the settings button opens the shared settings of the main window", async () => {
  const page = await openLongTasksPage({ replies: { getLongTaskAiConfig: () => config() } });
  assert.equal(page.text("#long-ai-config-summary"), "m1 · API");
  await page.click("#long-ai-settings");
  assert.deepEqual(page.callsTo("openAppSettings"), [["long-ai"]]);
  assert.equal(page.$("#long-ai-settings-modal").hidden, true);
  await page.click("#long-free-api-tutorial");
  assert.equal(page.callsTo("openFreeApiTutorial").length, 1);
  const failed = await openLongTasksPage({ replies: { getLongTaskAiConfig: () => { throw new Error("读不到"); } } });
  assert.equal(failed.text("#long-ai-config-summary"), "读不到");
});

const openOwnSettings = async (replies) => {
  const page = await openLongTasksPage({ replies: { getLongTaskAiConfig: () => config(), ...replies }, missing: ["openAppSettings"] });
  await page.click("#long-ai-settings");
  return page;
};
const fields = (page) => ["profile", "label", "base-url", "model", "key"].map((name) => page.$(`#long-api-${name}`).value);

test("without the shared settings the page opens its own window", async () => {
  const page = await openOwnSettings({ saveLongTaskAiConfig: (input) => config({ api: { ...input.api } }) });
  assert.deepEqual(fields(page), ["p1", "配置一", "https://a.test/v1", "m1", ""]);
  assert.deepEqual([page.$("#long-api-key-row").hidden, page.$("#long-api-saved-hint").hidden, page.$("#long-api-delete").disabled], [true, false, false]);
  assert.equal(page.$("#long-system-prompt").value, "偏好");
  await page.choose("#long-api-profile", "p2");
  assert.deepEqual(fields(page), ["p2", "配置二", "https://b.test/v1", "m2", ""]);
  await page.type("#long-api-model", "m3");
  assert.deepEqual(fields(page), ["", "", "https://b.test/v1", "m3", ""]);
  assert.equal(page.text("#long-ai-settings-status"), "模型信息已修改，请输入 API Key 保存为新配置。");
  await page.type("#long-api-label", "新");
  await page.click("#long-ai-settings-save");
  assert.deepEqual(page.callsTo("saveLongTaskAiConfig"), [[{ mode: "api", api: { profileId: "", label: "新", baseUrl: "https://b.test/v1", model: "m3", apiKey: "", forceNewProfile: true }, systemPrompt: "偏好" }]]);
  assert.equal(page.text("#long-ai-config-summary"), "m3 · API");
  assert.equal(page.$("#long-ai-settings-status").className, "settings-status success");
  await page.advance(399);
  assert.equal(page.$("#long-ai-settings-modal").hidden, false);
  await page.advance(20);
  assert.equal(page.$("#long-ai-settings-modal").hidden, true);
  assert.equal(page.document.activeElement, page.$("#long-ai-settings"));
});

test("a new, preset or deleted profile fills the fields of the own settings window", async () => {
  const page = await openOwnSettings({ deleteLongTaskApiProfile: () => config({ apiProfiles: [], activeApiProfileId: "", api: { baseUrl: "https://rest.test", model: "x" } }) });
  await page.click("#long-api-new");
  assert.deepEqual(fields(page), ["", "", "", "", ""]);
  assert.equal(page.document.activeElement, page.$("#long-api-label"));
  const preset = page.$$("#long-api-model-preset optgroup option")[0];
  await page.choose("#long-api-model-preset", preset.value);
  assert.notEqual(page.$("#long-api-base-url").value, "");
  assert.match(page.text("#long-ai-settings-status"), /^已选择 /);
  await page.choose("#long-api-profile", "p1");
  await page.click("#long-api-delete");
  assert.deepEqual([page.callsTo("confirm"), page.callsTo("deleteLongTaskApiProfile")], [[['删除已保存的 API 配置"配置一"？']], [["p1"]]]);
  assert.deepEqual(fields(page), ["", "", "https://rest.test", "x", ""]);
  assert.equal(page.text("#long-ai-settings-status"), "API 配置已删除。");
  assert.equal(page.$("#long-api-delete").disabled, true);
});
