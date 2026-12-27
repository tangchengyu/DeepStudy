const test = require("node:test");
const assert = require("node:assert/strict");
const { FakeEvent } = require("./helpers/fake-dom");
const { openIndexPage } = require("./helpers/pages");

const profile = (id, extra = {}) => ({ id, label: `配置 ${id}`, baseUrl: "https://one.test/v1", model: "model-one", ...extra });
const config = (profiles = [], activeApiProfileId = "") => ({
  mode: "api", api: { baseUrl: "https://one.test/v1", model: "model-one" }, apiProfiles: profiles, activeApiProfileId, systemPrompt: "我的偏好",
});
async function openSettings(options) {
  const page = await openIndexPage(options);
  await page.advance(50);
  await page.click("#app-settings-open");
  await page.advance(50);
  page.status = () => page.text("#planner-settings-status");
  return page;
}

test("settings open on the requested section and close with Escape only", async () => {
  const page = await openSettings();
  assert.equal(page.text("#planner-settings-title"), "常规与语言");
  await page.click('.settings-nav-item[data-settings-section="soul"]');
  assert.equal(page.text("#planner-settings-title"), "灵魂按摩间");
  assert.deepEqual(page.$$(".settings-section.active").map((node) => node.dataset.section), ["soul"]);
  await page.click("#planner-settings-modal");
  assert.equal(page.$("#planner-settings-modal").hidden, false);
  await page.key(page.document, { key: "Escape" });
  assert.equal(page.$("#planner-settings-modal").hidden, true);
  await page.emit("onOpenAppSettings", "long-ai");
  assert.equal(page.text("#planner-settings-title"), "长期任务 AI");
  assert.equal(page.$("#planner-settings-modal").hidden, false);
});

test("an API profile can be created, tested, changed and deleted", async () => {
  let profiles = [profile("p1")];
  const saved = [];
  const page = await openSettings({ replies: {
    getPlannerConfig: () => config(profiles, "p1"),
    getLongTaskAiConfig: () => config(profiles, "p1"),
    savePlannerConfig: (input) => { saved.push(input); profiles = [profile("p1"), profile("p2")]; return config(profiles, "p2"); },
    deletePlannerApiProfile: () => { profiles = [profile("p1")]; return config(profiles, "p1"); },
    testApiConfig: ({ model }) => { if (model === "bad") throw new Error("模型不存在"); return { message: "API 验证成功。" }; },
  } });
  assert.equal(page.$("#api-profile-name").value, "配置 p1");
  assert.equal(page.$("#api-saved-credential").hidden, false);
  assert.equal(page.$("#api-key-entry").hidden, true);

  await page.type("#api-model", "bad");
  assert.equal(page.$("#api-profile-select").value, "");
  assert.equal(page.status(), "模型信息已修改，请输入 API Key 保存为新配置。");
  await page.click("#api-test");
  assert.deepEqual([page.text("#app-alert-title"), page.text("#app-alert-message")], ["验证失败", "模型不存在"]);
  await page.click("#app-alert-ok");
  assert.equal(page.$("#app-alert-modal").hidden, true);

  await page.click("#api-profile-new");
  assert.deepEqual(["#api-profile-name", "#api-base-url", "#api-model", "#api-key"].map((id) => page.$(id).value), ["", "", "", ""]);
  assert.equal(page.document.activeElement.id, "api-profile-name");
  await page.type("#api-profile-name", "新配置");
  await page.type("#api-base-url", "https://two.test/v1");
  await page.type("#api-model", "model-two");
  await page.type("#api-key", "secret");
  await page.click("#planner-settings-save");
  assert.equal(page.status(), "API 配置已保存。");
  assert.deepEqual(structuredClone(saved[0]), {
    mode: "api", systemPrompt: "我的偏好",
    api: { profileId: "", label: "新配置", baseUrl: "https://two.test/v1", model: "model-two", apiKey: "secret", forceNewProfile: true },
  });
  assert.equal(page.$("#api-profile-select").value, "p2");
  await page.click("#api-profile-delete");
  assert.deepEqual(page.callsTo("confirm"), [['删除已保存的 API 配置"配置 p2"？']]);
  assert.deepEqual(page.callsTo("deletePlannerApiProfile"), [["p2"]]);
  assert.equal(page.status(), "API 配置已删除。");
  assert.equal(page.$("#api-profile-select").value, "p1");
});

test("daily and long-task AI settings are saved separately", async () => {
  const profiles = [profile("p1"), profile("p2", { model: "model-two" })];
  const page = await openSettings({ replies: {
    getPlannerConfig: () => config(profiles, "p1"), getLongTaskAiConfig: () => config(profiles, "p1"),
    savePlannerConfig: () => config(profiles, "p1"), saveLongTaskAiConfig: () => config(profiles, "p2"),
  } });
  await page.type("#planner-system-prompt", "每日");
  await page.click("#daily-ai-save");
  assert.equal(page.status(), "每日任务 AI 设置已保存。");
  await page.choose("#long-ai-profile-select-main", "p2");
  await page.type("#long-system-prompt-main", "长期");
  await page.click("#long-ai-save-main");
  assert.equal(page.status(), "长期任务 AI 设置已保存。");
  const [daily] = page.callsTo("savePlannerConfig")[0];
  const [long] = page.callsTo("saveLongTaskAiConfig")[0];
  assert.deepEqual([daily.api.profileId, daily.systemPrompt, daily.api.apiKey], ["p1", "每日", ""]);
  assert.deepEqual([long.api.profileId, long.api.model, long.systemPrompt], ["p2", "model-two", "长期"]);
});

test("a broken settings store disables the planner instead of breaking the page", async () => {
  const page = await openIndexPage({ replies: { getPlannerConfig: () => { throw new Error("配置损坏"); } } });
  await page.advance(50);
  assert.equal(page.text("#planner-config"), "配置损坏");
  assert.equal(page.$("#planner-send").disabled, true);
  assert.equal(page.text("#focus-timer"), "25:00");
});

test("updates are checked first and installed only when one is available", async () => {
  let update = { available: false, message: "已是最新" };
  const page = await openSettings({ replies: { checkForUpdates: () => update, installUpdate: () => ({ ...update, opened: true }) } });
  assert.equal(page.text("#app-update-current-version"), "0.0.0-test");
  await page.click("#app-update-check");
  assert.equal(page.text("#app-update-result"), "已是最新");
  assert.equal(page.$("#app-update-install").hidden, true);
  update = { available: true, latestVersion: "9.9.9", assetName: "Setup.exe" };
  await page.click("#app-update-check");
  assert.equal(page.status(), "发现新版本 9.9.9。");
  await page.click("#app-update-install");
  assert.equal(page.text("#app-update-result"), "安装包已打开，请按系统提示完成更新。");
});

test("changing the language redraws the page and swaps untouched default prompts", async () => {
  const page = await openSettings({
    storage: { "mytimer.dailyPlan.v1": { date: "2026-09-20", tasks: [] } },
    replies: { getPlannerConfig: () => ({ ...config(), systemPrompt: "" }), getLongTaskAiConfig: () => config(), saveAppPreferences: (next) => next },
  });
  await page.choose("#app-language-select", "en-US");
  assert.equal(page.rawStorage()["deepstudy.language.v1"], "en-US");
  assert.match(page.$("#planner-system-prompt").value, /^Turn my goals into clear/);
  assert.equal(page.$("#long-system-prompt-main").value, "我的偏好");
  assert.match(page.text("#time-audit"), /^Today · 24 Hours/);
  assert.match(page.text("#plan-date"), /September 20/);
  assert.notEqual(page.text("#focus-start"), "开始专注");
  assert.equal(page.$("#focus-timer").textContent, "25:00");
  await page.emit("onAppPreferencesChanged", { language: "zh-CN" });
  assert.equal(page.text("#focus-start"), "开始专注");
});

test("the volume label keeps following the slider after a language change", async () => {
  const page = await openSettings({ replies: { saveAppPreferences: (next) => next } });
  await page.choose("#app-language-select", "en-US");
  assert.match(page.text(".noise-volume-row label"), /^[A-Za-z ]+ 70%$/);
  await page.type("#noise-volume", "30");
  assert.equal(page.text("#volume-value"), "30%");
});

const CHINESE = /[\u4e00-\u9fff]/;
const ENGLISH = { storage: { "deepstudy.language.v1": "en-US" }, replies: { getAppPreferences: () => ({ language: "en-US" }), saveAppPreferences: (next) => next } };
const inEnglish = (options = {}) => ({ storage: { ...ENGLISH.storage, ...options.storage }, replies: { ...ENGLISH.replies, ...options.replies } });

test("the settings window is English in English, also after switching the language", async () => {
  const profile = { id: "p", label: "Work", baseUrl: "https://a.test/v1", model: "m" };
  const settings = () => ({ mode: "api", api: { baseUrl: "https://a.test/v1", model: "" }, apiProfiles: [profile], activeApiProfileId: "p", systemPrompt: "x" });
  let update = { available: true, latestVersion: "9.9.9", assetName: "" };
  const page = await openIndexPage(inEnglish({ replies: {
    getPlannerConfig: settings, getLongTaskAiConfig: settings, savePlannerConfig: settings, saveLongTaskAiConfig: settings, deletePlannerApiProfile: settings,
    testApiConfig: () => ({ ok: true, message: "OK" }), checkForUpdates: () => update, installUpdate: () => ({ ...update, opened: true }),
  } }));
  await page.advance(50);
  const seen = [];
  const look = () => {
    for (const selector of ["#planner-config", "#planner-settings-title", "#planner-settings-status", "#app-update-result", "#app-alert-title", "#soul-list", "#soul-save", "#soul-default-library-toggle"]) seen.push(page.text(selector));
    seen.push(page.$("#soul-default-library-toggle").title, ...page.$$("#planner-settings-modal .settings-nav-item, #planner-settings-modal h3, #app-update-check, #app-update-install").map((node) => node.textContent));
    seen.push(...page.$$("#api-profile-select option, #daily-ai-profile-select option, #long-ai-profile-select-main option, #api-model-preset > option").map((node) => node.textContent));
  };
  await page.click("#app-settings-open");
  look();
  for (const section of ["api", "daily-ai", "long-ai", "soul", "updates", "help"]) { await page.click(`[data-settings-section="${section}"]`); look(); }
  for (const button of ["#api-test", "#planner-settings-save", "#daily-ai-save", "#long-ai-save-main", "#app-update-check", "#app-update-install", "#api-profile-new", "#soul-default-library-toggle"]) { await page.click(button); look(); }
  update = { available: false };
  await page.click("#app-update-check"); look();
  await page.choose("#api-profile-select", "p"); look();
  await page.type("#api-model", "other"); look();
  await page.choose("#api-profile-select", "p");
  await page.click("#api-profile-delete"); look();
  page.$$(".soul-item button")[0].click(); look();
  assert.deepEqual([...new Set([...seen, ...page.callsTo("confirm").flat()].filter((text) => CHINESE.test(text)))].filter((text) => !text.includes(page.$("#soul-input").value)), []);

  await page.choose("#app-language-select", "zh-CN");
  assert.equal(page.text("#planner-config"), "未配置 · API 运行");
  assert.equal(page.text("#soul-default-library-toggle"), "取消默认的“好句库”");
  await page.choose("#app-language-select", "en-US");
  assert.equal(page.text("#planner-config"), "Not configured · API Ready");
  assert.doesNotMatch(page.text("#soul-default-library-toggle") + page.text("#soul-save"), CHINESE);
});

test("an enabled sentence library is still shown as enabled after a restart", async () => {
  const page = await openIndexPage({ storage: { "deepstudy.defaultSoulQuotes.enabled.v1": true } });
  await page.advance(50);
  assert.equal(page.text("#soul-default-library-toggle"), "取消默认的“好句库”");
});

test("planner, reflection and timer messages follow the language", async () => {
  let fail = false;
  const page = await openIndexPage(inEnglish({
    storage: { "mytimer.dailyReflection.v1": [{ id: "r", date: "2026-09-18", content: "good $& day", kind: "manual", updatedAt: 1 }] },
    replies: { chatWithPlanner: () => { if (fail) throw new Error("offline"); return { content: "PLAN_ITEMS:\n- Read" }; } },
  }));
  await page.advance(50);
  const ask = async (text) => { page.$("#planner-input").value = text; await page.submit("#planner-form"); await page.advance(0); return page.$$("#planner-messages .chat-message").at(-1).textContent; };
  assert.equal(await ask("a"), "Added 1 item(s) to Daily Plan.");
  fail = true;
  assert.equal(await ask("b"), "The AI model is not available: offline");

  const reflections = () => [page.text("#reflection-list"), page.text("#reflection-save"), page.text("#reflection-cancel")].join(" ");
  assert.doesNotMatch(reflections(), CHINESE);
  await page.click(".reflection-action.edit");
  assert.equal(page.text("#reflection-save"), "Update");
  await page.click("#reflection-cancel");
  await page.click("#reflection-delete-selected");
  await page.click("#reflection-export-selected");
  await page.click("#reflection-select-all");
  await page.click("#reflection-delete-selected");
  assert.doesNotMatch(reflections(), CHINESE);
  assert.doesNotMatch([...page.callsTo("alert"), ...page.callsTo("confirm")].flat().join(" "), CHINESE);
  assert.equal(page.callsTo("alert").length, 2);

  await page.click("#enter-gate");
  await page.click("#focus-start");
  assert.equal(page.text("#timer-sync-status"), "The focus timer has started.");
  for (const event of ["deepstudy:timer-offline", "deepstudy:timer-blocked"]) { await page.send(event); assert.match(page.text("#timer-sync-status"), /^[A-Z]/); }
});

test("white noise plays one track at a time and remembers volume and mute", async () => {
  const page = await openIndexPage({ storage: { "deepstudy.noiseVolume.v1": 0.4, "deepstudy.lastNoiseVolume.v1": 0.4 } });
  const muyu = page.$("#audio-muyu");
  const rain = page.$("#audio-rain");
  assert.deepEqual([page.text("#volume-value"), page.$("#noise-volume").value, muyu.volume], ["40%", "40", 0.4]);
  await page.click("#noise-menu-button");
  assert.equal(page.$("#noise-popover").hidden, false);
  assert.equal(page.$("#noise-popover").parentElement, page.document.body);
  const play = (index) => page.$$(".noise-track-play")[index].click();
  play(0); await page.settle();
  assert.equal(page.text("#noise-status"), "正在播放木鱼白噪音。");
  play(1); await page.settle();
  assert.deepEqual([muyu.paused, rain.paused], [true, false]);
  await page.click("#noise-mute-button");
  assert.deepEqual([rain.volume, page.stored("deepstudy.noiseVolume.v1"), page.stored("deepstudy.lastNoiseVolume.v1")], [0, 0, 0.4]);
  await page.click("#noise-mute-button");
  assert.equal(rain.volume, 0.4);
  page.$$(".audio-rate").at(-1).click();
  assert.equal(rain.playbackRate, Number(page.$$(".audio-rate").at(-1).dataset.rate));
  assert.notEqual(rain.playbackRate, 1);
  play(1); await page.settle();
  assert.equal(rain.paused, true);
  await page.click("body");
  assert.equal(page.$("#noise-popover").hidden, true);
});

test("custom noise is listed, added and deleted through the main process", async () => {
  const page = await openIndexPage({ replies: {
    listCustomNoise: () => [{ id: "n1", name: "海浪" }],
    addCustomNoise: ({ name }) => ({ id: "n2", name }),
  } });
  const names = () => page.$$(".noise-track-label").map((node) => node.textContent);
  assert.deepEqual(names(), ["木鱼白噪音", "雨声白噪音", "海浪"]);
  const drop = (file) => page.$("#noise-dropzone").dispatchEvent(new FakeEvent("drop", { bubbles: true, cancelable: true, dataTransfer: { files: [file] } }));
  drop({ name: "a.txt", type: "text/plain" });
  assert.equal(page.$("#noise-add-file").disabled, true);
  drop({ name: "风.mp3", type: "audio/mpeg", arrayBuffer: async () => new ArrayBuffer(2) });
  await page.click("#noise-add-file");
  assert.deepEqual(names(), ["木鱼白噪音", "雨声白噪音", "海浪", "风.mp3"]);
  await page.click(".noise-remove");
  assert.deepEqual(page.callsTo("deleteCustomNoise"), [["n1"]]);
  assert.deepEqual(names(), ["木鱼白噪音", "雨声白噪音", "风.mp3"]);
});

test("sentences can be added, edited and deleted, and the built-in library is optional", async () => {
  const page = await openIndexPage({ storage: { "deepstudy.soulQuotes.v1": ["  老  句子 "] } });
  assert.equal(page.text("#focus-quote-text"), "老 句子");
  page.$("#soul-input").value = "新句子";
  await page.submit("#soul-form");
  const sentences = () => page.stored("deepstudy.soulQuotes.v1").map(({ text }) => text);
  assert.deepEqual(sentences(), ["新句子", "老 句子"]);
  page.$$(".soul-item button").find((button) => button.textContent === "修改").click();
  assert.equal(page.text("#soul-save"), "保存修改");
  const edited = page.$("#soul-input").value;
  page.$("#soul-input").value = "改过的";
  await page.submit("#soul-form");
  assert.equal(sentences().includes(edited), false);
  page.$$(".soul-item button").find((button) => button.textContent === "删除").click();
  assert.equal(sentences().length, 1);
  await page.click("#soul-default-library-toggle");
  assert.equal(page.stored("deepstudy.defaultSoulQuotes.enabled.v1"), true);
  assert.equal(page.text("#soul-default-library-toggle"), "取消默认的“好句库”");
});

test("the gate, the mode tabs and the card view switch the visible page", async () => {
  const page = await openIndexPage();
  const mode = () => [page.$(".mode-tab.active").dataset.mode, page.$(".mode-panel.active").id];
  assert.deepEqual([page.$("#gate-view").hidden, page.$("#mode-shell").hidden, page.$("#app-settings-open").hidden], [false, true, false]);
  await page.click("#enter-gate");
  assert.deepEqual([page.$("#gate-view").hidden, page.$("#mode-shell").hidden, page.$("#app-settings-open").hidden], [true, false, true]);
  assert.deepEqual(page.stored("mytimer.gateEntered.v1"), { date: "2026-09-20", entered: true });
  assert.deepEqual(mode(), ["focus", "focus-mode"]);
  await page.click('.mode-tab[data-mode="habit"]');
  assert.deepEqual(mode(), ["habit", "habit-mode"]);

  await page.emit("onMinimizedChanged", true);
  assert.deepEqual(mode(), ["focus", "focus-mode"]);
  assert.equal(page.$(".mode-sticky-header").classList.contains("collapsed"), true);
  assert.equal(page.$("#auto-minimize").checked, true);
  await page.click('.mode-tab[data-mode="rest"]');
  await page.emit("onMinimizedChanged", true);
  assert.deepEqual(mode(), ["rest", "rest-mode"]);
  await page.emit("onMinimizedChanged", false);
  assert.equal(page.$(".mode-sticky-header").classList.contains("collapsed"), false);
  await page.click("#collapse-tabs");
  assert.equal(page.text("#collapse-tabs"), "▸");
  await page.click("#back-to-gate");
  assert.equal(page.$("#mode-shell").hidden, true);
  assert.deepEqual(page.stored("mytimer.gateEntered.v1"), {});
});

test("window buttons and reminders reach the main process", async () => {
  const page = await openIndexPage({ replies: { getAlwaysOnTop: () => true, toggleAlwaysOnTop: () => false } });
  assert.equal(page.$("#always-on-top").checked, true);
  await page.click("#always-on-top");
  assert.equal(page.$("#always-on-top").checked, false);
  await page.click("#auto-minimize");
  await page.click("#auto-minimize");
  assert.deepEqual([page.callsTo("autoMinimize").length, page.callsTo("autoRestore").length], [1, 1]);
  await page.click("#open-countdown");
  assert.deepEqual(page.callsTo("openTimerWindow"), [["countdown"]]);

  const alerted = () => page.$("#long-tasks-open").classList.contains("reminder-alert");
  await page.emit("onRemindersDue", []);
  assert.equal(alerted(), true);
  assert.deepEqual(page.audio, [880, 720, 880, 720, 880, 720]);
  await page.emit("onRemindersCleared");
  assert.equal(alerted(), false);
  await page.emit("onRemindersDue", []);
  await page.click("#long-tasks-open");
  assert.equal(alerted(), false);
  assert.deepEqual(page.calls.slice(-2).map(([name]) => name), ["acknowledgeReminders", "openLongTasks"]);
});

test("starting the page asks the main process in a fixed order", async () => {
  const page = await openIndexPage();
  await page.advance(50);
  assert.deepEqual(page.errors, []);
  assert.deepEqual(page.calls.map(([name]) => name), [
    "getAppPreferences", "getAppPreferences", "listCustomNoise", "listLongTasks", "getAlwaysOnTop", "syncStatus",
    "getPlannerConfig", "getLongTaskAiConfig", "getCurrentVersion",
  ]);
});
