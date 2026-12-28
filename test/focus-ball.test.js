const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const core = require("../renderer/focus-ball-core");
const { ballWindowOptions, createFocusBall, pinAboveFullScreen } = require("../renderer/focus-ball-window");

const root = path.join(__dirname, "..");
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), "utf8");
const DISPLAY = { x: 0, y: 0, width: 1440, height: 900 };

function focus(overrides = {}) {
  return {
    running: false, started: false, kind: "", elapsedMs: 0,
    remainingMs: 1500000, totalMs: 1500000, workType: "core", ...overrides,
  };
}
function rest(overrides = {}) {
  return { running: false, started: false, remainingMs: 900000, totalMs: 900000, ...overrides };
}
function describe(overrides = {}) {
  return core.describeBall({ activeMode: "focus", focus: focus(), rest: rest(), breathing: null, ...overrides });
}

test("ball time shows hours only when needed", () => {
  assert.equal(core.formatBallTime(1500000), "25:00");
  assert.equal(core.formatBallTime(5400000), "1:30:00");
  assert.equal(core.formatBallTime(-5), "00:00");
});

test("the first task is the first one that is not done, in plan order", () => {
  assert.equal(core.firstOpenTask([
    { text: "third", order: 2, done: false },
    { text: "done", order: 0, done: true },
    { text: "second", order: 1, done: false },
  ]), "second");
  assert.equal(core.firstOpenTask([{ text: "done", done: true }]), "");
  assert.equal(core.firstOpenTask(undefined), "");
});

test("ball colour follows work type, breathing exercise and rest", () => {
  assert.equal(describe().tone, "core");
  assert.equal(describe({ focus: focus({ workType: "maintenance" }) }).tone, "maintenance");
  assert.equal(describe({ activeMode: "rest" }).tone, "rest");
  const breathing = (kind) => ({ kind, remainingMs: 60000, totalMs: 120000 });
  assert.equal(describe({ activeMode: "rest", breathing: breathing("box") }).tone, "box");
  assert.equal(describe({ activeMode: "rest", breathing: breathing("wim") }).tone, "wim");
});

test("a timer without a focus session is white, whatever the work type", () => {
  assert.equal(describe({ focus: focus({ plain: true }) }).tone, "plain");
  const view = describe({ focus: focus({ plain: true, started: true, workType: "maintenance", kind: "stopwatch", elapsedMs: 5000 }) });
  assert.deepEqual([view.tone, view.time, view.paused], ["plain", "00:05", true]);
  assert.equal(core.normalizeState(view).tone, "plain");
});

test("the timer that a click acts on is the one the ball shows", () => {
  const source = (overrides) => core.ballSource({ activeMode: "focus", focus: focus(), rest: rest(), breathing: null, ...overrides });
  const breathing = { kind: "box", remainingMs: 60000, totalMs: 120000 };
  assert.equal(source(), "focus");
  assert.equal(source({ activeMode: "habit" }), "focus");
  assert.equal(source({ activeMode: "rest" }), "rest");
  assert.equal(source({ breathing }), "breathing");
  assert.equal(source({ breathing, rest: rest({ running: true }) }), "rest");
  assert.equal(source({ activeMode: "rest", focus: focus({ running: true }) }), "focus");
});

test("stopwatch counts up without a level; both other choices count down", () => {
  const stopwatch = describe({ focus: focus({ running: true, started: true, kind: "stopwatch", elapsedMs: 65000 }) });
  assert.equal(stopwatch.time, "01:05");
  assert.equal(stopwatch.level, null);
  for (const kind of ["", "countdown"]) {
    const view = describe({ focus: focus({ running: true, started: true, kind, remainingMs: 750000 }) });
    assert.equal(view.time, "12:30");
    assert.equal(view.level, 0.5);
  }
});

test("a running rest timer wins over the breathing clock, and running focus over an idle rest page", () => {
  const breathing = { kind: "box", remainingMs: 60000, totalMs: 120000 };
  assert.equal(describe({ breathing }).time, "01:00");
  assert.equal(describe({ breathing, rest: rest({ running: true, remainingMs: 300000 }) }).time, "05:00");
  assert.equal(describe({ activeMode: "rest", focus: focus({ running: true, remainingMs: 600000 }) }).time, "10:00");
});

test("a finished timer holds at zero in its own colour until acknowledged", () => {
  const view = describe({ activeMode: "rest", alert: "maintenance" });
  assert.deepEqual([view.time, view.tone, view.alert], ["00:00", "maintenance", true]);
});

test("paused is shown only for a session that has started", () => {
  assert.equal(describe().paused, false);
  assert.equal(describe({ focus: focus({ started: true }) }).paused, true);
});

test("ball state from the page is validated", () => {
  assert.deepEqual(core.normalizeState({ time: "<b>", tone: "x", level: 9, alert: "yes", task: 5 }), {
    time: "00:00", tone: "core", level: 1, paused: false, music: false, alert: false, task: "5",
  });
  assert.equal(core.normalizeState(null).time, "00:00");
});

test("the capsule opens toward the side with room and only counts as hit when open", () => {
  assert.equal(core.expandSide({ x: 700, y: 400 }, DISPLAY), "right");
  assert.equal(core.expandSide({ x: 1376, y: 400 }, DISPLAY), "left");
  const center = { x: 700, y: 400 };
  assert.equal(core.hitTest({ x: 720, y: 410 }, center, "right", false), true);
  assert.equal(core.hitTest({ x: 850, y: 400 }, center, "right", false), false);
  assert.equal(core.hitTest({ x: 850, y: 400 }, center, "right", true), true);
  assert.equal(core.hitTest({ x: 550, y: 400 }, center, "right", true), false);
  assert.equal(core.hitTest({ x: 550, y: 400 }, center, "left", true), true);
});

test("the ball window pins above full-screen apps without hiding the Dock icon", () => {
  const calls = [];
  const window = {
    setAlwaysOnTop: (...args) => calls.push(["top", ...args]),
    setVisibleOnAllWorkspaces: (...args) => calls.push(["spaces", ...args]),
  };
  pinAboveFullScreen(window, "darwin");
  assert.deepEqual(calls, [
    ["top", true, "screen-saver"],
    ["spaces", true, { visibleOnFullScreen: true, skipTransformProcessType: true }],
  ]);
  calls.length = 0;
  pinAboveFullScreen(window, "win32");
  assert.deepEqual(calls, [["top", true, "screen-saver"]]);
  assert.equal(ballWindowOptions("darwin").type, "panel");
  assert.equal(ballWindowOptions("darwin").enableLargerThanScreen, true);
  assert.equal(ballWindowOptions("win32").type, "toolbar");
  assert.equal("type" in ballWindowOptions("linux"), false);
  assert.equal(ballWindowOptions("win32").skipTaskbar, true);
});

function harness(t, { position = { x: 700, y: 400 }, platform = "darwin" } = {}) {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const cursor = { x: 0, y: 0 };
  const opened = [];
  let toggled = 0;
  const saved = [];
  let acknowledged = 0;
  let instance;
  class FakeWindow {
    constructor() {
      instance = this;
      this.visible = false;
      this.views = [];
      this.raised = 0;
      this.webContents = Object.assign(new EventEmitter(), { send: (_channel, view) => this.views.push(view) });
    }
    isDestroyed() { return false; }
    isVisible() { return this.visible; }
    setBounds(bounds) { this.bounds = bounds; }
    setIgnoreMouseEvents(value) { this.ignoring = value; }
    setAlwaysOnTop() {}
    moveTop() { this.raised += 1; }
    setVisibleOnAllWorkspaces() {}
    showInactive() { this.visible = true; }
    hide() { this.visible = false; }
    on() {}
    loadFile() { return Promise.resolve(); }
  }
  const ipcMain = new EventEmitter();
  const screen = Object.assign(new EventEmitter(), {
    getCursorScreenPoint: () => ({ ...cursor }),
    getDisplayNearestPoint: () => ({ bounds: DISPLAY }),
    getPrimaryDisplay: () => ({ workArea: DISPLAY }),
  });
  const ball = createFocusBall({
    BrowserWindow: FakeWindow,
    screen,
    ipcMain,
    readPosition: () => position,
    writePosition: (value) => saved.push(value),
    onOpenCard: () => opened.push(true),
    onToggle: () => { toggled += 1; },
    onAcknowledge: () => { acknowledged += 1; },
    platform,
  });
  return {
    ball, saved, opened,
    window: () => instance,
    acknowledged: () => acknowledged,
    toggled: () => toggled,
    click() { this.emit("ball:press"); this.emit("ball:release"); },
    move: (x, y) => { Object.assign(cursor, { x, y }); t.mock.timers.tick(60); },
    tick: (ms) => t.mock.timers.tick(ms),
    emit: (channel, sender = instance.webContents) => ipcMain.emit(channel, { sender }),
  };
}

test("hover expands the ball, leaving collapses it, and empty margins stay click-through", async (t) => {
  const h = harness(t);
  await h.ball.show();
  h.move(10, 10);
  assert.equal(h.window().ignoring, true);
  h.move(700, 400);
  assert.equal(h.window().ignoring, false);
  assert.equal(h.window().views.at(-1).expanded, true);
  h.move(10, 10);
  h.tick(300);
  assert.equal(h.window().ignoring, true);
  assert.equal(h.window().views.at(-1).expanded, false);
});

test("press and release without moving toggles the timer; moving drags and remembers the place", async (t) => {
  const h = harness(t);
  await h.ball.show();
  h.move(700, 400);
  h.emit("ball:press");
  h.move(702, 401);
  h.emit("ball:release");
  assert.equal(h.toggled(), 0, "a second click may still follow");
  h.tick(300);
  assert.equal(h.toggled(), 1);
  assert.equal(h.opened.length, 0);
  assert.equal(h.saved.length, 0);

  h.move(700, 400);
  h.emit("ball:press");
  h.move(600, 500);
  h.emit("ball:release");
  h.tick(1000);
  assert.equal(h.toggled(), 1);
  assert.equal(h.opened.length, 0);
  assert.deepEqual(h.saved, [{ x: 600, y: 500 }]);
  assert.deepEqual(h.window().bounds, core.windowBounds({ x: 600, y: 500 }));
});

test("a double click opens the card and leaves the timer alone", async (t) => {
  const h = harness(t);
  await h.ball.show();
  h.move(700, 400);
  h.click();
  h.tick(200);
  h.click();
  h.tick(1000);
  assert.deepEqual([h.opened.length, h.toggled()], [1, 0]);

  h.click();
  h.tick(400);
  h.click();
  h.tick(400);
  assert.deepEqual([h.opened.length, h.toggled()], [1, 2], "two slow clicks are two single clicks");
});

test("a click followed at once by a drag still counts as a click", async (t) => {
  const h = harness(t);
  await h.ball.show();
  h.move(700, 400);
  h.click();
  h.emit("ball:press");
  h.move(600, 500);
  h.emit("ball:release");
  h.tick(1000);
  assert.deepEqual([h.opened.length, h.toggled(), h.saved.length], [0, 1, 1]);

  h.click();
  h.emit("ball:press");
  h.emit("ball:cancel");
  h.tick(1000);
  assert.deepEqual([h.opened.length, h.toggled()], [0, 2]);
});

test("a click does nothing once the ball is hidden", async (t) => {
  const h = harness(t);
  await h.ball.show();
  h.move(700, 400);
  h.click();
  h.ball.hide();
  h.tick(1000);
  assert.equal(h.toggled(), 0);
});

test("the click that reaches for a flashing ball only stops the flashing", async (t) => {
  const h = harness(t);
  await h.ball.show();
  h.ball.update({ time: "00:00", tone: "plain", alert: true });
  h.move(700, 400);
  h.ball.update({ time: "25:00", tone: "plain", alert: false });
  h.click();
  h.tick(1000);
  assert.deepEqual([h.acknowledged(), h.toggled()], [1, 0]);
  h.click();
  h.tick(300);
  assert.equal(h.toggled(), 1);
});

test("on Windows the ball keeps coming back above the taskbar while it is shown", async (t) => {
  const h = harness(t, { platform: "win32" });
  await h.ball.show();
  h.tick(3000);
  assert.equal(h.window().raised, 3);
  h.ball.hide();
  h.tick(3000);
  assert.equal(h.window().raised, 3);
});

test("macOS does not need the ball to be raised again", async (t) => {
  const h = harness(t);
  await h.ball.show();
  h.tick(3000);
  assert.equal(h.window().raised, 0);
});

test("a reopened ball still receives mouse presses on Windows", () => {
  // With throttling off, Electron keeps the input child window hidden after hide() and show().
  assert.equal(ballWindowOptions("win32").webPreferences.backgroundThrottling, true);
  assert.equal(ballWindowOptions("darwin").webPreferences.backgroundThrottling, false);
});

test("the whole ball can be grabbed, including the open capsule", () => {
  const page = read("renderer", "focus-ball.js");
  for (const type of ["pointerdown", "pointerup", "pointercancel"]) {
    assert.match(page, new RegExp(`ball\\.addEventListener\\("${type}"`));
  }
});

test("the card view tolerates the size rounding of fractional display scaling", () => {
  const main = read("src", "main", "platform", "windows.js");
  assert.match(main, /w > minW \+ CARD_SIZE_TOLERANCE \|\| h > minH \+ CARD_SIZE_TOLERANCE/);
  assert.match(main, /setTimeout\(leaveCardViewIfEnlarged, CARD_RESIZE_SETTLE_MS\)/);
});

test("the ball ignores presses that come from another page", async (t) => {
  const h = harness(t);
  await h.ball.show();
  h.emit("ball:press", {});
  h.emit("ball:release", {});
  h.tick(1000);
  assert.deepEqual([h.opened.length, h.toggled()], [0, 0]);
});

test("a position saved on a display that is gone comes back into view", async (t) => {
  const h = harness(t, { position: { x: 5000, y: -900 } });
  await h.ball.show();
  assert.deepEqual(h.window().bounds, core.windowBounds({ x: 1408, y: 32 }));
});

test("hovering a flashing ball acknowledges the reminder", async (t) => {
  const h = harness(t);
  await h.ball.show();
  h.ball.update({ time: "00:00", tone: "core", alert: true });
  h.move(10, 10);
  assert.equal(h.acknowledged(), 0);
  h.move(700, 400);
  assert.equal(h.acknowledged(), 1);
});

test("focus starts without a duration dialog and long sessions keep their hours", () => {
  const focusModeJs = read("renderer", "features", "focus", "focus-mode.js");
  const html = read("renderer", "index.html");
  assert.doesNotMatch(html, /focus-duration-modal/);
  assert.match(focusModeJs, /display\.textContent = formatFlexibleClock\(isStopwatch\(\) \? elapsedMs\(\) : remaining\)/);
  assert.match(focusModeJs, /const granted = isStopwatch\(\) \|\| await claimActiveTimer/);
  assert.match(read("renderer", "features", "navigation", "window-controls.js"), /if \(getActiveMode\(\) === "habit"\) switchMode\("focus"\)/);
});

test("a click that arrives after the ball was put away does nothing", async (t) => {
  const h = harness(t);
  await h.ball.show();
  h.click();
  h.click();
  assert.equal(h.opened.length, 1);
  h.ball.hide();
  h.click();
  h.tick(1000);
  assert.deepEqual([h.opened.length, h.toggled()], [1, 0]);
  await h.ball.show();
  h.click();
  h.tick(300);
  assert.equal(h.toggled(), 1);
});

test("always on top uses a floating level on macOS", () => {
  assert.match(read("src", "main", "platform", "windows.js"), /process\.platform === "darwin"\) return isTimerWindow\(win\) \? "torn-off-menu" : "floating"/);
});

test("new card view copy exists in both languages", () => {
  const i18n = read("renderer", "i18n.js");
  for (const key of ["editFocusDuration", "openFocusBall", "openFocusBallTip", "plainTimerNote", "resumeTimer", "stopwatchKindTip", "countdownKindTip", "timerKindLocked"]) {
    assert.equal(i18n.match(new RegExp(`\\b${key}:`, "g"))?.length, 2, key);
  }
});
