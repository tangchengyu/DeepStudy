const test = require("node:test");
const assert = require("node:assert/strict");
const {
  API_MODEL_PRESETS,
  API_MODEL_PRESET_GROUPS,
  buildAuditSegments,
  buildTimelineSegments,
  completePriorityItems,
  formatApiResponsePreview,
  findSimilarTask,
  fallbackPlanItemsFromText,
  getApiModelPreset,
  matchApiModelPreset,
  mergeCompletedTasksIntoReflection,
  parsePlanItems,
  sanitizeChatHistory,
  syncCompletedTaskEntries,
  syncCompletedTasksIntoReflection,
  upsertApiProfile,
} = require("../renderer/planner-utils");

test("extracts priority tasks when the model omits the PLAN_ITEMS heading", () => {
  const reply = [
    "今天你的日程安排如下：",
    "",
    "* [PRIORITY] 完成鱼皮老师教程的学习内容",
  ].join("\n");

  assert.deepEqual(parsePlanItems(reply), [
    "[PRIORITY] 完成鱼皮老师教程的学习内容",
  ]);
});

test("ignores malformed plan item brackets", () => {
  assert.deepEqual(parsePlanItems("PLAN_ITEMS:\n- ["), []);
});

test("extracts all tasks when the model uses a markdown PLAN_ITEMS heading", () => {
  const reply = [
    "**今日计划**",
    "1. 设定阅读聊天记录的时间块。",
    "",
    "---",
    "",
    "### PLAN_ITEMS",
    "- [PRIORITY] 阅读聊天记录 45 分钟",
    "- 准备探访阿公阿婆的礼物或问候卡",
    "- 前往阿公阿婆家并进行探访 30 分钟",
    "- 回家换装并准备乒乓球装备",
    "- 打乒乓球 30 分钟",
  ].join("\n");

  assert.deepEqual(parsePlanItems(reply), [
    "[PRIORITY] 阅读聊天记录 45 分钟",
    "准备探访阿公阿婆的礼物或问候卡",
    "前往阿公阿婆家并进行探访 30 分钟",
    "回家换装并准备乒乓球装备",
    "打乒乓球 30 分钟",
  ]);
});

test("extracts daily tasks from common JSON-shaped model output", () => {
  assert.deepEqual(
    parsePlanItems('{"plan_items":["[PRIORITY] 写论文 45 分钟","整理资料 20 分钟"]}'),
    ["[PRIORITY] 写论文 45 分钟", "整理资料 20 分钟"],
  );
});

test("falls back to splitting sequential Chinese plan text", () => {
  assert.deepEqual(
    fallbackPlanItemsFromText("我今天先去健身，然后把微信这么长时间的聊天记录过完，然后再去看个阿公阿婆，再打个乒乓球"),
    ["健身", "过完微信这么长时间的聊天记录", "看阿公阿婆", "打个乒乓球"],
  );
});

test("API model presets provide and match their Base URL", () => {
  assert.ok(API_MODEL_PRESET_GROUPS.length >= 6);
  assert.ok(API_MODEL_PRESETS.length >= 6);
  const preset = getApiModelPreset("gemini-flash-free");
  assert.deepEqual(preset, {
    id: "gemini-flash-free",
    provider: "Gemini",
    label: "Gemini · gemini-3.5-flash",
    model: "gemini-3.5-flash",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
  });
  assert.equal(
    matchApiModelPreset("gemini-3.5-flash", "https://generativelanguage.googleapis.com/v1beta/openai")?.id,
    "gemini-flash-free",
  );
  assert.equal(
    getApiModelPreset("openai-base")?.baseUrl,
    "https://api.openai.com/v1",
  );
  assert.equal(
    getApiModelPreset("qwen-base")?.baseUrl,
    "https://dashscope.aliyuncs.com/compatible-mode/v1",
  );
  assert.equal(
    getApiModelPreset("openrouter-nemotron-free").model,
    "nvidia/nemotron-3-super-120b-a12b:free",
  );
});

test("formats non-JSON API responses without leaking parser errors", () => {
  assert.match(
    formatApiResponsePreview("text/html", "<!doctype html><html><title>Not Found</title></html>"),
    /网页|HTML|非 JSON/,
  );
  assert.doesNotMatch(
    formatApiResponsePreview("text/html", "<!doctype html><html><title>Not Found</title></html>"),
    /Unexpected token/,
  );
});

test("does not fill priority gaps with hardcoded tasks", () => {
  const reply = [
    "PLAN_ITEMS:",
    "- [PRIORITY] 完成课程学习",
    "- 整理桌面",
  ].join("\n");

  assert.deepEqual(
    completePriorityItems(parsePlanItems(reply), { fillPriorityGaps: true }),
    [
      "[PRIORITY] 完成课程学习",
      "整理桌面",
    ],
  );
});

test("fills priority gaps only from explicit preference items", () => {
  const items = ["[PRIORITY] 完成课程学习", "整理桌面"];
  assert.deepEqual(
    completePriorityItems(items, {
      fillPriorityGaps: true,
      fallbackPriorityItems: ["写论文", "散步"],
    }),
    ["[PRIORITY] 完成课程学习", "整理桌面", "[PRIORITY] 写论文", "[PRIORITY] 散步"],
  );
});

test("does not add filler tasks to a reply without plan items", () => {
  assert.deepEqual(completePriorityItems(parsePlanItems("今天先聊聊目标。")), []);
});

test("completed priority tasks still count toward the first-chat target", () => {
  const items = ["[PRIORITY] 完成课程学习"];
  const existing = [
    { text: "写论文", priority: true, done: true },
    { text: "运动", priority: true },
  ];
  assert.deepEqual(
    completePriorityItems(items, {
      fillPriorityGaps: true,
      existingTasks: existing,
    }),
    items,
  );
});

test("preserves model plan items without promoting or appending fillers", () => {
  const items = ["[PRIORITY] 完成课程学习", "读书"];
  assert.deepEqual(completePriorityItems(items), items);
});

test("keeps only recent user and assistant messages for a new model request", () => {
  const messages = [
    { role: "system", content: "已添加任务" },
    ...Array.from({ length: 10 }, (_, index) => ({
      role: index % 2 ? "assistant" : "user",
      content: `消息 ${index + 1}`,
    })),
  ];
  assert.deepEqual(
    sanitizeChatHistory(messages).map((message) => message.content),
    Array.from({ length: 8 }, (_, index) => `消息 ${index + 3}`),
  );
});

test("merges completed tasks into reflection without replacing manual notes", () => {
  const original = "今天的专注状态不错。";
  const merged = mergeCompletedTasksIntoReflection(original, [
    "完成课程学习",
    "运动 30 分钟",
  ]);
  assert.match(merged, /^今天的专注状态不错。/);
  assert.match(merged, /今日已完成任务（自动同步）/);
  assert.match(merged, /- 完成课程学习/);
  assert.equal(
    mergeCompletedTasksIntoReflection(merged, ["完成课程学习"]),
    "今天的专注状态不错。\n\n【今日已完成任务（自动同步）】\n- 完成课程学习\n【自动同步结束】",
  );
});

test("removes the managed reflection block when no tasks remain completed", () => {
  const content = mergeCompletedTasksIntoReflection("手写内容", ["任务 A"]);
  assert.equal(mergeCompletedTasksIntoReflection(content, []), "手写内容");
});

test("audit segments are scaled to recorded time instead of the full day", () => {
  assert.deepEqual(
    buildAuditSegments({
      core: 2 * 60000,
      maintenance: 13 * 60000,
      rest: 0,
      distraction: 1 * 60000,
    }),
    [
      { category: "core", durationMs: 120000, percentage: 12.5 },
      { category: "maintenance", durationMs: 780000, percentage: 81.25 },
      { category: "distraction", durationMs: 60000, percentage: 6.25 },
    ],
  );
});

test("completed tasks merge into one daily reflection entry in completion order", () => {
  const initial = [
    {
      id: "manual-1",
      date: "2026-06-22",
      content: "手写反思",
      kind: "manual",
      updatedAt: 1,
    },
    {
      id: "auto-1",
      date: "2026-06-22",
      content: "已完成：任务 A",
      kind: "completed-task",
      sourceTaskId: "a",
      updatedAt: 2,
    },
  ];
  const result = syncCompletedTaskEntries(
    initial,
    [
      { id: "a", text: "任务 A", done: true },
      { id: "b", text: "任务 B", done: true },
    ],
    "2026-06-22",
    10,
    () => "auto-2",
  );
  assert.equal(result.length, 2);
  assert.equal(result[0].content, "手写反思");
  assert.equal(result[1].kind, "completed-task-summary");
  assert.equal(result[1].content, "已完成：任务 A\n已完成：任务 B");
  assert.equal(
    syncCompletedTaskEntries(result, [{ id: "b", text: "任务 B", done: true }], "2026-06-22", 20, () => "unused").length,
    2,
  );
});

test("uses completion timestamps instead of plan order for a new daily summary", () => {
  const result = syncCompletedTaskEntries([], [
    { id: "a", text: "先创建但后完成", done: true, createdAt: 1, completedAt: 20 },
    { id: "b", text: "后创建但先完成", done: true, createdAt: 2, completedAt: 10 },
  ], "2026-06-22", 30, () => "summary");
  assert.equal(result[0].content, "已完成：后创建但先完成\n已完成：先创建但后完成");
});

test("completed daily tasks write into today's manual reflection note", () => {
  const result = syncCompletedTasksIntoReflection([
    {
      id: "manual-1",
      date: "2026-06-22",
      content: "手写反思",
      kind: "manual",
      updatedAt: 1,
    },
    {
      id: "summary-1",
      date: "2026-06-22",
      content: "已完成：旧任务",
      kind: "completed-task-summary",
      updatedAt: 2,
    },
  ], [
    { id: "b", text: "后创建但先完成", done: true, createdAt: 2, completedAt: 10 },
    { id: "a", text: "先创建但后完成", done: true, createdAt: 1, completedAt: 20 },
  ], "2026-06-22", 30, () => "manual-2");
  assert.equal(result.length, 1);
  assert.equal(result[0].id, "manual-1");
  assert.equal(result[0].kind, "manual");
  assert.equal(result[0].content, [
    "手写反思",
    "",
    "【今日已完成任务（自动同步）】",
    "- 后创建但先完成",
    "- 先创建但后完成",
    "【自动同步结束】",
  ].join("\n"));
});

test("detects similar AI tasks while preserving distinct tasks", () => {
  const existing = [
    { id: "1", text: "完成鱼皮老师教程的学习内容" },
    { id: "2", text: "运动 30 分钟" },
  ];
  assert.equal(findSimilarTask("学习鱼皮老师教程", existing)?.id, "1");
  assert.equal(findSimilarTask("整理明天会议资料", existing), null);
});

test("does not treat different numbered study chapters as duplicate AI tasks", () => {
  const existing = [{ id: "chapter-4", text: "学习矩阵论第 4 章" }];
  assert.equal(findSimilarTask("学习矩阵论第 5 章", existing), null);
  assert.equal(findSimilarTask("学习矩阵论第5章", existing), null);
});

test("timeline segments preserve their absolute positions and gaps", () => {
  const start = new Date("2026-06-22T00:00:00+08:00").getTime();
  const end = start + 86400000;
  const segments = buildTimelineSegments(
    [
      { category: "core", start: start + 8 * 3600000, end: start + 8 * 3600000 + 40 * 60000 },
      { category: "maintenance", start: start + 8 * 3600000 + 40 * 60000, end: start + 8 * 3600000 + 45 * 60000 },
    ],
    start,
    end,
  );
  assert.ok(Math.abs(segments[0].leftPercentage - 100 / 3) < 1e-10);
  assert.ok(
    Math.abs(segments[0].widthPercentage - (40 / 1440) * 100) < 1e-10,
  );
  assert.ok(
    Math.abs(
      segments[1].leftPercentage - ((8 * 60 + 40) / 1440) * 100,
    ) < 1e-10,
  );
});

test("saved API profiles reuse stored keys and do not overwrite other profiles", () => {
  const existing = [
    {
      id: "deepseek",
      label: "DeepSeek",
      baseUrl: "https://api.deepseek.com",
      model: "deepseek-v4-flash",
      apiKey: "saved-key",
    },
    {
      id: "gemini",
      label: "Gemini",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
      model: "gemini-3.5-flash",
      apiKey: "gemini-key",
    },
  ];
  const updated = upsertApiProfile(
    existing,
    {
      id: "deepseek",
      label: "工作用 DeepSeek",
      baseUrl: "https://api.deepseek.com",
      model: "deepseek-v4-flash",
      apiKey: "",
    },
    () => "unused",
  );
  assert.equal(updated.activeProfileId, "deepseek");
  assert.equal(updated.apiKey, "saved-key");
  assert.equal(updated.profiles.length, 2);
  assert.equal(updated.profiles[0].label, "工作用 DeepSeek");
  assert.equal(updated.profiles[1].apiKey, "gemini-key");
});

test("saved API profiles can force a new profile for the same endpoint", () => {
  const existing = [
    {
      id: "gemini-a",
      label: "Gemini A",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
      model: "gemini-2.0-flash",
      apiKey: "key-a",
    },
  ];
  const updated = upsertApiProfile(
    existing,
    {
      label: "Gemini B",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
      model: "gemini-2.0-flash",
      apiKey: "key-b",
      forceNew: true,
    },
    () => "gemini-b",
  );
  assert.equal(updated.activeProfileId, "gemini-b");
  assert.equal(updated.profiles.length, 2);
  assert.equal(updated.profiles[0].apiKey, "key-a");
  assert.equal(updated.profiles[1].apiKey, "key-b");
});

test("soul quotes are ordered newest first by the creation time encoded in their id", () => {
  const { orderSoulQuotes, soulQuoteCreatedAt } = require("../renderer/planner-utils");
  const idAt = (iso, suffix) => `${Date.parse(iso).toString(36)}-${suffix}`;
  const quotes = [
    { id: idAt("2026-08-22T03:17:46Z", "aaaaaa"), text: "八月" },
    { id: "legacy-soul_quote-0", text: "无时间 1" },
    { id: idAt("2026-11-04T06:25:37Z", "bbbbbb"), text: "十一月四日" },
    { id: "legacy-soul_quote-1", text: "无时间 2" },
    { id: idAt("2026-11-20T08:39:44Z", "cccccc"), text: "十一月二十日" },
  ];
  assert.equal(soulQuoteCreatedAt(quotes[0]), Date.parse("2026-08-22T03:17:46Z"));
  assert.equal(soulQuoteCreatedAt(quotes[1]), 0);
  assert.deepEqual(orderSoulQuotes(quotes).map((quote) => quote.text), [
    "十一月二十日", "十一月四日", "八月", "无时间 1", "无时间 2",
  ]);
  assert.deepEqual(quotes[0].text, "八月", "input is not mutated");
});
