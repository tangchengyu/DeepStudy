const test = require("node:test");
const assert = require("node:assert/strict");
const { openIndexPage } = require("./helpers/pages");

const MINUTE = 60000;
const SESSIONS = "mytimer.focusSessions.v1";
const AUDIT = "mytimer.timeAudit.v1";
const TRACKER = "mytimer.focusTracker.v1";

async function openTimers(options) {
  const page = await openIndexPage(options);
  await page.click("#enter-gate");
  page.states = () => (page.stored(TRACKER) || []).map((item) => item.state).filter((state) => state !== "gate-entered");
  page.audit = () => (page.stored(AUDIT) || []).map(({ category, durationMs, start }) => ({ category, durationMs, start }));
  page.published = () => page.events.filter(([type]) => type === "deepstudy:timer-publish").map(([, detail]) => detail);
  page.mode = () => page.$(".mode-tab.active").dataset.mode;
  return page;
}
async function editClock(page, selector, [hours, minutes, seconds], key = "Enter") {
  await page.click(selector);
  const inputs = page.$$(`${selector} input`);
  inputs[0].value = hours; inputs[1].value = minutes; inputs[2].value = seconds;
  await page.key(inputs[2], { key });
}

test("a focus session counts down, pauses, continues and keeps only the focused time", async () => {
  const page = await openTimers();
  const began = page.clock.now();
  assert.equal(page.text("#focus-timer"), "25:00");
  assert.equal(page.$("#focus-pause").disabled, true);

  await page.click("#focus-start");
  assert.equal(page.text("#focus-start"), "专注中");
  assert.equal(page.$("#focus-start").disabled, true);
  assert.equal(page.text("#timer-sync-status"), "专注计时已开始。");
  await page.advance(5 * MINUTE);
  assert.equal(page.text("#focus-timer"), "20:00");

  await page.click("#focus-pause");
  assert.equal(page.text("#focus-start"), "继续专注");
  await page.advance(3 * MINUTE);
  assert.equal(page.text("#focus-timer"), "20:00");
  assert.deepEqual(page.audit(), [{ category: "core", durationMs: 5 * MINUTE, start: began }]);

  await page.click("#focus-start");
  await page.advance(2 * MINUTE);
  await page.click("#focus-reset");
  assert.equal(page.text("#focus-timer"), "25:00");
  assert.equal(page.text("#focus-start"), "开始专注");
  const [session, ...others] = page.stored(SESSIONS);
  assert.equal(others.length, 0);
  assert.deepEqual({ ...session, id: "" }, {
    id: "", start: began, end: began + 10 * MINUTE, plannedMs: 25 * MINUTE, focusedMs: 7 * MINUTE,
    type: "core", types: ["core"], completed: false,
  });
  assert.deepEqual(page.states(), ["focus-started", "focus-paused", "focus-started", "focus-paused", "focus-reset"]);
  assert.deepEqual(page.published().filter(({ action }) => action !== "heartbeat").map(({ action }) => action), ["update", "update", "release"]);
});

test("a reset right after the end does not save the finished session twice", async () => {
  const page = await openTimers();
  await page.click("#focus-start");
  await page.advance(25 * MINUTE + 300);
  await page.click("#focus-reset");
  await page.advance(2000);
  assert.deepEqual(page.stored(SESSIONS).map(({ completed, focusedMs }) => [completed, focusedMs]), [[true, 25 * MINUTE]]);
  assert.equal(page.mode(), "rest");
  await page.click('.mode-tab[data-mode="focus"]');
  await page.click("#focus-start");
  await page.advance(MINUTE);
  await page.click("#focus-reset");
  assert.deepEqual(page.stored(SESSIONS).map(({ completed }) => completed), [true, false]);
});

test("finishing a focus session rings, saves it and opens rest after 900 ms", async () => {
  const page = await openTimers();
  await page.click("#focus-start");
  await page.advance(25 * MINUTE);
  assert.equal(page.text("#focus-timer"), "00:00");
  assert.deepEqual(page.audio, [880, 660, 880]);
  assert.equal(page.stored(SESSIONS)[0].completed, true);
  assert.equal(page.mode(), "focus");
  await page.advance(899);
  assert.equal(page.mode(), "focus");
  await page.advance(1);
  assert.equal(page.mode(), "rest");
  assert.equal(page.$("#audio-focus-rest-prompt").plays, 1);
  assert.equal(page.text("#focus-timer"), "25:00");
  assert.equal(page.text("#focus-start"), "开始专注");
  assert.equal(page.published().at(-1).action, "release");
});

test("switching the work type while focusing splits the time and marks the session as mixed", async () => {
  const page = await openTimers();
  await page.click("#focus-start");
  await page.advance(4 * MINUTE);
  await page.click("#work-type-toggle");
  assert.equal(page.stored("mytimer.workType.v1"), "maintenance");
  await page.advance(6 * MINUTE);
  await page.click("#focus-reset");
  assert.deepEqual(page.audit().map(({ category, durationMs }) => [category, durationMs]), [["core", 4 * MINUTE], ["maintenance", 6 * MINUTE]]);
  assert.equal(page.stored(SESSIONS)[0].type, "mixed");
  assert.deepEqual(page.stored(SESSIONS)[0].types, ["core", "maintenance"]);
});

test("the ten minute checkpoint stores running focus time without interrupting it", async () => {
  const page = await openTimers();
  await page.click("#focus-start");
  await page.advance(10 * MINUTE);
  assert.deepEqual(page.audit().map(({ durationMs }) => durationMs), [10 * MINUTE]);
  assert.equal(page.text("#focus-timer"), "15:00");
  await page.advance(MINUTE);
  await page.click("#focus-pause");
  assert.deepEqual(page.audit().map(({ durationMs }) => durationMs), [10 * MINUTE, MINUTE]);
});

test("a computer that slept past the end finishes the timer when the window gets focus", async () => {
  const page = await openTimers();
  await page.click("#focus-start");
  page.clock.sleep(40 * MINUTE);
  assert.equal(page.text("#focus-timer"), "25:00");
  await page.send("focus");
  assert.equal(page.text("#focus-timer"), "00:00");
  assert.equal(page.stored(SESSIONS)[0].completed, true);
});

test("the focus and rest clocks can be edited only before they start", async () => {
  const page = await openTimers();
  await editClock(page, "#focus-timer", [1, 30, 5]);
  assert.equal(page.text("#focus-timer"), "01:30:05");
  await editClock(page, "#focus-timer", [0, 5, 0], "Escape");
  assert.equal(page.text("#focus-timer"), "01:30:05");
  await editClock(page, "#focus-timer", [0, 0, 0]);
  assert.equal(page.text("#focus-timer"), "01:30:05");
  await editClock(page, "#focus-timer", [9, 0, 0]);
  assert.equal(page.text("#focus-timer"), "04:00:00");

  await page.click("#focus-timer");
  page.$$("#focus-timer input")[0].value = 0;
  page.$$("#focus-timer input")[1].value = 7;
  page.$("#focus-start").focus();
  await page.click("#focus-start");
  assert.equal(page.text("#focus-timer"), "07:00");
  await page.click("#focus-timer");
  assert.equal(page.$$("#focus-timer input").length, 0);

  await editClock(page, "#rest-timer", [0, 3, 30]);
  assert.equal(page.text("#rest-timer"), "03:30");
});

test("rest time is recorded only when rest completes or the user returns to focus", async () => {
  const page = await openTimers();
  await page.click('.mode-tab[data-mode="rest"]');
  const began = page.clock.now();
  await page.click("#rest-start");
  await page.advance(2 * MINUTE);
  await page.click("#rest-pause");
  assert.equal(page.text("#rest-timer"), "13:00");
  assert.equal(page.text("#rest-start"), "继续休息");
  assert.deepEqual(page.audit(), []);
  await page.click("#rest-reset");
  assert.equal(page.text("#rest-timer"), "15:00");
  assert.deepEqual(page.audit(), []);

  await page.click("#rest-start");
  await page.advance(MINUTE);
  await page.click("#rest-return-focus");
  assert.equal(page.mode(), "focus");
  assert.deepEqual(page.audit(), [{ category: "rest", durationMs: MINUTE, start: began + 2 * MINUTE }]);

  await page.click("#rest-start");
  await page.advance(15 * MINUTE);
  assert.equal(page.text("#rest-timer"), "00:00");
  assert.equal(page.$("#rest-start").disabled, true);
  assert.equal(page.audit().at(-1).durationMs, 15 * MINUTE);
  assert.deepEqual(page.audio, [880, 660, 880]);
  assert.deepEqual(page.states(), ["rest-started", "rest-paused", "rest-started", "rest-return-focus", "rest-started", "rest-completed"]);
});

test("a published timer carries the fields the sync lease expects", async () => {
  const page = await openTimers();
  const began = page.clock.now();
  await page.click("#focus-start");
  await page.advance(MINUTE);
  assert.deepEqual(page.published().at(-1), {
    action: "heartbeat",
    timer: {
      mode: "focus", status: "running", targetEndAt: began + 25 * MINUTE, remainingMs: 24 * MINUTE, plannedMs: 25 * MINUTE,
      sessionStartAt: began, segmentStartAt: began, accumulatedMs: MINUTE, workType: "core",
    },
  });
  await page.click("#focus-pause");
  await page.click("#rest-start");
  await page.advance(MINUTE);
  await page.click("#rest-pause");
  assert.deepEqual(page.published().at(-1), {
    action: "update",
    timer: {
      mode: "rest", status: "paused", targetEndAt: null, remainingMs: 14 * MINUTE, plannedMs: 15 * MINUTE,
      sessionStartAt: began + MINUTE, segmentStartAt: null, accumulatedMs: MINUTE, workType: "rest",
    },
  });
});

test("a start is refused while another device holds the timer, and allowed once it is free", async () => {
  const page = await openTimers();
  const claims = [];
  let release;
  page.window.DeepStudyTimerLease = { claim: (timer) => { claims.push(timer); return new Promise((resolve) => { release = resolve; }); } };
  await page.click("#focus-start");
  assert.equal(page.text("#focus-start"), "正在启动…");
  assert.equal(page.text("#timer-sync-status"), "正在启动专注计时…");
  await page.click("#focus-start");
  assert.equal(claims.length, 1);
  release(false);
  await page.settle();
  assert.equal(page.text("#timer-sync-status"), "另一台设备正在计时，本机没有启动。请在账号同步中选择“接管并继续”。");
  assert.equal(page.text("#focus-start"), "开始专注");
  await page.advance(MINUTE);
  assert.equal(page.text("#focus-timer"), "25:00");

  await page.click("#rest-start");
  assert.deepEqual([claims[1].mode, claims[1].workType, claims[1].remainingMs], ["rest", "rest", 15 * MINUTE]);
  release(true);
  await page.settle();
  await page.advance(MINUTE);
  assert.equal(page.text("#rest-timer"), "14:00");
});

test("a start made while the sync service is down says that it runs on this device only", async () => {
  const page = await openTimers();
  page.window.DeepStudyTimerLease = { claim: async () => { void page.send("deepstudy:timer-offline"); return true; } };
  await page.click("#focus-start");
  assert.equal(page.text("#timer-sync-status"), "专注计时已在本机开始；联网后会自动恢复同步。");
  assert.equal(page.$("#timer-sync-status").className, "timer-sync-status warning");
});

test("applying synced data pauses both timers", async () => {
  const page = await openTimers();
  await page.click("#focus-start");
  await page.advance(MINUTE);
  await page.send("deepstudy:before-sync-apply");
  await page.advance(MINUTE);
  assert.equal(page.text("#focus-timer"), "24:00");
  assert.equal(page.stored(TRACKER).at(-1).reason, "sync");

  await page.click("#focus-reset");
  await page.click("#rest-start");
  await page.advance(MINUTE);
  await page.send("deepstudy:before-sync-apply");
  await page.advance(MINUTE);
  assert.equal(page.text("#rest-timer"), "14:00");
});

test("taking over a remote timer continues it here in the right mode", async () => {
  const page = await openTimers();
  const now = page.clock.now();
  await page.send("deepstudy:timer-takeover", { timer: {
    mode: "rest", status: "running", targetEndAt: now + 4 * MINUTE, remainingMs: 9 * MINUTE, plannedMs: 10 * MINUTE, sessionStartAt: now - 6 * MINUTE, accumulatedMs: 6 * MINUTE,
  } });
  assert.equal(page.mode(), "rest");
  assert.equal(page.text("#rest-timer"), "04:00");
  await page.advance(MINUTE);
  assert.equal(page.text("#rest-timer"), "03:00");

  await page.send("deepstudy:timer-takeover", { timer: {
    mode: "focus", status: "paused", targetEndAt: null, remainingMs: 12 * MINUTE, plannedMs: 30 * MINUTE, sessionStartAt: now - 20 * MINUTE, accumulatedMs: 18 * MINUTE, workType: "maintenance",
  } });
  assert.equal(page.mode(), "focus");
  assert.equal(page.text("#focus-timer"), "12:00");
  assert.equal(page.text("#focus-start"), "继续专注");
  await page.click("#focus-start");
  await page.advance(2 * MINUTE);
  await page.click("#focus-reset");
  const session = page.stored(SESSIONS)[0];
  assert.deepEqual([session.start, session.plannedMs, session.focusedMs], [now - 20 * MINUTE, 30 * MINUTE, 20 * MINUTE]);
});

test("the distraction window pauses focus, records the interruption and resumes", async () => {
  const page = await openTimers();
  await page.click("#focus-start");
  await page.advance(MINUTE);
  const shortcut = await page.key(page.document.body, { ctrlKey: true, code: "KeyD", key: "d" });
  assert.equal(shortcut.defaultPrevented, true);
  assert.equal(page.$("#distraction-modal").hidden, false);
  assert.equal(page.text("#modal-timer"), "02:00");
  await page.advance(30000);
  assert.equal(page.text("#modal-timer"), "01:30");
  assert.equal(page.text("#focus-timer"), "24:00");
  await page.click("#modal-continue");
  assert.equal(page.text("#modal-timer"), "+00:30");
  page.$("#modal-distraction-text").value = "手机";
  await page.click("#modal-end");
  assert.equal(page.$("#distraction-modal").hidden, true);
  assert.equal(page.text("#focus-start"), "专注中");
  await page.advance(MINUTE);
  assert.equal(page.text("#focus-timer"), "23:00");
  const [item] = page.stored("mytimer.distractionList.v1");
  assert.deepEqual([item.text, item.durationMs, item.resolved], ["手机", 30000, true]);
  assert.deepEqual(page.audit().map(({ category }) => category), ["core", "distraction"]);
  assert.deepEqual(page.states(), ["focus-started", "focus-paused", "distraction-opened", "distraction-ended", "focus-started"]);
});

test("the distraction window opens only from the focus page, and not while typing", async () => {
  const page = await openTimers();
  await page.key("#plan-input", { ctrlKey: true, code: "KeyD", key: "d" });
  assert.equal(page.$("#distraction-modal").hidden, true);
  await page.click('.mode-tab[data-mode="rest"]');
  await page.emit("onOpenDistraction");
  assert.equal(page.$("#distraction-modal").hidden, true);
  await page.click('.mode-tab[data-mode="focus"]');
  await page.emit("onOpenDistraction");
  assert.equal(page.$("#distraction-modal").hidden, false);
  await page.advance(120000);
  assert.equal(page.text("#modal-timer"), "00:00");
  await page.click("#modal-end");
  assert.equal(page.text("#focus-start"), "开始专注");
});

test("the card view offers a stopwatch that stays on this device", async () => {
  const page = await openTimers();
  let claimed = 0;
  page.window.DeepStudyTimerLease = { claim: async () => { claimed += 1; return true; } };
  await page.click("#open-stopwatch");
  assert.deepEqual(page.callsTo("openTimerWindow"), [["stopwatch"]]);

  await page.emit("onMinimizedChanged", true);
  await page.click("#open-stopwatch");
  assert.equal(page.callsTo("openTimerWindow").length, 1);
  assert.equal(page.text("#focus-timer"), "00:00");
  assert.equal(page.$("#open-stopwatch").getAttribute("aria-pressed"), "true");
  await page.click("#focus-start");
  assert.equal(page.$("#open-countdown").disabled, true);
  await page.advance(70 * MINUTE);
  assert.equal(page.text("#focus-timer"), "01:10:00");
  await page.emit("onMinimizedChanged", false);
  assert.equal(page.text("#focus-timer"), "01:10:00");
  await page.click("#focus-reset");
  assert.equal(page.text("#focus-timer"), "25:00");
  const session = page.stored(SESSIONS)[0];
  assert.deepEqual([session.timerKind, session.completed, session.plannedMs, session.focusedMs], ["stopwatch", true, 70 * MINUTE, 70 * MINUTE]);
  assert.equal(claimed, 0);
  assert.deepEqual(page.published(), []);
});

test("the floating ball follows the timers and stops flashing once acknowledged", async () => {
  const today = "2026-09-20";
  const page = await openTimers({ storage: { "mytimer.dailyPlan.v1": { date: today, tasks: [{ id: "a", text: "写报告", done: false, order: 0 }] } } });
  const ball = () => page.callsTo("updateFocusBall").at(-1)[0];
  await page.emit("onMinimizedChanged", true);
  assert.equal(page.$("#ball-open").disabled, false);
  await page.fire("#ball-open", "click", { detail: 1 });
  assert.equal(page.callsTo("openFocusBall").length, 0, "one click is not enough");
  await page.fire("#ball-open", "dblclick", { detail: 2 });
  assert.deepEqual([page.callsTo("openFocusBall")[0][0].time, page.callsTo("openFocusBall")[0][0].tone], ["25:00", "plain"]);
  assert.deepEqual(page.callsTo("updateFocusBall"), []);

  await page.emit("onFocusBallActiveChanged", true);
  await page.click("#focus-start");
  await page.advance(5 * MINUTE);
  assert.deepEqual(ball(), { music: false, task: "写报告", alert: false, time: "20:00", tone: "core", level: 0.8, paused: false });
  await page.advance(20 * MINUTE);
  assert.deepEqual([ball().alert, ball().tone, ball().time], [true, "core", "00:00"]);
  await page.emit("onFocusBallAcknowledged");
  assert.equal(ball().alert, false);
  await page.advance(1000);
  assert.deepEqual([ball().tone, ball().time], ["rest", "15:00"]);
  await page.emit("onFocusBallActiveChanged", false);
  const sent = page.callsTo("updateFocusBall").length;
  await page.advance(5000);
  assert.equal(page.callsTo("updateFocusBall").length, sent);
});

test("the logo opens the ball from the full view too, and from the keyboard", async () => {
  const page = await openTimers();
  assert.equal(page.$("#ball-open").disabled, false);
  assert.equal(page.$("#ball-open").title, "双击收起为悬浮球");
  await page.fire("#ball-open", "dblclick", { detail: 2 });
  await page.fire("#ball-open", "click", { detail: 0 });
  assert.equal(page.callsTo("openFocusBall").length, 2);
});

test("without a focus session a click on the ball runs a white timer that records nothing", async () => {
  const page = await openTimers();
  let claimed = 0;
  page.window.DeepStudyTimerLease = { claim: async () => { claimed += 1; return true; } };
  const ball = () => page.callsTo("updateFocusBall").at(-1)[0];
  await page.emit("onMinimizedChanged", true);
  await page.click("#open-stopwatch");
  await page.emit("onFocusBallActiveChanged", true);
  assert.deepEqual([ball().time, ball().tone, ball().paused], ["00:00", "plain", false]);
  await page.emit("onFocusBallClicked");
  await page.advance(90000);
  assert.deepEqual([ball().time, ball().tone], ["01:30", "plain"]);
  await page.emit("onFocusBallClicked");
  await page.advance(90000);
  assert.deepEqual([ball().time, ball().paused], ["01:30", true]);
  await page.emit("onFocusBallClicked");
  await page.advance(30000);
  assert.equal(ball().time, "02:00");

  // The main window shows the same timer and can pause, continue and reset it.
  await page.emit("onFocusBallActiveChanged", false);
  assert.equal(page.text("#focus-timer"), "02:00");
  assert.equal(page.$("#plain-timer-note").hidden, false);
  assert.equal(page.text("#focus-start"), "开始专注");
  assert.equal(page.$("#open-countdown").disabled, true);
  await page.click("#focus-pause");
  await page.advance(MINUTE);
  assert.deepEqual([page.text("#focus-timer"), page.text("#focus-pause")], ["02:00", "继续"]);
  await page.click("#focus-pause");
  await page.advance(MINUTE);
  assert.deepEqual([page.text("#focus-timer"), page.text("#focus-pause")], ["03:00", "暂停"]);
  await page.click("#focus-reset");
  assert.equal(page.text("#focus-timer"), "00:00");
  assert.equal(page.$("#plain-timer-note").hidden, true);
  assert.equal(page.$("#open-countdown").disabled, false);

  assert.equal(claimed, 0);
  assert.deepEqual(page.published(), []);
  assert.deepEqual(page.states(), []);
  assert.deepEqual(page.audit(), []);
  assert.equal(page.stored(SESSIONS), null);
});

test("a plain countdown ends with the alarm and returns to its start, without rest", async () => {
  const page = await openTimers();
  const ball = () => page.callsTo("updateFocusBall").at(-1)[0];
  await editClock(page, "#focus-timer", ["0", "2", "0"]);
  await page.emit("onFocusBallActiveChanged", true);
  await page.emit("onFocusBallClicked");
  await page.advance(MINUTE);
  assert.deepEqual([ball().time, ball().tone, ball().level], ["01:00", "plain", 0.5]);
  assert.equal(page.audio.length, 0);
  await page.advance(MINUTE);
  assert.deepEqual([ball().time, ball().tone, ball().alert], ["00:00", "plain", true]);
  assert.ok(page.audio.length > 0);
  await page.emit("onFocusBallAcknowledged");
  await page.advance(2000);
  assert.deepEqual([ball().time, ball().tone, ball().alert], ["02:00", "plain", false]);
  assert.equal(page.mode(), "focus");
  assert.deepEqual(page.states(), []);
  assert.equal(page.stored(SESSIONS), null);
});

test("starting focus ends the plain timer, and then a click pauses and continues the session", async () => {
  const page = await openTimers();
  const ball = () => page.callsTo("updateFocusBall").at(-1)[0];
  await page.emit("onFocusBallActiveChanged", true);
  await page.emit("onFocusBallClicked");
  await page.advance(5 * MINUTE);
  await page.click("#focus-start");
  assert.equal(page.text("#focus-timer"), "25:00");
  assert.equal(page.$("#plain-timer-note").hidden, true);
  await page.advance(MINUTE);
  assert.deepEqual([ball().time, ball().tone], ["24:00", "core"]);
  await page.emit("onFocusBallClicked");
  await page.advance(MINUTE);
  assert.deepEqual([ball().time, ball().tone, ball().paused], ["24:00", "core", true]);
  await page.emit("onFocusBallClicked");
  await page.advance(MINUTE);
  assert.deepEqual([ball().time, ball().paused], ["23:00", false]);
  assert.deepEqual(page.states(), ["focus-started", "focus-paused", "focus-started"]);
  await page.click("#focus-reset");
  assert.equal(page.stored(SESSIONS)[0].focusedMs, 2 * MINUTE);
});

test("on the rest page a click runs the rest timer, and a finished rest returns to focus", async () => {
  const page = await openTimers();
  const ball = () => page.callsTo("updateFocusBall").at(-1)[0];
  await page.click('.mode-tab[data-mode="rest"]');
  await page.emit("onFocusBallActiveChanged", true);
  await page.emit("onFocusBallClicked");
  await page.advance(MINUTE);
  assert.deepEqual([ball().time, ball().tone], ["14:00", "rest"]);
  await page.emit("onFocusBallClicked");
  await page.advance(MINUTE);
  assert.deepEqual([ball().time, ball().paused], ["14:00", true]);
  await page.emit("onFocusBallClicked");
  await page.advance(14 * MINUTE);
  await page.emit("onFocusBallAcknowledged");
  await page.emit("onFocusBallClicked");
  assert.equal(page.mode(), "focus");
  assert.deepEqual([ball().time, ball().tone], ["25:00", "plain"]);
});

test("a click that cannot continue the session opens the main window, which says why", async () => {
  const page = await openTimers();
  await page.click("#focus-start");
  await page.click("#focus-pause");
  page.window.DeepStudyTimerLease = { claim: async () => false };
  await page.emit("onFocusBallActiveChanged", true);
  await page.emit("onFocusBallClicked");
  assert.equal(page.callsTo("closeFocusBall").length, 1);
  assert.equal(page.$("#timer-sync-status").className, "timer-sync-status error");
});

test("a breathing exercise follows its audio and stops with rest", async () => {
  const page = await openTimers();
  await page.click('.mode-tab[data-mode="rest"]');
  await page.click("#rest-start");
  await page.click('.breathing-btn[data-kind="box"]');
  await page.advance(100);
  assert.equal(page.$("#breathing-stage").hidden, false);
  assert.equal(page.$("#audio-breathing").paused, false);
  assert.match(page.text("#breathing-count"), /^语音同步 · /);
  await page.click("#rest-pause");
  assert.equal(page.$("#breathing-stage").hidden, true);
  assert.equal(page.$("#audio-breathing").paused, true);
});

test("the timer panels hidden in the main page keep working", async () => {
  const page = await openTimers();
  await page.click("#sw-start");
  await page.advance(61500);
  await page.click("#sw-lap");
  await page.click("#sw-stop");
  assert.equal(page.text("#sw-time"), "00:01:01.50");
  assert.equal(page.text("#lap-list li"), "#100:01:01.5000:01:01.50");
  await page.click("#sw-reset");
  assert.equal(page.text("#sw-time"), "00:00:00.00");

  await page.type("#cd-m", "2");
  assert.equal(page.text("#cd-time"), "00:02:00");
  await page.click("#cd-start");
  await page.advance(MINUTE);
  await page.click("#cd-pause");
  assert.equal(page.text("#cd-time"), "00:01:00");
  await page.click("#cd-start");
  await page.advance(MINUTE);
  assert.deepEqual(page.audio, [880, 660, 880]);
  assert.equal(page.$("#cd-start").disabled, true);
});

test("the page still shows a single timer when opened with a mode parameter", async () => {
  const page = await openIndexPage({ search: "?mode=countdown" });
  assert.equal(page.document.title, "倒计时");
  assert.equal(page.document.body.classList.contains("timer-window"), true);
  assert.deepEqual(["#gate-view", "#mode-shell", "#timer-only", "#stopwatch-panel", "#countdown-panel"].map((id) => page.$(id).hidden), [true, true, false, true, false]);
});
