const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { startMainProcess } = require("./helpers/main-process");

const NOW = Date.parse("2026-03-04T05:06:07Z");
const task = (id, overrides = {}) => ({ id, title: id, notes: "", quadrant: "important-urgent", status: "active", reminder: { kind: "none", enabled: false }, order: 0, createdAt: 1, updatedAt: 1, completedAt: null, ...overrides });
const withTasks = (t, ...tasks) => startMainProcess(t, { files: { "long-tasks.json": { version: 1, tasks } } });
const image = (id) => `![x](deepstudy-image://${id})`;

test("tasks without a usable order are placed after the others", async (t) => {
  const h = await withTasks(t, task("a", { order: 5 }), task("b", { order: undefined }), task("c", { order: "2" }));
  assert.deepEqual((await h.invoke("long-tasks:list")).map(({ id, order }) => [id, order]), [["a", 5], ["b", 7], ["c", 2]]);
  fs.writeFileSync(h.file("long-tasks.json"), "broken");
  assert.deepEqual(await h.invoke("long-tasks:list"), []);
});

test("saving creates at the end, updates in place and tells every window before replying", async (t) => {
  const h = await withTasks(t, task("a", { order: 3 }));
  await h.invoke("long-tasks:open");
  h.take();
  const created = await h.invoke("long-tasks:save", { title: " 新任务 ", quadrant: "bad" });
  h.log.push(["replied"]);
  assert.equal(created.title, "新任务");
  assert.equal(created.order, 4);
  assert.equal(created.createdAt, NOW);
  const log = h.take("send", "replied");
  assert.deepEqual(log.map(([name, label, channel]) => [name, label?.split("#")[0], channel]), [
    ["send", "DeepStudy", "long-tasks:changed"], ["send", "长期任务备忘录", "long-tasks:changed"], ["replied", undefined, undefined],
  ]);
  assert.deepEqual(log[0][3][0], h.readJson("long-tasks.json").tasks);
  assert.equal(fs.readFileSync(h.file("long-tasks.json"), "utf8"), JSON.stringify({ version: 1, tasks: log[0][3][0] }, null, 2));
  assert.equal(h.exists("long-tasks.json.tmp"), false);
  const updated = await h.invoke("long-tasks:save", { ...task("a"), title: "改名", order: 3, createdAt: 99 });
  assert.equal(updated.createdAt, 99, "the reply is the normalised input");
  assert.equal(h.readJson("long-tasks.json").tasks[0].createdAt, 1, "the stored creation time wins");
  assert.equal(h.readJson("long-tasks.json").tasks[0].title, "改名");
  await assert.rejects(h.invoke("long-tasks:save", { title: "" }), { message: "长期任务标题不能为空。" });
});

test("completing and undoing notify the main window after the list is written", async (t) => {
  const h = await withTasks(t, task("a", { reminder: { kind: "daily", time: "09:00", enabled: true } }));
  h.take();
  const done = await h.invoke("long-tasks:complete", " a ");
  assert.equal(done.completed, true);
  assert.deepEqual([done.task.status, done.task.completedAt, done.task.updatedAt, done.task.reminder.enabled], ["completed", NOW, NOW, false]);
  assert.deepEqual(h.take("send").map(([, , channel]) => channel), ["long-tasks:changed", "long-tasks:completed"]);
  await assert.rejects(h.invoke("long-tasks:complete", "a"), { message: "长期任务不存在或已完成。" });
  const restored = await h.invoke("long-tasks:undo-complete", { id: "a", title: "恢复" });
  assert.deepEqual([restored.status, restored.completedAt, restored.title, restored.createdAt], ["active", null, "恢复", 1]);
  assert.deepEqual(h.take("send").map(([, , channel]) => channel), ["long-tasks:changed", "long-tasks:completion-undone"]);
  await assert.rejects(h.invoke("long-tasks:undo-complete", { id: "zz" }), { message: "长期任务不存在。" });
  await assert.rejects(h.invoke("long-tasks:undo-complete"), { message: "长期任务不存在。" });
});

test("moving to the daily plan marks the task as planned", async (t) => {
  const h = await withTasks(t, task("a", { reminder: { kind: "daily", enabled: true } }));
  const result = await h.invoke("long-tasks:move-to-daily-plan", { id: "a" });
  assert.deepEqual([result.moved, result.task.status, result.task.plannedAt, result.task.reminder.enabled], [true, "planned", NOW, false]);
  await assert.rejects(h.invoke("long-tasks:move-to-daily-plan", { id: "a" }), { message: "长期任务不存在或已移入今日计划。" });
  await assert.rejects(h.invoke("long-tasks:move-to-daily-plan"), { message: "长期任务不存在或已移入今日计划。" });
});

test("reordering merges the given fields and ignores unknown tasks", async (t) => {
  const h = await withTasks(t, task("a"), task("b", { order: 1 }));
  const tasks = await h.invoke("long-tasks:reorder", [{ id: "b", order: 0, quadrant: "important-not-urgent" }, { id: "zz", order: 9 }]);
  assert.deepEqual(tasks.map(({ id, order, quadrant, updatedAt }) => [id, order, quadrant, updatedAt]), [["a", 0, "important-urgent", 1], ["b", 0, "important-not-urgent", NOW]]);
  h.take();
  assert.equal((await h.invoke("long-tasks:reorder", null)).length, 2);
  assert.equal(h.take("send").length, 1, "an empty reorder still writes and broadcasts");
});

test("confirmed AI operations create, update, restore and delete", async (t) => {
  const h = await withTasks(t, task("a", { order: 4 }), task("b", { status: "completed", completedAt: 5 }), task("c"));
  const tasks = await h.invoke("long-tasks:apply-operations", [
    { action: "create", task: { title: "新一" } }, { action: "create", task: { title: "新二" } },
    { action: "update", id: "a", task: { title: "改", status: "active" } },
    { action: "restore", id: "b", task: { reminder: { kind: "daily", time: "09:00" } } },
    { action: "delete", id: "c" }, { action: "update", id: "zz", task: {} },
  ]);
  assert.deepEqual(tasks.map(({ title, order, status }) => [title, order, status]), [["改", 4, "active"], ["b", 0, "active"], ["新一", 5, "active"], ["新二", 6, "active"]]);
  assert.deepEqual([tasks[1].completedAt, tasks[1].reminder.enabled, tasks[1].createdAt], [null, false, 1]);
  assert.deepEqual(h.readJson("long-tasks.json").tasks, JSON.parse(JSON.stringify(tasks)));
  assert.equal((await h.invoke("long-tasks:apply-operations", "bad")).length, 4);
});

test("note images are saved, read and rejected with the same messages", async (t) => {
  const h = await startMainProcess(t);
  const saved = await h.invoke("long-tasks:save-image", { name: "p.JPEG", type: "image/png", buffer: new Uint8Array([1, 2]).buffer });
  assert.match(saved.id, /^[0-9a-z]+-[0-9a-f]{16}\.jpg$/);
  assert.deepEqual([saved.type, saved.size], ["image/jpeg", 2]);
  const loaded = await h.invoke("long-tasks:read-image", saved.id);
  assert.deepEqual([loaded.id, loaded.type, [...loaded.buffer]], [saved.id, "image/jpeg", [1, 2]]);
  assert.match((await h.invoke("long-tasks:save-image", { type: "image/webp", buffer: Buffer.from([1]) })).id, /\.webp$/);
  for (const payload of [undefined, {}, { name: "a.png", buffer: new ArrayBuffer(0) }, { name: "a.svg", type: "image/svg+xml", buffer: new Uint8Array([1]) }]) {
    await assert.rejects(h.invoke("long-tasks:save-image", payload), { message: "请选择有效的本地图片。" });
  }
  await assert.rejects(h.invoke("long-tasks:save-image", { name: "a.png", buffer: Buffer.alloc(16 * 1024 * 1024 + 1) }), { message: "图片不能超过 16 MB。" });
  for (const id of ["", "../a.png", "a.txt", null]) await assert.rejects(h.invoke("long-tasks:read-image", id), { message: "图片引用无效。" });
  await assert.rejects(h.invoke("long-tasks:read-image", "gone.png"), { code: "ENOENT" });
});

test("an image is imported from an absolute path into the profile", async (t) => {
  const h = await startMainProcess(t);
  const source = path.join(h.sandbox, "photo.png");
  fs.writeFileSync(source, "png");
  const { id, size } = await h.invoke("long-tasks:import-image-path", source);
  assert.equal(size, 3);
  assert.equal(fs.readFileSync(h.file(`long-task-images/${id}`), "utf8"), "png");
  await assert.rejects(h.invoke("long-tasks:import-image-path", "photo.png"), { message: "图片必须使用绝对路径。" });
});

test("discarding an image keeps it while any task still refers to it", async (t) => {
  const h = await startMainProcess(t, {
    files: { "long-tasks.json": { tasks: [task("a", { notes: `x ${image("used.png")}`, status: "completed" })] }, "long-task-images/used.png": "u", "long-task-images/free.png": "f" },
  });
  assert.equal(await h.invoke("long-tasks:discard-image", "used.png"), false);
  assert.equal(h.exists("long-task-images/used.png"), true);
  assert.equal(await h.invoke("long-tasks:discard-image", " free.png "), true);
  assert.equal(h.exists("long-task-images/free.png"), false);
  assert.equal(await h.invoke("long-tasks:discard-image", "free.png"), true, "a missing file is fine");
  await assert.rejects(h.invoke("long-tasks:discard-image", "../long-tasks.json"), { message: "图片引用无效。" });
  assert.equal(h.exists("long-tasks.json"), true);
});

test("deleting a task removes only the images nobody else uses", async (t) => {
  const h = await startMainProcess(t, {
    files: {
      "long-tasks.json": { tasks: [task("a", { notes: `${image("own.png")}\n${image("shared.png")}\n${image("bad.exe")}` }), task("b", { notes: image("shared.png") })] },
      "long-task-images/own.png": "o", "long-task-images/shared.png": "s", "long-task-images/orphan.png": "k",
    },
  });
  assert.equal(await h.invoke("long-tasks:delete", " a "), true);
  assert.deepEqual(fs.readdirSync(h.file("long-task-images")).sort(), ["orphan.png", "shared.png"]);
  assert.deepEqual(h.readJson("long-tasks.json").tasks.map(({ id }) => id), ["b"]);
  assert.equal(await h.invoke("long-tasks:delete", "missing"), true);
});

test("the drag payload expires after thirty seconds", async (t) => {
  const h = await startMainProcess(t);
  assert.equal(await h.invoke("long-tasks:get-drag-payload"), null);
  assert.equal(await h.invoke("long-tasks:set-drag-payload", { id: " a ", title: " T " }), true);
  t.mock.timers.tick(30000);
  assert.deepEqual(await h.invoke("long-tasks:get-drag-payload"), { id: "a", title: "T", startedAt: NOW });
  t.mock.timers.tick(1);
  assert.equal(await h.invoke("long-tasks:get-drag-payload"), null);
});

test("adding to the daily plan is forwarded to the main window", async (t) => {
  const h = await startMainProcess(t);
  h.take();
  assert.equal(await h.invoke("daily-plan:add-task", { title: " 读书 ", priority: 1 }), true);
  assert.equal(await h.invoke("daily-plan:add-task", { text: "运动" }), true);
  assert.deepEqual(h.take("send").map(([, , channel, args]) => [channel, args[0]]), [["daily-plan:add-task", { text: "读书", priority: true }], ["daily-plan:add-task", { text: "运动", priority: false }]]);
  await assert.rejects(h.invoke("daily-plan:add-task"), { message: "任务名称不能为空。" });
  assert.equal(await h.invoke("daily-plan:sync", { date: "2026-03-04", tasks: [] }), true);
  assert.equal(await h.invoke("daily-plan:sync", null), true);
});

const dueTask = (id, title) => task(id, { title, reminder: { kind: "once", at: "2026-03-04T05:06:00Z", enabled: true } });

test("due reminders alert once and stay until acknowledged", async (t) => {
  const h = await withTasks(t, dueTask("a", "交报告"), dueTask("b", "开会"));
  const alerts = h.take("send", "tray", "tray.setImage", "flashFrame", "notification");
  assert.deepEqual(alerts.map(([name, , channel]) => [name, name === "send" ? channel : undefined]), [
    ["tray", undefined], ["send", "long-tasks:changed"], ["tray.setImage", undefined], ["flashFrame", undefined], ["send", "reminders:due"], ["notification", undefined],
  ]);
  assert.deepEqual(alerts.at(-1)[1], { title: "长期任务提醒", body: "交报告、开会", silent: true });
  assert.equal(h.readJson("long-tasks.json").tasks[0].reminder.lastTriggeredAt, NOW);
  t.mock.timers.tick(30000);
  assert.deepEqual(h.take("send", "notification"), [], "the same reminder does not fire twice");
  await h.invoke("reminders:acknowledge");
  assert.deepEqual(h.take("send", "tray.setImage", "flashFrame").map(([name, value, extra]) => [name, name === "send" ? extra : name === "flashFrame" ? extra : value !== undefined]), [["tray.setImage", true], ["flashFrame", false], ["send", "reminders:cleared"]]);
  await h.invoke("reminders:acknowledge");
  assert.deepEqual(h.take(), [], "nothing pending means nothing to do");
});

test("clicking the notification or opening long tasks acknowledges reminders", async (t) => {
  const h = await withTasks(t, dueTask("a", "交报告"));
  h.take();
  h.notifications[0].emit("click");
  assert.deepEqual(h.take("send").map(([, , channel]) => channel), ["reminders:cleared"]);
  assert.ok(h.window("长期任务备忘录"));
});

test("reminders are checked every thirty seconds and after waking up", async (t) => {
  const h = await withTasks(t, task("a", { title: "稍后", reminder: { kind: "once", at: "2026-03-04T05:06:30Z", enabled: true } }));
  h.take();
  h.electron.powerMonitor.emit("resume");
  assert.deepEqual(h.take("notification"), []);
  t.mock.timers.tick(30000);
  assert.equal(h.take("notification").length, 1);
});

test("reminders work without notification support", async (t) => {
  const h = await startMainProcess(t, { notificationsSupported: false, files: { "long-tasks.json": { tasks: [dueTask("a", "x")] } } });
  const log = h.take("send", "notification");
  assert.deepEqual(log.map(([, , channel]) => channel), ["long-tasks:changed", "reminders:due"]);
});
