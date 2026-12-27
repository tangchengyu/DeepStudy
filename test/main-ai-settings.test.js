const test = require("node:test");
const assert = require("node:assert/strict");
const { startMainProcess } = require("./helpers/main-process");

const seal = (text) => Buffer.from(`sealed:${text}`).toString("base64");
const ZH_DAILY = "请根据我的表达习惯，把目标拆成清晰、短小、可执行的今日任务。如果我没有明确给出足够的高优先级任务，可以按我的默认偏好补充：[PRIORITY] 读书、[PRIORITY] 运动；我可以在设置里改掉这两个默认偏好。";
const ZH_LONG = "请帮我维护长期任务，任务名称和备注保持简洁，优先尊重我明确给出的信息。";
const profile = (id, overrides = {}) => ({ id, label: id, baseUrl: "https://a.example/v1", model: `m-${id}`, apiKeyEncrypted: seal(`key-${id}`), ...overrides });

test("a fresh profile reports default AI settings without touching the keychain", async (t) => {
  const h = await startMainProcess(t);
  h.take();
  assert.deepEqual(await h.invoke("planner:get-config"), {
    mode: "api", systemPrompt: ZH_DAILY,
    api: { baseUrl: "https://openrouter.ai/api/v1", model: "", hasApiKey: false },
    apiProfiles: [], activeApiProfileId: "",
  });
  assert.equal((await h.invoke("long-tasks:get-config")).systemPrompt, ZH_LONG);
  await h.invoke("app:save-preferences", { language: "en-US" });
  assert.match((await h.invoke("planner:get-config")).systemPrompt, /^Turn my goals into .*\[PRIORITY\] Exercise/);
  assert.match((await h.invoke("long-tasks:get-config")).systemPrompt, /^Help me maintain long-term tasks/);
  assert.deepEqual(h.take("encrypt", "decrypt"), []);
});

test("reading settings never decrypts and never exposes the stored key", async (t) => {
  const h = await startMainProcess(t, { files: { "planner-settings.json": { apiProfiles: [profile("one")], activeApiProfileId: "one" } } });
  h.take();
  const config = await h.invoke("planner:get-config");
  assert.deepEqual(config.api, { baseUrl: "https://a.example/v1", model: "m-one", hasApiKey: true });
  assert.deepEqual(config.apiProfiles, [{ id: "one", label: "one", baseUrl: "https://a.example/v1", model: "m-one" }]);
  assert.equal(JSON.stringify(config).includes("key-one"), false);
  assert.deepEqual(h.take("decrypt"), []);
});

test("settings from before API profiles existed appear as one legacy profile", async (t) => {
  const h = await startMainProcess(t, { files: { "planner-settings.json": { api: { baseUrl: "https://old.example/v1", model: "old" }, apiKeyEncrypted: seal("old-key"), systemPrompt: "请根据我的表达习惯，把目标拆成清晰、短小、可执行的今日任务。" } } });
  const config = await h.invoke("planner:get-config");
  assert.deepEqual(config.apiProfiles, [{ id: "legacy-api", label: "old", baseUrl: "https://old.example/v1", model: "old" }]);
  assert.equal(config.activeApiProfileId, "legacy-api");
  assert.equal(config.systemPrompt, ZH_DAILY, "the legacy default prompt is replaced by the current default");
  // Without its own file, the long-task scope falls back to the planner file.
  assert.equal((await h.invoke("long-tasks:get-config")).activeApiProfileId, "legacy-api");
});

test("saving encrypts the key and shares the profile with the other AI scope", async (t) => {
  const h = await startMainProcess(t);
  const saved = await h.invoke("planner:save-config", { systemPrompt: "每个任务都要有动词开头，并保持简短。", api: { label: "主力", baseUrl: "https://a.example/v1///", model: " gpt ", apiKey: " secret " } });
  assert.equal(saved.api.baseUrl, "https://a.example/v1");
  assert.equal(saved.api.model, "gpt");
  assert.equal(saved.api.hasApiKey, true);
  const [stored] = h.readJson("planner-settings.json").apiProfiles;
  assert.deepEqual(stored, { id: saved.activeApiProfileId, label: "主力", baseUrl: "https://a.example/v1", model: "gpt", apiKeyEncrypted: seal("secret") });
  assert.deepEqual(Object.keys(h.readJson("planner-settings.json")), ["mode", "systemPrompt", "api", "activeApiProfileId", "apiProfiles"]);
  const other = h.readJson("long-task-ai-settings.json");
  assert.deepEqual(other.apiProfiles, [stored]);
  // The missing long-task file is read through the planner file that was written just before.
  assert.equal(other.activeApiProfileId, saved.activeApiProfileId);
  assert.equal(other.systemPrompt, "每个任务都要有动词开头，并保持简短。");

  const second = await h.invoke("long-tasks:save-config", { api: { label: "备用", baseUrl: "https://b.example/v1", model: "other", apiKey: "k2", forceNewProfile: true } });
  assert.equal(second.apiProfiles.length, 2);
  assert.equal(h.readJson("planner-settings.json").apiProfiles.length, 2);
  assert.equal(h.readJson("planner-settings.json").activeApiProfileId, saved.activeApiProfileId, "the other scope keeps its own active profile");
});

test("saving with a known profile reuses its stored key", async (t) => {
  const h = await startMainProcess(t, { files: { "planner-settings.json": { apiProfiles: [profile("one")], activeApiProfileId: "one" } } });
  const saved = await h.invoke("planner:save-config", { api: { profileId: "one", model: "newer" } });
  assert.equal(saved.api.model, "newer");
  assert.equal(h.readJson("planner-settings.json").apiProfiles.at(-1).apiKeyEncrypted, seal("key-one"));
});

test("invalid settings are rejected before anything is written", async (t) => {
  let available = true;
  const h = await startMainProcess(t, { encryptionAvailable: () => available });
  const base = { baseUrl: "https://a.example", model: "m", apiKey: "k" };
  await assert.rejects(h.invoke("planner:save-config", { api: { ...base, apiKey: "" } }), { message: "API 模式需要模型名称和 API Key。" });
  await assert.rejects(h.invoke("planner:save-config", { api: { ...base, model: "" } }), { message: "API 模式需要模型名称和 API Key。" });
  await assert.rejects(h.invoke("planner:save-config", { api: { ...base, baseUrl: "ftp://a.example" } }), { message: "服务地址必须以 http:// 或 https:// 开头。" });
  for (const baseUrl of ["api.example/v1", "a.example:8080", "https://"]) {
    await assert.rejects(h.invoke("planner:save-config", { api: { ...base, baseUrl } }), { message: /^服务地址/ });
  }
  await assert.rejects(h.invoke("app:test-api-config", { ...base, baseUrl: "api.example/v1" }), { message: "服务地址格式不正确，请填写以 http:// 或 https:// 开头的完整地址。" });
  available = false;
  await assert.rejects(h.invoke("planner:save-config", { api: base }), { message: "当前系统无法安全保存 API Key。" });
  assert.equal(h.exists("planner-settings.json"), false);
  assert.equal(h.exists("long-task-ai-settings.json"), false);
});

test("internal prompt rules are stripped from user prompts per scope", async (t) => {
  const h = await startMainProcess(t, { files: { "planner-settings.json": { apiProfiles: [profile("one")], activeApiProfileId: "one" } } });
  const api = { profileId: "one" };
  assert.equal((await h.invoke("planner:save-config", { api, systemPrompt: "Use PLAN_ITEMS now\n  保持任务名称简短清楚。 \n\nPriority means x" })).systemPrompt, "保持任务名称简短清楚。");
  assert.equal((await h.invoke("planner:save-config", { api, systemPrompt: "太短" })).systemPrompt, ZH_DAILY);
  assert.equal((await h.invoke("long-tasks:save-config", { api, systemPrompt: "Return JSON operations\n备注尽量不超过两句话。" })).systemPrompt, "备注尽量不超过两句话。");
});

test("deleting a profile removes it from both scopes and picks a new active one", async (t) => {
  const h = await startMainProcess(t, {
    files: {
      "planner-settings.json": { mode: "api", systemPrompt: "x", api: { baseUrl: "https://a.example/v1", model: "m-one" }, apiProfiles: [profile("one"), profile("two")], activeApiProfileId: "one" },
      "long-task-ai-settings.json": { mode: "api", api: { baseUrl: "https://a.example/v1", model: "m-one" }, apiProfiles: [profile("one"), profile("three")], activeApiProfileId: "one" },
    },
  });
  const result = await h.invoke("planner:delete-api-profile", " one ");
  assert.equal(result.apiProfiles.some(({ id }) => id === "one"), false);
  assert.equal(h.readJson("planner-settings.json").activeApiProfileId, result.activeApiProfileId);
  assert.deepEqual(h.readJson("long-task-ai-settings.json").apiProfiles.map(({ id }) => id), ["three"]);
  await h.invoke("long-tasks:delete-api-profile", "three");
  assert.deepEqual(h.readJson("planner-settings.json").apiProfiles.map(({ id }) => id), ["two"]);
  await assert.rejects(h.invoke("planner:delete-api-profile", ""), { message: "请选择要删除的 API 配置。" });
  await assert.rejects(h.invoke("planner:delete-api-profile", "nope"), { message: "未找到要删除的 API 配置。" });
});

test("a key that cannot be decrypted is treated as missing", async (t) => {
  const h = await startMainProcess(t, { files: { "planner-settings.json": { apiProfiles: [profile("one", { apiKeyEncrypted: Buffer.from("other machine").toString("base64") })], activeApiProfileId: "one" } } });
  await assert.rejects(h.invoke("app:test-api-config", { profileId: "one" }), { message: "请先填写 API Key。" });
});
