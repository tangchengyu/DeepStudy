const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { startMainProcess } = require("./helpers/main-process");

const bytes = (...values) => new Uint8Array(values).buffer;

test("custom noise is stored, listed, read back and deleted", async (t) => {
  const h = await startMainProcess(t);
  assert.deepEqual(await h.invoke("noise:list"), []);
  const added = await h.invoke("noise:add", { name: "  My <Rain>:1.MP3 ", type: "audio/mpeg", buffer: bytes(1, 2, 3) });
  assert.deepEqual(Object.keys(added), ["id", "name", "type", "size", "createdAt"]);
  assert.equal(added.name, "My Rain1");
  assert.equal(added.size, 3);
  assert.deepEqual(h.readJson("noise/index.json"), { version: 1, items: [{ ...added, fileName: `${added.id}.mp3`, createdAt: added.createdAt }] });
  assert.equal(fs.readFileSync(h.file("noise/index.json"), "utf8").includes('\n  "items"'), true);
  assert.deepEqual(await h.invoke("noise:list"), [added]);
  const loaded = await h.invoke("noise:read", ` ${added.id} `);
  assert.deepEqual([...loaded.buffer], [1, 2, 3]);
  assert.equal("fileName" in loaded, false);
  assert.equal(await h.invoke("noise:delete", added.id), true);
  assert.equal(await h.invoke("noise:delete", added.id), false);
  assert.equal(h.exists(`noise/${added.id}.mp3`), false);
  assert.deepEqual(h.readJson("noise/index.json"), { version: 1, items: [] });
});

test("custom noise rejects unusable input with the same messages", async (t) => {
  const h = await startMainProcess(t);
  await assert.rejects(h.invoke("noise:add", { name: "a.txt", type: "text/plain", buffer: bytes(1) }), { message: "仅支持常见音频文件。" });
  await assert.rejects(h.invoke("noise:add", { name: "a.mp3", buffer: bytes() }), { message: "音频文件为空。" });
  await assert.rejects(h.invoke("noise:add", { name: "a.mp3", buffer: "text" }), { message: "音频文件为空。" });
  await assert.rejects(h.invoke("noise:add", { name: "a.mp3", buffer: { length: 0 } }), { message: "音频文件为空。" });
  await assert.rejects(h.invoke("noise:add", { name: "a.mp3", buffer: Buffer.alloc(200 * 1024 * 1024 + 1) }), { message: "音频文件不能超过 200MB。" });
  await assert.rejects(h.invoke("noise:read", "missing"), { message: "白噪音不存在。" });
  assert.equal(h.exists("noise"), false);
});

test("the noise file type comes from the name first, then from the MIME type", async (t) => {
  const h = await startMainProcess(t);
  for (const [name, type, extension] of [["a.flac", "audio/mpeg", "flac"], ["a", "audio/wav", "wav"], ["a", "audio/ogg", "ogg"], ["a", "audio/x-m4a", "m4a"], ["a", "audio/webm", "webm"], ["a", undefined, "mp3"]]) {
    const { id } = await h.invoke("noise:add", { name, type, buffer: new Uint8Array([9]) });
    assert.equal(h.exists(`noise/${id}.${extension}`), true, `${name} ${type}`);
  }
  assert.equal((await h.invoke("noise:add", { buffer: bytes(1) })).name, "white-noise");
});

test("a broken noise index reads as empty", async (t) => {
  const h = await startMainProcess(t, { files: { "noise/index.json": "{broken" } });
  assert.deepEqual(await h.invoke("noise:list"), []);
});

test("app preferences fall back to Chinese and notify open windows", async (t) => {
  const h = await startMainProcess(t);
  assert.deepEqual(await h.invoke("app:get-preferences"), { language: "zh-CN" });
  await h.invoke("long-tasks:open");
  h.take();
  assert.deepEqual(await h.invoke("app:save-preferences", { language: "en-US", extra: 1 }), { language: "en-US" });
  assert.equal(fs.readFileSync(h.file("app-preferences.json"), "utf8"), '{\n  "language": "en-US"\n}');
  assert.deepEqual(h.take("send").map(([, label, channel, args]) => [label.split("#")[0], channel, args]), [
    ["DeepStudy", "app:preferences-changed", [{ language: "en-US" }]],
    ["长期任务备忘录", "app:preferences-changed", [{ language: "en-US" }]],
  ]);
  assert.deepEqual(await h.invoke("app:get-preferences"), { language: "en-US" });
  assert.deepEqual(await h.invoke("app:save-preferences", { language: "fr" }), { language: "zh-CN" });
  assert.deepEqual(await h.invoke("app:save-preferences"), { language: "zh-CN" });
});

test("stored preferences with an unknown language or broken JSON use the default", async (t) => {
  const h = await startMainProcess(t, { files: { "app-preferences.json": { language: "de" } } });
  assert.deepEqual(await h.invoke("app:get-preferences"), { language: "zh-CN" });
  fs.writeFileSync(h.file("app-preferences.json"), "nope");
  assert.deepEqual(await h.invoke("app:get-preferences"), { language: "zh-CN" });
});

test("exporting text writes only after the user picks a file", async (t) => {
  let answer = { canceled: true };
  const h = await startMainProcess(t, { saveDialog: async () => answer });
  h.take();
  assert.deepEqual(await h.invoke("dialog:save-file", { content: "x" }), { canceled: true });
  assert.deepEqual(h.take("dialog")[0][2], { title: "导出每日反思", defaultPath: "专注力反思.txt", filters: [{ name: "Text", extensions: ["txt"] }] });
  const filePath = path.join(h.sandbox, "out.txt");
  answer = { canceled: false, filePath };
  assert.deepEqual(await h.invoke("dialog:save-file", { content: "反思", defaultName: "a.txt" }), { canceled: false, filePath });
  assert.equal(fs.readFileSync(filePath, "utf8"), "反思");
  await h.invoke("dialog:save-file", { content: 5 });
  assert.equal(fs.readFileSync(filePath, "utf8"), "");
});
