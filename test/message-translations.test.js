const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { translateMessage } = require("../renderer/message-translations");
const { createLocalizedIpcMain } = require("../src/main/ipc/localized-ipc");

const root = path.resolve(__dirname, "..");
const HAN = /[\u4e00-\u9fff]/;
// Chinese in these files is not a message: dictionaries, quotes, prompts for the model and stored formats.
const NOT_MESSAGES = new Set([
  "renderer/i18n.js", "renderer/tutorial.js", "renderer/default-quotes.js", "renderer/message-translations.js",
  "src/main/services/ai-prompts.js",
]);
const NOT_SHOWN = [
  "【今日已完成任务（自动同步）】", "【自动同步结束】", "已完成：X", // stored format of reflections
  "木鱼白噪音", "雨声白噪音", // replaced by trackName()
  "重要且紧急", "重要不紧急", "不重要但紧急", "不重要不紧急", // fallback of quadrantLabel()
  "核心工作", "维持工作", "主动休息", "分心", "剩余", "已记录", "实际时间线", "今日 · 24 小时", "近 7 天 · 168 小时", "每 10 分钟刷新", // time audit has its own English
  "长期任务加载失败:", "长期任务排序保存失败:", "加载超时", // console only
  "看", "然后", // reading what the user typed
  "创建于", "X 分钟", "X 小时 X 分", // date and duration have their own English
];

function messagesIn(file) {
  return fs.readFileSync(path.join(root, file), "utf8").split(/\r?\n/)
    .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
    .flatMap((line) => [...line.matchAll(/"((?:[^"\\]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)])
    .map(([, plain, template]) => (plain ?? template.replace(/\$\{[^}]*\}/g, "X")).replaceAll("\\n", "\n"))
    .filter((text) => HAN.test(text));
}

test("every Chinese message outside the dictionary has an English version", () => {
  const files = ["main.js", ...["src", "renderer"].flatMap((folder) => fs.readdirSync(path.join(root, folder), { recursive: true })
    .filter((name) => name.endsWith(".js")).map((name) => `${folder}/${name.replaceAll("\\", "/")}`))];
  const missing = files.filter((file) => !NOT_MESSAGES.has(file)).flatMap((file) => messagesIn(file)
    .filter((text) => !NOT_SHOWN.includes(text) && !text.includes("【") && !/^请(根据我的表达习惯|帮我维护长期任务)/.test(text) && HAN.test(translateMessage(text, "en-US")))
    .map((text) => `${file}: ${text}`));
  assert.deepEqual(missing, []);
});

test("messages keep their changing parts and stay as they are in Chinese", () => {
  assert.equal(translateMessage("API 返回 HTTP 500: 服务没有返回错误正文。", "en-US"), "The API returned HTTP 500: The service gave no details.");
  assert.equal(translateMessage("无法连接同步服务：a $& b", "en-US"), "Could not connect to the sync service: a $& b");
  assert.equal(translateMessage("长期任务不存在。", "zh-CN"), "长期任务不存在。");
  assert.equal(translateMessage("写论文提纲", "en-US"), "写论文提纲");
});

test("IPC handlers return results untouched and reject in the user's language", async () => {
  const handlers = new Map();
  const ipc = createLocalizedIpcMain({
    ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) },
    translate: (message) => translateMessage(message, "en-US"),
  });
  const result = { title: "长期任务不存在。" };
  ipc.handle("value", (_event, input) => ({ result, input }));
  ipc.handle("throws", () => { throw new Error("长期任务不存在。"); });
  ipc.handle("rejects", async () => { throw Object.assign(new Error("音频文件为空。"), { code: "EMPTY" }); });
  assert.deepEqual(handlers.get("value")({}, 3), { result, input: 3 });
  assert.equal(result.title, "长期任务不存在。");
  assert.throws(() => handlers.get("throws")({}), /^Error: The long task does not exist\.$/);
  await assert.rejects(handlers.get("rejects")({}), { message: "The audio file is empty.", code: "EMPTY" });
});
