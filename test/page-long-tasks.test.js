// The long task page: board, cards, dragging, menu, form, details, reminders and saving.
const test = require("node:test");
const assert = require("node:assert/strict");
const { FakeEvent } = require("./helpers/fake-dom");
const { longTask, openLongTasksPage } = require("./helpers/pages");

const BOARD = [
  longTask("a", { order: 1, notes: "备注" }), longTask("b", { order: 0 }),
  longTask("c", { quadrant: "important-not-urgent" }), longTask("done", { status: "completed" }),
];
const card = (id) => `#quadrant-board-view [data-id="${id}"]`;
const visibleView = (page) => ["#quadrant-board-view", "#quadrant-list-view", "#task-detail-view"].filter((view) => !page.$(view).hidden).join();
const cardsIn = (page, list) => page.$$(`[data-list="${list}"] .long-task-card`).map((node) => node.dataset.id);
const openDetail = async (page, id) => { await page.click(`${card(id)} .long-task-title-button`); assert.equal(visibleView(page), "#task-detail-view"); };

test("starts by reading the settings, acknowledging reminders and loading the tasks", async () => {
  const page = await openLongTasksPage({ tasks: BOARD });
  assert.deepEqual(page.calls.map(([name]) => name).filter((name) => name !== "getAppPreferences"), ["getLongTaskAiConfig", "acknowledgeReminders", "listLongTasks"]);
  assert.deepEqual(cardsIn(page, "important-urgent"), ["b", "a"]);
  assert.deepEqual(cardsIn(page, "important-not-urgent"), ["c"]);
  assert.equal(page.text('[data-quadrant-count="important-urgent"]'), "2");
  assert.equal(page.$(`${card("a")} .task-note-indicator`).title, "包含备注");
  assert.equal(page.$$(`${card("b")} .task-note-indicator`).length, 0);
  assert.deepEqual(page.document.body.children.slice(-2).map((node) => node.className), ["long-undo-button", "long-task-menu"]);
  assert.deepEqual(page.errors, []);
});

test("shows an empty board when loading fails or takes five seconds", async () => {
  const failed = await openLongTasksPage({ replies: { listLongTasks: () => { throw new Error("坏了"); } } });
  assert.equal(failed.errors[0][0], "长期任务加载失败:");
  assert.equal(visibleView(failed), "#quadrant-board-view");
  const slow = await openLongTasksPage({ replies: { listLongTasks: () => new Promise(() => {}) } });
  await slow.advance(4999);
  assert.equal(slow.errors.length, 0);
  await slow.advance(1);
  assert.equal(slow.errors[0][1].message, "加载超时");
});

test("opens a quadrant and a task, and goes back one level at a time", async () => {
  const page = await openLongTasksPage({ tasks: BOARD });
  await page.click('[data-open-quadrant="important-urgent"]');
  assert.equal(visibleView(page), "#quadrant-list-view");
  assert.equal(page.text("#quadrant-view-title"), "重要且紧急");
  assert.equal(page.$("#quadrant-list-view").className, "long-task-view drilldown-view q1");
  assert.deepEqual(cardsIn(page, "active-quadrant"), ["b", "a"]);
  await page.key('#quadrant-view-list [data-id="a"]', { key: "Enter" });
  assert.equal(visibleView(page), "#task-detail-view");
  assert.equal(page.document.body.className, "long-task-window detail-q1");
  assert.equal(page.$("#task-detail-title").value, "任务a");
  assert.equal(page.text("#task-detail-meta"), "创建于 2026年9月1日");
  await page.click("#task-detail-back");
  assert.equal(visibleView(page), "#quadrant-list-view");
  await page.key(page.document.body, { key: "ArrowLeft", altKey: true });
  assert.equal(visibleView(page), "#quadrant-board-view");
  assert.equal(page.document.body.className, "long-task-window");
  assert.equal((await page.key(page.document.body, { key: "Escape" })).defaultPrevented, false);
});

test("Escape closes the topmost layer first", async () => {
  const page = await openLongTasksPage({ tasks: BOARD });
  await openDetail(page, "a");
  await page.click("#long-ai-toggle");
  page.$("#long-ai-settings-modal").hidden = false;
  await page.click("#long-add");
  await page.click("#task-detail-menu");
  const open = () => [".long-task-menu", "#long-task-modal", "#long-ai-settings-modal", "#long-ai-panel", "#task-detail-view"].filter((layer) => !page.$(layer).hidden);
  for (let left = 5; left > 0; left -= 1) {
    assert.equal(open().length, left);
    const layers = open();
    assert.equal((await page.key(page.document.body, { key: "Escape" })).defaultPrevented, true);
    assert.deepEqual(open(), layers.slice(1));
  }
});

test("completing from a card offers an undo for ten seconds", async () => {
  const page = await openLongTasksPage({ tasks: BOARD });
  await page.click(`${card("a")} .long-task-check input`);
  assert.deepEqual(page.callsTo("completeLongTask"), [["a"]]);
  assert.deepEqual(cardsIn(page, "important-urgent"), ["b"]);
  assert.equal(page.text(".long-undo-button"), "撤回完成：任务a");
  await page.click(".long-undo-button");
  assert.deepEqual(page.callsTo("undoLongTaskCompletion").map(([task]) => [task.id, task.status, task.completedAt]), [["a", "active", null]]);
  assert.deepEqual(cardsIn(page, "important-urgent"), ["b", "a"]);
  assert.equal(page.$(".long-undo-button").hidden, true);
  await page.click(`${card("b")} .long-task-check input`);
  await page.advance(9999);
  assert.equal(page.$(".long-undo-button").hidden, false);
  await page.advance(1);
  assert.equal(page.$(".long-undo-button").hidden, true);
  await page.click(".long-undo-button");
  assert.equal(page.callsTo("undoLongTaskCompletion").length, 1);
});

test("a failed completion restores the card and shows the reason", async () => {
  const page = await openLongTasksPage({ tasks: BOARD, replies: { completeLongTask: () => { throw new Error("磁盘已满"); }, undoLongTaskCompletion: () => { throw new Error("撤回失败"); } } });
  await page.click(`${card("a")} .long-task-check input`);
  const check = page.$(`${card("a")} .long-task-check input`);
  assert.deepEqual([check.checked, check.disabled], [false, false]);
  assert.deepEqual(page.callsTo("alert"), [["磁盘已满"]]);
  assert.equal(visibleView(page), "#quadrant-board-view");
});

test("completing from the details returns to the list", async () => {
  const page = await openLongTasksPage({ tasks: BOARD });
  await openDetail(page, "a");
  await page.click("#task-detail-check");
  assert.deepEqual(page.callsTo("completeLongTask"), [["a"]]);
  assert.equal(visibleView(page), "#quadrant-list-view");
  assert.equal(page.text(".long-undo-button"), "撤回完成：任务a");
});

test("a failed completion from the details can be tried again", async () => {
  const page = await openLongTasksPage({ tasks: BOARD, replies: { completeLongTask: () => { throw new Error("写入失败"); } } });
  await openDetail(page, "a");
  await page.click("#task-detail-check");
  assert.deepEqual(page.callsTo("alert"), [["写入失败"]]);
  assert.deepEqual([page.$("#task-detail-check").checked, page.$("#task-detail-check").disabled], [false, false]);
  assert.equal(visibleView(page), "#task-detail-view");
});

test("the task menu copies to today and deletes after a confirmation", async () => {
  let answer = false;
  const page = await openLongTasksPage({ tasks: BOARD, replies: { confirm: () => answer } });
  const openMenu = () => page.fire(card("a"), "contextmenu", { clientX: 950, clientY: 790 });
  assert.equal((await openMenu()).defaultPrevented, true);
  const menu = page.$(".long-task-menu");
  assert.deepEqual([menu.hidden, menu.style.left, menu.style.top], [false, "820px", "680px"]);
  assert.deepEqual(menu.children.map((node) => [node.dataset.action, node.textContent, node.className]), [["copy-today", "复制到今日任务", ""], ["delete", "删除", "danger"]]);
  await page.click('.long-task-menu [data-action="copy-today"]');
  assert.deepEqual(page.callsTo("addTaskToDailyPlan"), [[{ title: "任务a" }]]);
  assert.equal(menu.hidden, true);
  await openMenu();
  await page.click('.long-task-menu [data-action="delete"]');
  assert.deepEqual(page.callsTo("confirm"), [['删除"任务a"？']]);
  assert.equal(page.callsTo("deleteLongTask").length, 0);
  answer = true;
  await openMenu();
  await page.click('.long-task-menu [data-action="delete"]');
  assert.deepEqual(page.callsTo("deleteLongTask"), [["a"]]);
  assert.deepEqual(cardsIn(page, "important-urgent"), ["b"]);
  await page.fire(card("b"), "contextmenu", { clientX: 5, clientY: 6 });
  assert.equal(menu.style.left, "5px");
  await page.click("#quadrant-board");
  assert.equal(menu.hidden, true);
});

function drag() {
  const data = new Map();
  return { files: [], items: [], types: [], setData: (type, value) => data.set(type, value), getData: (type) => data.get(type) || "" };
}

test("dragging a card into another quadrant saves the new order of every quadrant", async () => {
  const page = await openLongTasksPage({ tasks: [...BOARD, longTask("d", { quadrant: "important-not-urgent", order: 1 })] });
  const dataTransfer = drag();
  await page.fire(`${card("a")} .long-task-drag-zone`, "dragstart", { dataTransfer });
  assert.deepEqual(page.callsTo("setLongTaskDragPayload"), [[{ id: "a", title: "任务a" }]]);
  assert.equal(dataTransfer.getData("application/x-deepstudy-long-task"), '{"id":"a","title":"任务a"}');
  assert.ok(page.$(card("a")).classList.contains("dragging"));
  const list = page.$('[data-list="important-not-urgent"]');
  page.$(card("c")).getBoundingClientRect = () => ({ top: 0, height: 20 });
  page.$(card("d")).getBoundingClientRect = () => ({ top: 20, height: 20 });
  await page.fire(list, "dragover", { dataTransfer, clientY: 25 });
  assert.equal(list.children[1].className, "long-task-card-placeholder");
  assert.ok(list.classList.contains("drag-over"));
  await page.fire(list, "drop", { dataTransfer });
  assert.deepEqual(page.callsTo("reorderLongTasks"), [[[
    { id: "b", quadrant: "important-urgent", order: 0 }, { id: "c", quadrant: "important-not-urgent", order: 0 },
    { id: "a", quadrant: "important-not-urgent", order: 1 }, { id: "d", quadrant: "important-not-urgent", order: 2 },
  ]]]);
  assert.deepEqual(cardsIn(page, "important-not-urgent"), ["c", "a", "d"]);
  assert.equal(page.$$(".long-task-card-placeholder").length, 0);
});

test("a click that ends a drag does not open the task", async () => {
  const page = await openLongTasksPage({ tasks: BOARD });
  await page.fire(`${card("a")} .long-task-drag-zone`, "dragstart", { dataTransfer: drag() });
  await page.fire(`${card("a")} .long-task-drag-zone`, "dragend");
  await page.advance(179);
  await page.click(`${card("a")} .long-task-title-button`);
  assert.equal(visibleView(page), "#quadrant-board-view");
  await page.advance(1);
  await openDetail(page, "a");
});

test("leaving a list or dropping something unknown removes the placeholder and saves nothing", async () => {
  const page = await openLongTasksPage({ tasks: BOARD });
  const list = page.$('[data-list="urgent-not-important"]');
  await page.fire(list, "dragover", { dataTransfer: drag(), clientY: 0 });
  await page.fire(list, "dragleave", { relatedTarget: page.document.body });
  assert.deepEqual([list.children.length, list.classList.contains("drag-over")], [0, false]);
  await page.fire(list, "dragover", { dataTransfer: drag(), clientY: 0 });
  await page.fire(list, "drop", { dataTransfer: drag() });
  assert.deepEqual([list.children.length, page.callsTo("reorderLongTasks").length], [0, 0]);
});

test("a drop in the quadrant list keeps the quadrant, and a failed save keeps the old order", async () => {
  const page = await openLongTasksPage({ tasks: BOARD, replies: { reorderLongTasks: () => { throw new Error("写入失败"); } } });
  await page.click('[data-open-quadrant="important-urgent"]');
  const dataTransfer = drag();
  await page.fire('#quadrant-view-list [data-id="b"] .long-task-drag-zone', "dragstart", { dataTransfer });
  await page.fire("#quadrant-view-list", "drop", { dataTransfer });
  assert.deepEqual(page.callsTo("reorderLongTasks")[0][0].map(({ id, quadrant }) => [id, quadrant]), [["a", "important-urgent"], ["b", "important-urgent"], ["c", "important-not-urgent"]]);
  assert.equal(page.errors[0][0], "长期任务排序保存失败:");
  assert.deepEqual(cardsIn(page, "active-quadrant"), ["b", "a"]);
});

test("the form creates a task and suggests the open quadrant", async () => {
  const page = await openLongTasksPage({ tasks: BOARD });
  await page.click("#long-add");
  const choice = () => ["importance", "urgency"].map((name) => page.$(`input[name="long-task-${name}"]:checked`).value);
  assert.equal(page.text("#long-task-form-title"), "新增长期任务");
  assert.equal(page.document.activeElement, page.$("#long-task-title"));
  await page.click("#long-task-cancel");
  assert.equal(page.$("#long-task-modal").hidden, true);
  await page.click('[data-open-quadrant="important-urgent"]');
  page.$('input[name="long-task-urgency"][value="not-urgent"]').checked = false;
  await page.click("#quadrant-add");
  assert.deepEqual(choice(), ["important", "urgent"]);
  await page.type("#long-task-title", "写论文");
  await page.choose("#long-reminder-kind", "weekly");
  assert.deepEqual(["#long-reminder-once", "#long-reminder-time", "#long-reminder-weekdays"].map((id) => page.$(id).hidden), [true, false, false]);
  await page.submit("#long-task-form");
  assert.deepEqual(page.callsTo("alert"), [["请至少选择一个星期。"]]);
  page.$('#long-reminder-weekdays input[value="3"]').checked = true;
  await page.submit("#long-task-form");
  assert.deepEqual(page.callsTo("saveLongTask"), [[{ id: "", title: "写论文", notes: "", quadrant: "important-urgent", reminder: { kind: "weekly", at: null, time: "09:00", weekdays: [3] } }]]);
  assert.equal(page.$("#long-task-modal").hidden, true);
  assert.equal(page.callsTo("listLongTasks").length, 2);
});

test("the form refuses a one-time reminder without a time or in the past", async () => {
  const page = await openLongTasksPage();
  await page.click("#long-add");
  await page.choose("#long-reminder-kind", "once");
  await page.submit("#long-task-form");
  await page.type("#long-reminder-at", "2026-09-20T09:59");
  await page.submit("#long-task-form");
  assert.deepEqual(page.callsTo("alert"), [["请选择单次提醒时间。"], ["提醒时间必须晚于当前时间。"]]);
  await page.type("#long-reminder-at", "2026-09-20T10:01");
  await page.submit("#long-task-form");
  assert.equal(page.callsTo("saveLongTask")[0][0].reminder.at, new Date("2026-09-20T10:01").toISOString());
});

test("a title change is saved once, half a second after the last key", async () => {
  const page = await openLongTasksPage({ tasks: BOARD });
  await openDetail(page, "a");
  await page.type("#task-detail-title", "新");
  assert.equal(page.text("#task-detail-save-status"), "正在保存...");
  await page.advance(499);
  await page.type("#task-detail-title", "新名字");
  await page.advance(499);
  assert.equal(page.callsTo("saveLongTask").length, 0);
  await page.advance(1);
  assert.deepEqual(page.callsTo("saveLongTask").map(([task]) => [task.id, task.title, task.notes]), [["a", "新名字", "备注"]]);
  assert.equal(page.text("#task-detail-save-status"), "已自动保存");
  await page.type("#task-detail-title", " ");
  assert.equal(page.text("#task-detail-save-status"), "任务名称不能为空");
  await page.advance(2000);
  assert.equal(page.callsTo("saveLongTask").length, 1);
});

test("a failed save is sent again every five seconds until it succeeds, also after leaving the task", async () => {
  let broken = true;
  const saved = [];
  const page = await openLongTasksPage({ tasks: BOARD, replies: { saveLongTask: (task) => { if (broken) throw new Error("写入失败"); saved.push(task); } } });
  await openDetail(page, "a");
  await page.type("#task-detail-title", "改名");
  await page.advance(500);
  assert.equal(page.text("#task-detail-save-status"), "写入失败");
  await page.advance(4999);
  assert.equal(page.callsTo("saveLongTask").length, 1);
  await page.advance(1);
  assert.equal(page.callsTo("saveLongTask").length, 2);
  assert.equal(page.text("#task-detail-save-status"), "写入失败");
  await page.click("#task-detail-back");
  broken = false;
  await page.advance(5000);
  assert.deepEqual(saved.map(({ id, title }) => [id, title]), [["a", "改名"]]);
  await page.advance(20000);
  assert.equal(page.callsTo("saveLongTask").length, 3);
});

test("closing the window saves changes that are still waiting", async () => {
  const page = await openLongTasksPage({ tasks: BOARD });
  await openDetail(page, "a");
  await page.type("#task-detail-title", "刚改的名字");
  page.window.dispatchEvent(new FakeEvent("beforeunload"));
  assert.deepEqual(page.callsTo("saveLongTask").map(([task]) => [task.id, task.title, task.notes]), [["a", "刚改的名字", "备注"]]);
});

test("closing the window during a save also sends what was typed since", async () => {
  const page = await openLongTasksPage({ tasks: BOARD, replies: { saveLongTask: () => new Promise(() => {}) } });
  await openDetail(page, "a");
  await page.type("#task-detail-title", "第一版");
  await page.advance(500);
  await page.type("#task-detail-title", "第二版");
  page.window.dispatchEvent(new FakeEvent("beforeunload"));
  assert.deepEqual(page.callsTo("saveLongTask").map(([task]) => task.title), ["第一版", "第二版"]);
});

test("closing the window without changes saves nothing", async () => {
  const page = await openLongTasksPage({ tasks: BOARD });
  await openDetail(page, "a");
  await page.type("#task-detail-title", "改名");
  await page.advance(500);
  page.window.dispatchEvent(new FakeEvent("beforeunload"));
  assert.equal(page.callsTo("saveLongTask").length, 1);
});

test("a failed save shows the reason and is sent again with the next change", async () => {
  let broken = true;
  const saved = [];
  const page = await openLongTasksPage({ tasks: BOARD, replies: { saveLongTask: (task) => { if (broken) throw new Error("写入失败"); saved.push(task); } } });
  await openDetail(page, "a");
  await page.type("#task-detail-title", "改名");
  await page.advance(500);
  assert.equal(page.text("#task-detail-save-status"), "写入失败");
  broken = false;
  await page.choose("#task-detail-reminder-kind", "daily");
  await page.advance(500);
  assert.deepEqual(saved.map(({ title, reminder }) => [title, reminder.kind]), [["改名", "daily"]]);
});

test("details reminders show only their fields and must be valid to be saved", async () => {
  const at = new Date(2026, 8, 19, 9).toISOString();
  const page = await openLongTasksPage({ tasks: [longTask("a", { reminder: { kind: "once", at, time: "09:00", weekdays: [], enabled: true, lastTriggeredAt: 7 } })] });
  await openDetail(page, "a");
  const hidden = () => ["#task-detail-reminder-once", "#task-detail-reminder-time", "#task-detail-reminder-weekdays"].map((id) => page.$(id).hidden);
  assert.deepEqual(hidden(), [false, true, true]);
  assert.equal(page.$("#task-detail-reminder-at").value, "2026-09-19T09:00");
  await page.type("#task-detail-title", "过去的提醒没改过，可以保存");
  assert.equal(page.text("#task-detail-reminder-error"), "");
  await page.choose("#task-detail-reminder-at", "2026-09-20T09:00");
  assert.notEqual(page.text("#task-detail-reminder-error"), "");
  await page.choose("#task-detail-reminder-kind", "weekly");
  assert.deepEqual(hidden(), [true, false, false]);
  assert.notEqual(page.text("#task-detail-reminder-error"), "");
  await page.advance(500);
  assert.deepEqual(page.callsTo("saveLongTask").map(([task]) => [task.title, task.reminder.kind]), [["过去的提醒没改过，可以保存", "once"]]);
  await page.click('#task-detail-reminder-weekdays input[value="1"]');
  await page.click('#task-detail-reminder-weekdays input[value="0"]');
  assert.equal(page.text("#task-detail-reminder-error"), "");
  assert.equal(page.text("#task-detail-reminder-summary"), "每周 周一、周日 · 09:00");
  await page.advance(500);
  assert.deepEqual(page.storedTasks()[0].reminder, { kind: "weekly", at: new Date(2026, 8, 20, 9).toISOString(), time: "09:00", weekdays: [1, 0], enabled: true, lastTriggeredAt: null });
});

test("a reminder the page cannot show exactly does not disturb writing the note", async () => {
  const past = new Date(2026, 8, 19, 9, 30, 12).toISOString(), later = new Date(2026, 8, 21, 9, 30, 12).toISOString();
  const once = { kind: "once", at: later, time: "09:00", weekdays: [], enabled: true, lastTriggeredAt: null };
  for (const reminder of [once, { ...once, at: past, lastTriggeredAt: 7 }, { ...once, enabled: false }]) {
    const page = await openLongTasksPage({ tasks: [longTask("a", { notes: "备注", reminder })] });
    await openDetail(page, "a");
    const line = page.$("#task-detail-notes .markdown-line");
    await page.type("#task-detail-title", "改名");
    await page.advance(600);
    assert.equal(page.text("#task-detail-reminder-error"), "");
    assert.ok(page.$("#task-detail-notes .markdown-line") === line, "the note was not drawn again");
    assert.deepEqual([page.storedTasks()[0].title, page.storedTasks()[0].reminder], ["改名", reminder]);
    await page.choose("#task-detail-reminder-at", "2026-09-22T10:00");
    await page.advance(600);
    assert.deepEqual(page.storedTasks()[0].reminder, { ...once, at: new Date(2026, 8, 22, 10).toISOString() });
  }
});

test("updates from elsewhere refresh the page but never overwrite unsaved input", async () => {
  const page = await openLongTasksPage({ tasks: BOARD });
  await openDetail(page, "a");
  const change = (fields) => page.receive(page.storedTasks().map((task) => (task.id === "a" ? { ...task, ...fields } : task)));
  await change({ title: "另一台设备" });
  assert.equal(page.$("#task-detail-title").value, "另一台设备");
  await page.type("#task-detail-title", "本机输入");
  await change({ title: "又改了", notes: "新备注" });
  assert.equal(page.$("#task-detail-title").value, "本机输入");
  await page.advance(500);
  assert.deepEqual(page.storedTasks().filter(({ id }) => id === "a").map(({ title, notes }) => [title, notes]), [["本机输入", "新备注"]]);
  await page.receive(page.storedTasks().filter(({ id }) => id !== "a"));
  assert.equal(visibleView(page), "#quadrant-list-view");
});

test("the page is translated, including reminders and created dates", async () => {
  const reminder = { kind: "daily", at: null, time: "08:30", weekdays: [], enabled: true, lastTriggeredAt: null };
  const page = await openLongTasksPage({ tasks: [longTask("a", { reminder })], storage: { "deepstudy.language.v1": "en-US" }, replies: { getAppPreferences: () => ({ language: "en-US" }) } });
  assert.equal(page.text(`${card("a")} .task-reminder`), "Daily · 08:30");
  await openDetail(page, "a");
  assert.deepEqual([page.text("#task-detail-quadrant"), page.text("#task-detail-meta")], ["Important & Urgent", "Created September 1, 2026"]);
  await page.click("#task-detail-check");
  assert.equal(page.text(".long-undo-button"), "Undo completion：任务a");
  await page.click("#long-add");
  assert.deepEqual(page.$$("#long-reminder-weekdays label").map((label) => label.textContent), ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
  assert.equal(page.text("#long-task-cancel"), "Cancel");
  await page.type("#long-task-title", "x");
  for (const kind of ["once", "weekly"]) { await page.choose("#long-reminder-kind", kind); await page.submit("#long-task-form"); }
  await page.choose("#long-reminder-kind", "once");
  await page.type("#long-reminder-at", "2026-09-20T09:00");
  await page.submit("#long-task-form");
  assert.deepEqual(page.callsTo("alert").flat(), ["Choose a time for the reminder.", "Choose at least one day.", "The reminder must be later than now."]);
});
