const test = require("node:test");
const assert = require("node:assert/strict");
const { startMainProcess } = require("./helpers/main-process");
const { callbackPage } = require("../renderer/turnstile-callback-server");
const { translateMessage } = require("../renderer/message-translations");

test("tray, windows, export dialog and errors follow the chosen language", async (t) => {
  const h = await startMainProcess(t);
  const menu = () => h.trays[0].menu.map((item) => item.label || item.type);
  assert.deepEqual(menu(), ["打开 DeepStudy", "长期任务", "separator", "退出"]);
  await assert.rejects(async () => h.invoke("long-tasks:save", { title: "" }), /长期任务标题不能为空。/);

  await h.invoke("app:save-preferences", { language: "en-US" });
  assert.deepEqual(menu(), ["Open DeepStudy", "Long Tasks", "separator", "Quit"]);
  await assert.rejects(async () => h.invoke("long-tasks:save", { title: "" }), /^Error: The long task title cannot be empty\.$/);
  await h.invoke("dialog:save-file", { content: "x" });
  const [, , options] = h.log.filter(([name]) => name === "dialog").at(-1);
  assert.deepEqual([options.title, options.defaultPath], ["Export Daily Reflections", "Focus Reflections.txt"]);

  await h.invoke("app:save-preferences", { language: "zh-CN" });
  assert.deepEqual(menu(), ["打开 DeepStudy", "长期任务", "separator", "退出"]);
});

test("the page shown after the browser verification is translated", () => {
  const page = callbackPage("验证完成。", (text) => translateMessage(text, "en-US"));
  assert.match(page, /DeepStudy Security Check.*Verification complete\..*You can now close this browser window/);
  assert.doesNotMatch(page, /[\u4e00-\u9fff]/);
});
