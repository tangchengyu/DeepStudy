const test = require("node:test");
const assert = require("node:assert/strict");
const { FakeEvent } = require("./helpers/fake-dom");
const { openIndexPage } = require("./helpers/pages");

const TODAY = "2026-09-20";
const PLAN = "mytimer.dailyPlan.v1";
const NOTES = "mytimer.dailyReflection.v1";
const DAILY_TYPE = "application/x-deepstudy-daily-task";
const LONG_TYPE = "application/x-deepstudy-long-task";

const task = (id, order, extra = {}) => ({ id, text: id, priority: false, done: false, createdAt: order + 1, order, ...extra });
const completedBlock = (...texts) => ["【今日已完成任务（自动同步）】", ...texts.map((text) => `- ${text}`), "【自动同步结束】"].join("\n");
const withPlan = (...tasks) => ({ storage: { [PLAN]: { date: TODAY, tasks } } });
async function openPlan(options) {
  const page = await openIndexPage(options);
  await page.advance(20);
  page.tasks = () => page.stored(PLAN).tasks;
  page.items = () => page.$$("#plan-list .plan-item label").map((label) => label.textContent);
  page.add = async (text) => { page.$("#plan-input").value = text; await page.submit("#plan-add-form"); await page.advance(0); };
  return page;
}
function dragEvent(type, data, extra = {}) {
  return new FakeEvent(type, {
    bubbles: true, cancelable: true, clientY: 0,
    dataTransfer: { types: Object.keys(data), getData: (key) => data[key] || "", setData: (key, value) => { data[key] = value; } }, ...extra,
  });
}

test("daily tasks are added, prioritised, completed, removed and stored", async () => {
  const page = await openPlan();
  assert.equal(page.$("#plan-empty").hidden, false);
  await page.add("- [PRIORITY]  读   书");
  await page.add("2. 运动");
  await page.add("运动");
  assert.equal(page.$("#plan-input").value, "运动");
  assert.deepEqual(page.items(), ["⭐读 书", "运动"]);
  assert.deepEqual(page.tasks().map(({ text, priority, done, order }) => [text, priority, done, order]), [["读 书", true, false, 0], ["运动", false, false, 1]]);

  const item = page.$$("#plan-list .plan-item")[1];
  item.dispatchEvent(new FakeEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 900, clientY: 10 }));
  assert.equal(page.$(".task-context-menu").style.left, "830px");
  assert.equal(page.text(".task-context-menu button"), "加入优先任务");
  await page.click(".task-context-menu button");
  await page.advance(0);
  assert.equal(page.tasks()[1].priority, true);
  assert.equal(page.$(".task-context-menu").hidden, true);

  page.$$("#plan-list input")[0].click();
  await page.advance(0);
  assert.deepEqual([page.tasks()[0].done, page.tasks()[0].completedAt], [true, page.clock.now()]);
  assert.equal(page.stored(NOTES)[0].content, completedBlock("读 书"));
  await page.click("#clear-completed");
  await page.advance(0);
  assert.deepEqual(page.items(), ["⭐运动"]);
  await page.click(".task-remove");
  await page.advance(0);
  assert.deepEqual(page.tasks(), []);
  assert.equal(page.$("#reset-plan").disabled, true);
});

test("resetting the plan asks first and can be cancelled from the keyboard", async () => {
  const page = await openPlan(withPlan(task("甲", 0), task("乙", 1)));
  await page.click("#reset-plan");
  assert.equal(page.$("#reset-confirm-modal").hidden, false);
  await page.key(page.document, { key: "Escape" });
  assert.equal(page.$("#reset-confirm-modal").hidden, true);
  assert.deepEqual(page.items(), ["甲", "乙"]);
  await page.click("#reset-plan");
  await page.click("#reset-confirm-ok");
  await page.advance(20);
  assert.deepEqual(page.tasks(), []);
  assert.equal(page.document.activeElement.id, "plan-input");
});

test("a plan from another day starts empty and one without order keeps its order", async () => {
  const old = await openPlan({ storage: { [PLAN]: { date: "2026-09-19", tasks: [task("旧", 0)] } } });
  assert.deepEqual(old.stored(PLAN), { date: TODAY, tasks: [] });
  const page = await openPlan(withPlan({ id: "x", text: "甲", done: false }, { id: "y", text: "乙", done: true }));
  assert.deepEqual(page.items(), ["甲", "乙"]);
  assert.deepEqual(page.tasks().map(({ order }) => order), [0, 1]);
});

test("dragging reorders daily tasks and accepts long tasks once", async () => {
  const page = await openPlan(withPlan(task("甲", 0), task("乙", 1), task("丙", 2)));
  const wrap = page.$(".plan-list-wrap");
  wrap.dispatchEvent(dragEvent("dragover", { [DAILY_TYPE]: "丙" }, { clientY: -5 }));
  assert.equal(wrap.classList.contains("drag-over"), true);
  assert.equal(page.$("#plan-list").children[0].className, "plan-item-placeholder");
  wrap.dispatchEvent(dragEvent("drop", { [DAILY_TYPE]: "丙" }));
  await page.settle();
  await page.advance(0);
  assert.deepEqual(page.items(), ["丙", "甲", "乙"]);

  const payload = { [LONG_TYPE]: JSON.stringify({ id: "lt-1", title: "论文" }) };
  wrap.dispatchEvent(dragEvent("drop", payload));
  await page.settle();
  wrap.dispatchEvent(dragEvent("drop", payload));
  await page.settle();
  await page.advance(0);
  assert.deepEqual(page.items(), ["丙", "甲", "乙", "论文"]);
  assert.deepEqual(page.callsTo("moveLongTaskToDailyPlan"), [[{ id: "lt-1" }]]);
});

test("the long-task window can add to the plan and completed long tasks reach the reflection", async () => {
  const page = await openPlan(withPlan(task("甲", 0)));
  await page.emit("onDailyPlanAdd", { title: "论文", priority: true });
  await page.emit("onDailyPlanAdd", { title: "论文" });
  await page.advance(0);
  assert.deepEqual(page.items(), ["甲", "⭐论文"]);

  await page.emit("onLongTaskCompleted", { id: "lt-9", title: "毕业设计", completedAt: page.clock.now() });
  assert.equal(page.stored(NOTES)[0].content, completedBlock("毕业设计"));
  await page.advance(5);
  page.$$("#plan-list input")[0].click();
  await page.settle();
  assert.equal(page.stored(NOTES)[0].content, completedBlock("毕业设计", "甲"));
  await page.emit("onLongTaskCompletionUndone", { id: "lt-9", title: "毕业设计" });
  assert.equal(page.stored(NOTES)[0].content, completedBlock("甲"));
});

test("completed tasks stay in today's reflection after they leave the plan", async () => {
  const page = await openPlan(withPlan(task("甲", 0), task("乙", 1), task("丙", 2), task("丁", 3)));
  const note = () => page.stored(NOTES)[0].content;
  const tick = async (text) => { page.$$("#plan-list .plan-item").find((item) => item.textContent.includes(text)).querySelector("input").click(); await page.advance(5); };
  await tick("甲");
  await page.click("#clear-completed");
  await tick("乙");
  assert.equal(note(), completedBlock("甲", "乙"));
  await page.click("#plan-list .plan-item .task-remove");
  await tick("丙");
  assert.equal(note(), completedBlock("甲", "乙", "丙"));
  await tick("丙");
  assert.equal(note(), completedBlock("甲", "乙"));
  await page.click("#reset-plan");
  await page.click("#reset-confirm-ok");
  await page.emit("onLongTaskCompleted", { id: "lt-9", title: "毕业设计", completedAt: page.clock.now() });
  assert.equal(note(), completedBlock("甲", "乙", "毕业设计"));
  await page.emit("onLongTaskCompletionUndone", { id: "lt-9", title: "毕业设计" });
  assert.equal(note(), completedBlock("甲", "乙"));
});

test("a completed task the user has reworded or removed in the reflection is not added again", async () => {
  const plan = [task("甲", 0), task("乙", 1), task("丙", 2)];
  const page = await openPlan(withPlan(...plan));
  const note = (from = page) => from.stored(NOTES)[0].content;
  const tick = async (text, from = page) => { from.$$("#plan-list .plan-item").find((item) => item.textContent.includes(text)).querySelector("input").click(); await from.advance(5); };
  const write = async (content) => { await page.type("#reflection-input", content); await page.click("#reflection-save"); };
  await tick("甲");
  await tick("乙");
  await write(completedBlock("乙（写完初稿）"));
  await tick("丙");
  assert.equal(note(), completedBlock("乙（写完初稿）", "丙"));

  const restarted = await openPlan({ storage: { [PLAN]: page.stored(PLAN), [NOTES]: page.stored(NOTES) } });
  assert.equal(note(restarted), completedBlock("乙（写完初稿）", "丙"));
  await tick("甲", restarted);
  await tick("甲", restarted);
  assert.equal(note(restarted), completedBlock("乙（写完初稿）", "丙", "甲"));

  await write("只写想法");
  await tick("丙");
  assert.equal(note(), `只写想法\n\n${completedBlock("甲", "乙")}`);
});

test("another text saved on the same day is added to the reflection", async () => {
  const page = await openPlan(withPlan(task("甲", 0), task("乙", 1)));
  const box = page.$("#reflection-input");
  const note = () => page.stored(NOTES).map(({ content }) => content);
  const save = async (text) => { await page.type("#reflection-input", text); await page.click("#reflection-save"); };
  await save("第一段");
  await save("第二段");
  assert.deepEqual(note(), ["第一段\n\n第二段"]);
  await page.click("#plan-list input");
  await page.advance(5);
  // The box shows the whole reflection again, so saving it replaces the reflection.
  assert.equal(box.value, `第一段\n\n第二段\n\n${completedBlock("甲")}`);
  await save(`改写\n\n${completedBlock("甲")}`);
  assert.deepEqual(note(), [`改写\n\n${completedBlock("甲")}`]);
  await save("第三段");
  assert.deepEqual(note(), [`改写\n\n第三段\n\n${completedBlock("甲")}`]);
});

test("completing a task keeps the text that is being written", async () => {
  const tick = async (page, index) => { page.$$("#plan-list input")[index].click(); await page.advance(5); };
  const note = (page) => page.stored(NOTES).map(({ content }) => content);
  // A new text.
  const page = await openPlan(withPlan(task("甲", 0), task("乙", 1), task("丙", 2)));
  const box = page.$("#reflection-input");
  await page.type("#reflection-input", "草稿");
  await tick(page, 0);
  assert.equal(box.value, "草稿");
  await page.click("#reflection-save");
  assert.deepEqual(note(page), [`草稿\n\n${completedBlock("甲")}`]);
  // The shown reflection, with changes. Its list follows the plan.
  await page.click("#reflection-cancel");
  await page.type("#reflection-input", `草稿，续写\n\n${completedBlock("甲（改）")}`);
  await tick(page, 1);
  assert.equal(box.value, `草稿，续写\n\n${completedBlock("甲（改）", "乙")}`);
  await tick(page, 1);
  assert.equal(box.value, `草稿，续写\n\n${completedBlock("甲（改）")}`);
  await page.click("#reflection-save");
  // An opened entry.
  await page.click('[data-action="edit"]');
  await page.type("#reflection-input", box.value.replace("续写", "再写"));
  await tick(page, 2);
  await page.click("#reflection-save");
  assert.deepEqual(note(page), [`草稿，再写\n\n${completedBlock("甲（改）", "丙")}`]);
});

test("completed tasks written by the phone move into today's reflection", async () => {
  const phone = { id: "p", date: TODAY, content: "已完成：手机任务\n已完成：甲", kind: "completed-task-summary", sourceTaskIds: ["long:x", "daily:甲"], updatedAt: 5 };
  const note = (page) => page.stored(NOTES).map(({ kind, content }) => [kind, content]);
  const page = await openPlan({ storage: { [PLAN]: { date: TODAY, tasks: [task("甲", 0, { done: true, completedAt: 9 }), task("乙", 1)] }, [NOTES]: [phone, { id: "r", date: TODAY, content: "想法", kind: "manual", updatedAt: 6 }] } });
  assert.deepEqual(note(page), [["manual", `想法\n\n${completedBlock("手机任务", "甲")}`]]);

  page.store(NOTES, [...page.stored(NOTES), { ...phone, id: "p2", content: "已完成：手机又一个" }]);
  await page.send("deepstudy:sync-data-changed");
  page.$$("#plan-list .plan-item").find((item) => item.textContent.includes("乙")).querySelector("input").click();
  await page.advance(5);
  assert.deepEqual(note(page), [["manual", `想法\n\n${completedBlock("手机任务", "甲", "手机又一个", "乙")}`]]);

  // The user is editing the phone's entry when it moves.
  page.store(NOTES, [...page.stored(NOTES), { ...phone, id: "p3", content: "已完成：手机第三个" }]);
  await page.send("deepstudy:sync-data-changed");
  await page.click('[data-action="edit"][data-id="p3"]');
  await page.type("#reflection-input", "手机第三个，写得很顺");
  page.$$("#plan-list input")[1].click();
  await page.advance(5);
  await page.click("#reflection-save");
  assert.equal(note(page).length, 1);
  assert.match(note(page)[0][1], /^想法\n\n手机第三个，写得很顺\n\n[\s\S]*- 手机第三个\n/);
});

test("a restart keeps completed tasks that have left the plan", async () => {
  const notes = [{ id: "n", date: TODAY, content: `手写内容\n\n${completedBlock("甲", "乙")}`, kind: "manual", updatedAt: 7 }];
  const page = await openPlan({ storage: { [PLAN]: { date: TODAY, tasks: [task("乙", 0, { done: true, completedAt: 5 })] }, [NOTES]: notes } });
  assert.deepEqual(page.stored(NOTES), notes);
});

test("a task unticked while the long tasks are being read leaves the reflection", async () => {
  let answer;
  const page = await openPlan({
    storage: { [PLAN]: { date: TODAY, tasks: [task("甲", 0, { done: true, completedAt: 5 })] }, [NOTES]: [{ id: "n", date: TODAY, content: completedBlock("乙", "甲"), kind: "manual", updatedAt: 7 }] },
    replies: { listLongTasks: () => new Promise((resolve) => { answer = resolve; }) },
  });
  page.$$("#plan-list input")[0].click();
  await page.settle();
  answer([]);
  await page.settle();
  assert.equal(page.stored(NOTES)[0].content, completedBlock("乙"));
});

test("completed long tasks stay in today's reflection after a restart", async () => {
  const at = (day, hour) => new Date(2026, 8, day, hour).getTime();
  const content = `手写内容\n\n${completedBlock("毕业设计", "甲")}`;
  const long = (id, title, completedAt, status = "completed") => ({ id, title, status, completedAt, createdAt: 1 });
  const page = await openPlan({
    storage: { [PLAN]: { date: TODAY, tasks: [task("甲", 0, { done: true, completedAt: at(20, 9) })] }, [NOTES]: [{ id: "n", date: TODAY, content, kind: "manual", updatedAt: 7 }] },
    replies: { listLongTasks: () => [long("lt-9", "毕业设计", at(20, 8)), long("lt-8", "昨天完成", at(19, 20)), long("lt-7", "未完成", null, "active")] },
  });
  assert.deepEqual(page.stored(NOTES).map((note) => note.content), [content]);
  assert.equal(page.$("#reflection-input").value, content);
  await page.emit("onLongTaskCompletionUndone", { id: "lt-9", title: "毕业设计" });
  assert.equal(page.stored(NOTES)[0].content, `手写内容\n\n${completedBlock("甲")}`);
});

test("the stored reflection keeps its completed tasks while the long tasks are being read", async () => {
  const notes = [{ id: "n", date: TODAY, content: completedBlock("毕业设计"), kind: "manual", updatedAt: 7 }];
  const page = await openPlan({ storage: { [PLAN]: { date: TODAY, tasks: [task("甲", 0)] }, [NOTES]: notes }, replies: { listLongTasks: () => new Promise(() => {}) } });
  page.$$("#plan-list input")[0].click();
  await page.advance(1000);
  assert.deepEqual(page.stored(NOTES), notes);
});

test("reflections still follow the daily plan when the long tasks cannot be read", async () => {
  const page = await openPlan({ ...withPlan(task("甲", 0)), replies: { listLongTasks: () => { throw new Error("坏了"); } } });
  page.$$("#plan-list input")[0].click();
  await page.settle();
  assert.equal(page.stored(NOTES)[0].content, completedBlock("甲"));
});

const LATE = new Date(2026, 8, 20, 23, 58).getTime();
const NEXT_DAY = "2026-09-21";
test("the plan starts empty at midnight without a restart", async () => {
  const page = await openPlan({ ...withPlan(task("甲", 0)), now: LATE });
  await page.advance(60 * 1000);
  assert.deepEqual(page.items(), ["甲"]);
  await page.advance(2 * 60 * 1000);
  assert.deepEqual(page.items(), []);
  assert.deepEqual(page.stored(PLAN), { date: NEXT_DAY, tasks: [] });
  assert.match(page.text("#plan-date"), /21/);
  await page.add("乙");
  assert.deepEqual([page.stored(PLAN).date, page.items()], [NEXT_DAY, ["乙"]]);
});

test("a task added right after the computer wakes on a new day belongs to that day", async () => {
  const page = await openPlan({ ...withPlan(task("甲", 0)), now: LATE });
  page.clock.sleep(8 * 60 * 60 * 1000);
  page.$("#plan-input").value = "乙";
  await page.submit("#plan-add-form");
  await page.advance(0);
  assert.deepEqual([page.stored(PLAN).date, page.items()], [NEXT_DAY, ["乙"]]);
});

test("work completed yesterday is not added to the new day's reflection", async () => {
  const page = await openPlan({ ...withPlan(task("甲", 0)), now: LATE });
  await page.emit("onLongTaskCompleted", { id: "lt-9", title: "毕业设计", completedAt: page.clock.now() });
  page.clock.sleep(8 * 60 * 60 * 1000);
  await page.emit("onDailyPlanAdd", { title: "乙" });
  await page.advance(0);
  page.$$("#plan-list input")[0].click();
  await page.settle();
  assert.deepEqual(page.stored(NOTES).map(({ date, content }) => [date, content]), [[TODAY, completedBlock("毕业设计")], [NEXT_DAY, completedBlock("乙")]]);
});

test("the planner conversation of yesterday is not continued on a new day", async () => {
  const requests = [];
  const page = await openPlan({ now: LATE, replies: { chatWithPlanner: (payload) => { requests.push(payload); return { content: "PLAN_ITEMS:\n- 写提纲" }; } } });
  const ask = async (text) => { page.$("#planner-input").value = text; await page.submit("#planner-form"); await page.advance(0); };
  await ask("昨天的话");
  page.clock.sleep(8 * 60 * 60 * 1000);
  await ask("今天的话");
  assert.deepEqual([requests[1].date, requests[1].history.length], [NEXT_DAY, 0]);
  const chat = page.stored("mytimer.plannerChat.v1");
  assert.deepEqual([chat.date, chat.messages[0].content], [NEXT_DAY, "今天的话"]);
});

test("the AI planner turns its reply into tasks and keeps the conversation for the day", async () => {
  const requests = [];
  const page = await openPlan({
    replies: { chatWithPlanner: (payload) => { requests.push(payload); return { content: "<think>想一想</think>好的\nPLAN_ITEMS:\n- [PRIORITY] 写论文提纲\n- 整理书桌" }; } },
  });
  await page.click("#chat-toggle");
  assert.equal(page.$("#planner-chat").hidden, false);
  page.$("#planner-input").value = " 帮我安排今天 ";
  await page.submit("#planner-form");
  await page.advance(0);
  assert.deepEqual([requests[0].message, requests[0].date, requests[0].history.length], ["帮我安排今天", TODAY, 0]);
  assert.deepEqual(page.items(), ["⭐写论文提纲", "整理书桌"]);
  const chat = page.stored("mytimer.plannerChat.v1");
  assert.deepEqual(chat.messages.map(({ role }) => role), ["user", "assistant", "system"]);
  assert.doesNotMatch(chat.messages[1].content, /想一想/);
  assert.equal(chat.messages[2].content, "已添加 2 项到今日计划。");
  assert.equal(chat.priorityFillApplied, true);
  await page.click("#chat-new");
  assert.deepEqual(page.stored("mytimer.plannerChat.v1").messages, []);
});

test("a failed planner request is shown in the conversation and can be retried", async () => {
  const page = await openPlan({ replies: { chatWithPlanner: () => { throw new Error("超时"); } } });
  page.$("#planner-input").value = "读书";
  await page.submit("#planner-form");
  assert.equal(page.$$("#planner-messages .chat-message").at(-1).textContent, "AI 模型暂不可用：超时");
  assert.equal(page.$("#planner-send").disabled, false);
  assert.deepEqual(page.items(), []);
});

test("distractions are escaped, grouped by quadrant and can be deleted", async () => {
  const stamp = new Date(2026, 8, 20, 9).getTime();
  const page = await openPlan({ storage: { "mytimer.distractionList.v1": [
    { id: "d1", text: "<b>手机</b>", quadrant: "controllable-interesting", durationMs: 120000, timestamp: stamp },
    { id: "d0", text: "昨天", quadrant: "controllable-interesting", durationMs: 0, timestamp: stamp - 86400000 },
  ] } });
  const counts = () => page.$$(".quadrant-count").map((node) => node.textContent);
  assert.deepEqual(counts(), ["1", "0", "0", "0"]);
  assert.equal(page.$$("#distraction-grid b").length, 0);
  assert.equal(page.text(".quadrant-list span"), "<b>手机</b> · 2 分钟");
  page.$("#distraction-input").value = "噪音";
  await page.choose("#distraction-control", "uncontrollable");
  await page.choose("#distraction-interest", "boring");
  await page.submit("#distraction-form");
  assert.deepEqual(counts(), ["1", "0", "0", "1"]);
  await page.click(".distraction-delete");
  assert.deepEqual(page.stored("mytimer.distractionList.v1").map(({ text }) => text), ["昨天", "噪音"]);
});

test("the time audit clips entries to its range and totals them by category", async () => {
  const at = (hour) => new Date(2026, 8, 20, hour).getTime();
  const entry = (category, start, minutes) => ({ category, start, end: start + minutes * 60000, durationMs: minutes * 60000 });
  const page = await openPlan({ storage: { "mytimer.timeAudit.v1": [entry("core", at(-1), 120), entry("rest", at(8), 30), entry("distraction", at(-48), 90)] } });
  const [today, week] = page.$$(".audit-block");
  const totals = (block) => block.querySelectorAll(".legend-item strong").map((node) => node.textContent);
  assert.deepEqual(totals(today), ["1 小时 0 分", "0 分钟", "30 分钟", "0 分钟", "22 小时 30 分"]);
  assert.deepEqual(totals(week).slice(0, 4), ["2 小时 0 分", "0 分钟", "30 分钟", "1 小时 30 分"]);
  assert.equal(today.querySelectorAll(".audit-segment").length - 4, 2);
  await page.advance(600000);
  assert.equal(page.text("#audit-refresh-status"), "每 10 分钟刷新 · 10:10");
});

test("reflections are saved, edited, selected, exported and deleted", async () => {
  const older = { id: "r1", date: "2026-09-18", content: "旧的 <i>", kind: "manual", updatedAt: 1 };
  const page = await openPlan({ storage: { [NOTES]: [older] } });
  await page.type("#reflection-input", "  今天很好  ");
  assert.equal(page.text("#reflection-count"), "8 / 300–500");
  await page.click("#reflection-save");
  assert.deepEqual(page.stored(NOTES).map(({ date, content }) => [date, content]), [["2026-09-18", "旧的 <i>"], [TODAY, "今天很好"]]);
  assert.deepEqual(page.$$(".reflection-day-header").map((node) => node.textContent.trim()), [`${TODAY} · 1 条`, "2026-09-18 · 1 条"]);

  page.$$('[data-action="edit"]')[1].click();
  assert.equal(page.text("#reflection-save"), "更新");
  await page.type("#reflection-input", "改过");
  await page.click("#reflection-save");
  assert.equal(page.stored(NOTES)[0].content, "改过");

  await page.click("#reflection-delete-selected");
  assert.deepEqual(page.callsTo("alert"), [["请先选择要删除的记录。"]]);
  await page.click("#reflection-export");
  assert.deepEqual(page.callsTo("saveFile")[0][0], {
    content: `专注力每日反思（全部历史记录）\r\n\r\n【2026-09-18】\r\n改过\r\n\r\n【${TODAY}】\r\n今天很好\r\n`, defaultName: `专注力反思_${TODAY}.txt`,
  });
  page.$('[data-select-id="r1"]').click();
  await page.click("#reflection-export-selected");
  assert.equal(page.callsTo("saveFile")[1][0].content, "专注力历史记录（已选）\r\n\r\n【2026-09-18】\r\n改过\r\n");
  page.$$('[data-action="delete"]')[0].click();
  assert.deepEqual(page.callsTo("confirm"), [[`删除 ${TODAY} 的这条记录？`]]);
  assert.deepEqual(page.stored(NOTES).map(({ id }) => id), ["r1"]);
});

test("reflections written by older versions are migrated at startup", async () => {
  const page = await openPlan({ storage: { [NOTES]: [
    { id: "a", date: "2026-08-01", content: "想法\n【今日已完成任务（自动同步）】\n- 读书\n- 运动\n【自动同步结束】", updatedAt: 10 },
  ] } });
  const notes = page.stored(NOTES);
  assert.deepEqual(notes.map(({ kind, content }) => [kind, content]).sort(), [["completed-task-summary", "已完成：读书\n已完成：运动"], ["manual", "想法"]]);
});

test("data pulled by sync is shown without losing an unsaved reflection", async () => {
  const page = await openPlan(withPlan(task("甲", 0)));
  await page.type("#reflection-input", "草稿");
  page.store(PLAN, { date: TODAY, tasks: [task("远端", 0)] });
  page.store(NOTES, [{ id: "r", date: TODAY, content: "远端反思", kind: "manual", updatedAt: 5 }]);
  page.store("deepstudy.soulQuotes.v1", [{ id: "q", text: "远端句子" }]);
  await page.send("deepstudy:sync-data-changed");
  assert.deepEqual(page.items(), ["远端"]);
  assert.equal(page.$("#reflection-input").value, "草稿");
  assert.equal(page.text(".reflection-entry p"), "远端反思");
  assert.equal(page.text(".soul-item-text"), "远端句子");
});
