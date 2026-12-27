const test = require("node:test");
const assert = require("node:assert/strict");
const { jsonResponse, startMainProcess } = require("./helpers/main-process");

const seal = (text) => Buffer.from(`sealed:${text}`).toString("base64");
const settings = (overrides = {}) => ({ apiProfiles: [{ id: "one", label: "one", baseUrl: "https://a.example/v1", model: "m", apiKeyEncrypted: seal("secret"), ...overrides }], activeApiProfileId: "one", systemPrompt: "每个任务都要有动词开头，并保持简短。" });
const reply = (content, extra = {}) => jsonResponse({ choices: [{ message: { content }, finish_reason: "stop" }], ...extra });
const start = (t, fetch, options = {}) => startMainProcess(t, { fetch, files: { "planner-settings.json": settings(options.profile), ...options.files } });

test("planner chat sends the composed prompt, history and date", async (t) => {
  const h = await start(t, async () => reply("PLAN_ITEMS:\n- a"));
  h.take();
  const result = await h.invoke("planner:chat", { message: " 写论文 ", date: "2026-03-04", history: [{ role: "user", content: "之前" }, { role: "system", content: "跳过" }] });
  // Known issue recorded in phase 0: the reply text is not returned. Kept as is.
  assert.deepEqual(result, { ok: true, message: "API 验证成功。" });
  const [[, url, method, headers, body]] = h.take("fetch");
  assert.equal(url, "https://a.example/v1/chat/completions");
  assert.equal(method, "POST");
  assert.deepEqual(headers, { "Content-Type": "application/json", Authorization: "Bearer secret" });
  assert.deepEqual({ ...body, messages: undefined }, { model: "m", stream: false, max_tokens: 800, temperature: 0.2, messages: undefined });
  assert.match(body.messages[0].content, /^You help turn a short chat[\s\S]*\n\nUser-customized style and workflow preference:\n每个任务都要有动词开头，并保持简短。$/);
  assert.deepEqual(body.messages.slice(1), [{ role: "user", content: "之前" }, { role: "user", content: "Date: 2026-03-04\nUser message:\n写论文" }]);
});

test("planner chat reports missing input, HTTP errors, empty replies and network failures", async (t) => {
  let respond = async () => jsonResponse("x".repeat(400), { status: 429 });
  const h = await start(t, (...args) => respond(...args));
  await assert.rejects(h.invoke("planner:chat", { message: "  " }), { message: "Message is required." });
  await assert.rejects(h.invoke("planner:chat"), { message: "Message is required." });
  await assert.rejects(h.invoke("planner:chat", { message: "a" }), { message: `API 返回 HTTP 429: ${"x".repeat(300)}` });
  respond = async () => reply("");
  await assert.rejects(h.invoke("planner:chat", { message: "a" }), { message: /^API 已连接，但模型返回了空内容。请检查：\n1\. API Key 是否有效\n2\. 模型名称是否正确（Gemini 免费版请用 gemini-3\.5-flash）\n3\. 是否触发了内容过滤\n\n调试信息：\{/ });
  respond = async () => { throw new Error("fetch failed"); };
  await assert.rejects(h.invoke("planner:chat", { message: "a" }), { message: "API 网络连接失败：无法连接 https://a.example/v1。请检查网络、代理/VPN、Base URL 和防火墙设置。原始错误：fetch failed" });
});

test("the planner request is aborted after two minutes", async (t) => {
  let signal;
  const h = await start(t, (_url, init) => new Promise((_resolve, reject) => { signal = init.signal; signal.addEventListener("abort", () => reject(new Error("aborted"))); }));
  const pending = assert.rejects(h.invoke("planner:chat", { message: "a" }), { message: "aborted" });
  await h.settle();
  t.mock.timers.tick(119999);
  assert.equal(signal.aborted, false);
  t.mock.timers.tick(1);
  assert.equal(signal.aborted, true);
  await pending;
});

test("the API check uses the form values, a short timeout and small limits", async (t) => {
  let respond = async () => reply("ok");
  let signal;
  const h = await start(t, (url, init) => { signal = init.signal; return respond(url, init); });
  h.take();
  assert.deepEqual(await h.invoke("app:test-api-config", { baseUrl: "https://b.example/v1/", model: "gemini-3.5-flash", apiKey: "typed" }), { ok: true, message: "API 验证成功。" });
  let [[, url, , headers, body]] = h.take("fetch");
  assert.equal(url, "https://b.example/v1/chat/completions");
  assert.equal(headers.Authorization, "Bearer typed");
  assert.deepEqual(body, { model: "gemini-3.5-flash", stream: false, max_tokens: 128, temperature: 0, messages: [{ role: "user", content: "Reply with a single word: ok." }], reasoning_effort: "low" });
  await h.invoke("app:test-api-config", { profileId: "one", baseUrl: "https://openrouter.ai/api/v1", message: "hi" });
  [[, url, , headers, body]] = h.take("fetch");
  assert.equal(headers["X-Title"], "DeepStudy");
  assert.equal(headers["HTTP-Referer"], "https://my.feishu.cn/docx/Sr9RdRzFaop9BSxBgcAcdxDonOc");
  assert.equal(headers.Authorization, "Bearer secret");
  assert.equal(body.messages[0].content, "hi");
  await assert.rejects(h.invoke("app:test-api-config", {}), { message: "请先填写 API Key。" });
  respond = async () => jsonResponse({ choices: [] });
  await assert.rejects(h.invoke("app:test-api-config", { profileId: "one" }), { message: /2\. Base URL 是否对应当前模型服务\n3\. 模型名称是否正确（Gemini 请用 gemini-3\.5-flash）/ });
  respond = () => new Promise(() => {});
  void h.invoke("app:test-api-config", { profileId: "one" });
  await h.settle();
  t.mock.timers.tick(29999);
  assert.equal(signal.aborted, false);
  t.mock.timers.tick(1);
  assert.equal(signal.aborted, true);
});

test("model text is found in every supported response shape", async (t) => {
  let data;
  const h = await start(t, async () => jsonResponse(data));
  for (data of [
    { choices: [{ message: { content: [{ type: "text", text: " a " }] } }] },
    { choices: [{ message: { tool_calls: [{ function: { arguments: "{}" } }] } }] },
    { choices: [{ text: "a" }] }, { output_text: "a" }, { output: [{ content: [{ text: "a" }] }] }, { message: { content: "a" } },
  ]) assert.equal((await h.invoke("app:test-api-config", { profileId: "one" })).ok, true, JSON.stringify(data));
});

test("long-task chat proposes operations from the model reply", async (t) => {
  const task = { id: "t1", title: "旧任务", notes: "不发送备注", quadrant: "important-urgent", status: "active", reminder: { kind: "none" }, order: 0 };
  const content = JSON.stringify({ operations: [{ action: "create", task: { title: "新任务", quadrant: "important-urgent", reminder: { kind: "none" } } }] });
  const h = await start(t, async () => reply(content), { files: { "long-tasks.json": { tasks: [task] } } });
  h.take();
  const result = await h.invoke("long-tasks:chat", { message: "加一个新任务" });
  assert.equal(result.content, content);
  assert.equal("fallback" in result, false);
  assert.equal(result.operations[0].action, "create");
  assert.equal(result.operations[0].task.title, "新任务");
  const [[, , , , body]] = h.take("fetch");
  assert.equal(body.max_tokens, 700);
  assert.equal(body.temperature, 0);
  assert.match(body.messages[0].content, /^You manage a four-quadrant long-term task board\./);
  assert.match(body.messages.at(-1).content, /^Current local time: .+\nExisting tasks: \[\{"id":"t1","title":"旧任务","quadrant":"important-urgent","status":"active","reminder":\{"kind":"none"\}\}\]\nRequest: 加一个新任务$/);
  assert.equal(h.readJson("long-tasks.json").tasks.length, 1, "a proposal must not change tasks");
});

test("long-task chat falls back only for malformed replies", async (t) => {
  let respond = async () => reply("not json at all");
  const h = await start(t, () => respond());
  const fallback = await h.invoke("long-tasks:chat", { message: "明天下午三点提醒我交报告" });
  assert.equal(fallback.fallback, true);
  assert.equal(fallback.warning, "模型返回格式不完整，已根据原始请求生成待确认变更。");
  assert.deepEqual(JSON.parse(fallback.content).operations, JSON.parse(JSON.stringify(fallback.operations)));
  respond = async () => reply("");
  assert.equal((await h.invoke("long-tasks:chat", { message: "明天交报告" })).fallback, true);
  respond = async () => jsonResponse("denied", { status: 401 });
  await assert.rejects(h.invoke("long-tasks:chat", { message: "明天交报告" }), { message: "模型返回 HTTP 401: denied" });
});
