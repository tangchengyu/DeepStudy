const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { startMainProcess } = require("./helpers/main-process");

const root = path.resolve(__dirname, "..");
const byLevel = (h) => h.take("setAlwaysOnTop").map(([, label, value, level]) => [label.split("#")[0], value, level]);

test("the main window loads the app with a sandboxed preload and existing files", async (t) => {
  const h = await startMainProcess(t);
  const main = h.main();
  assert.equal(main.file, path.join(root, "renderer", "index.html"));
  assert.equal(main.options.webPreferences.preload, path.join(root, "preload.js"));
  assert.ok(fs.existsSync(main.options.icon), "the window icon must exist");
  assert.deepEqual({ ...main.options.webPreferences, preload: null }, { preload: null, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false });
  assert.deepEqual([main.options.width, main.options.height, main.options.minWidth, main.options.minHeight, main.options.backgroundColor], [1180, 780, 520, 420, "#f0f7f4"]);
});

test("Ctrl+D opens the distraction dialog from the main window", async (t) => {
  const h = await startMainProcess(t);
  h.take();
  let prevented = 0;
  const press = (input) => h.main().webContents.emit("before-input-event", { preventDefault: () => { prevented += 1; } }, input);
  press({ type: "keyDown", control: true, key: "D" });
  press({ type: "keyUp", control: true, key: "d" });
  press({ type: "keyDown", control: false, key: "d" });
  assert.equal(prevented, 1);
  assert.deepEqual(h.take("send").map(([, , channel]) => channel), ["focus:open-distraction"]);
});

test("closing the main window hides it until the app is quitting", async (t) => {
  const h = await startMainProcess(t);
  const main = h.main();
  assert.equal(main.close(), true);
  assert.equal(main.visible, false);
  h.trays[0].menu.at(-1).click();
  assert.deepEqual(h.take("app.quit"), [["app.quit"]]);
  assert.equal(main.close(), false);
});

for (const platform of ["win32", "darwin"]) test(`the tray offers the same menu and brings the window back on ${platform}`, async (t) => {
  const onWindows = platform === "win32";
  const h = await startMainProcess(t, { platform });
  assert.deepEqual(h.take("tray.menu", "tray.setToolTip"), [["tray.setToolTip", "DeepStudy"], ["tray.menu", ["打开 DeepStudy", "长期任务", "separator", "退出"]]]);
  const [tray] = h.trays;
  h.main().close();
  h.main().minimized = true;
  h.take();
  tray.emit("click");
  await h.settle();
  assert.deepEqual(h.take().map(([name]) => name), onWindows ? ["restore", "show", "setAlwaysOnTop", "moveTop", "focus"] : ["restore", "show", "moveTop", "focus"]);
  if (onWindows) {
    t.mock.timers.tick(120);
    assert.deepEqual(h.take().map(([name, , ...args]) => [name, ...args]), [["setAlwaysOnTop", false, "normal"], ["focus"]]);
  }
  tray.menu[1].click();
  assert.ok(h.window("长期任务备忘录"));
});

test("a second launch and macOS activation show the main window, creating it if needed", async (t) => {
  const h = await startMainProcess(t);
  h.main().destroy();
  h.app.emit("second-instance");
  await h.settle();
  assert.ok(h.main());
  h.main().close();
  h.app.emit("activate");
  await h.settle();
  assert.equal(h.main().visible, true);
});

test("the card view shrinks to the minimum size and ignores its own resize", async (t) => {
  const h = await startMainProcess(t);
  h.main().maximized = true;
  h.take();
  assert.equal(await h.invoke("window:auto-minimize"), true);
  assert.deepEqual(h.take().map(([name, , ...rest]) => [name, ...rest]), [["unmaximize"], ["setSize", 520, 420], ["center"], ["send", "window:minimized-changed", [true]]]);
  t.mock.timers.tick(500);
  assert.deepEqual(h.take("send"), []);
  h.main().setSize(528, 428);
  t.mock.timers.tick(150);
  assert.deepEqual(h.take("send"), [], "scaling noise does not leave the card view");
  h.main().setSize(529, 420);
  t.mock.timers.tick(149);
  assert.deepEqual(h.take("send"), []);
  t.mock.timers.tick(1);
  assert.deepEqual(h.take("send").map(([, , channel, args]) => [channel, args[0]]), [["window:minimized-changed", false]]);
  assert.equal(await h.invoke("window:auto-restore"), true);
  assert.deepEqual(h.take().map(([name, , ...rest]) => [name, ...rest]), [["setSize", 1180, 780], ["center"], ["send", "window:minimized-changed", [false]]]);
  assert.equal(await h.invokeFrom({ webContents: {} }, "window:auto-minimize"), false);
  assert.equal(await h.invokeFrom({ webContents: {} }, "window:auto-restore"), false);
});

for (const platform of ["win32", "darwin"]) test(`timer windows open once per mode and float above the main window on ${platform}`, async (t) => {
  const h = await startMainProcess(t, { platform });
  await assert.rejects(h.invoke("window:open-timer", "habit"), { message: "Unsupported timer mode." });
  h.take();
  assert.equal(await h.invoke("window:open-timer", "stopwatch"), true);
  const timer = h.window("秒表");
  assert.equal(timer.file, path.join(root, "renderer", "timer.html"));
  assert.deepEqual(h.take("loadFile")[0].slice(2), ["timer.html", { query: { mode: "stopwatch" } }]);
  assert.deepEqual([timer.options.width, timer.options.height, timer.options.alwaysOnTop, timer.options.show], [460, 580, true, false]);
  timer.emit("ready-to-show");
  assert.equal(timer.visible, true);
  h.take();
  await h.invoke("window:open-timer", "stopwatch");
  assert.deepEqual(h.take().map(([name]) => name), ["show", "focus"]);
  assert.equal(await h.invokeFrom(timer, "window:get-always-on-top"), true);
  assert.equal(await h.invokeFrom(timer, "window:toggle-always-on-top"), false);
  assert.equal(await h.invoke("window:toggle-always-on-top"), true);
  assert.deepEqual(byLevel(h), platform === "darwin" ? [["秒表", false, "torn-off-menu"], ["DeepStudy", true, "floating"]] : [["秒表", false, "floating"], ["DeepStudy", true, "normal"]]);
  timer.destroy();
  await h.invoke("window:open-timer", "stopwatch");
  assert.notEqual(h.window("秒表"), timer);
  await h.invoke("window:open-timer", "countdown");
  assert.ok(h.window("倒计时"));
  t.mock.timers.tick(3000);
  assert.equal(h.window("倒计时").visible, true, "it appears even if the page never reports ready");
  assert.equal(await h.invokeFrom({ webContents: {} }, "window:toggle-always-on-top"), false);
  assert.equal(await h.invokeFrom({ webContents: {} }, "window:get-always-on-top"), false);
});

test("the long-task window is reused, reloads after a crash and reopens after closing", async (t) => {
  const h = await startMainProcess(t);
  t.mock.method(console, "warn", () => {});
  assert.equal(await h.invoke("long-tasks:open"), true);
  const first = h.window("长期任务备忘录");
  assert.equal(first.file, path.join(root, "renderer", "long-tasks.html"));
  assert.deepEqual([first.options.width, first.options.height, first.options.minWidth, first.options.minHeight, first.options.show], [1080, 760, 820, 600, false]);
  first.webContents.emit("did-finish-load");
  t.mock.timers.tick(50);
  assert.equal(first.visible, true);
  h.take();
  await h.invoke("long-tasks:open");
  assert.deepEqual(h.take().map(([name]) => name), ["show", "focus"]);
  first.webContents.emit("render-process-gone", {}, { reason: "crashed" });
  assert.deepEqual(h.take().map(([name]) => name), ["reload"]);
  first.destroy();
  await h.invoke("app:save-preferences", { language: "en-US" });
  assert.deepEqual(h.take("send").map(([, label]) => label.split("#")[0]), ["DeepStudy"]);
  await h.invoke("long-tasks:open");
  assert.notEqual(h.window("长期任务备忘录"), first);
});

test("opening settings shows the main window and names the section", async (t) => {
  const h = await startMainProcess(t);
  h.main().destroy();
  h.take();
  assert.equal(await h.invoke("app:open-settings", " api "), true);
  await h.invoke("app:open-settings");
  await h.invoke("app:open-settings", 5);
  assert.deepEqual(h.take("send").map(([, , channel, args]) => [channel, args[0]]), [["app:open-settings", "api"], ["app:open-settings", "general"], ["app:open-settings", "general"]]);
  await h.invoke("app:open-free-api-tutorial");
  assert.deepEqual(h.take("openExternal"), [["openExternal", "https://my.feishu.cn/docx/Sr9RdRzFaop9BSxBgcAcdxDonOc"]]);
});

test("the focus ball replaces the main window and goes away when it returns", async (t) => {
  const h = await startMainProcess(t, { files: { "focus-ball.json": { x: 300, y: 300 } } });
  h.take();
  const state = { time: "25:00", tone: "core", alert: false };
  assert.equal(h.electron.ipcMain.listenerCount("ball:press"), 0, "ball channels appear with the first ball");
  assert.equal(await h.invokeFrom({ webContents: {} }, "ball:open", state), false);
  assert.equal(await h.invoke("ball:open", state), true);
  assert.equal(h.main().visible, false);
  assert.equal(h.electron.ipcMain.listenerCount("ball:press"), 1);
  const ball = h.windows.at(-1);
  const views = () => h.take("send").filter(([, label]) => label === ball.label).length;
  assert.deepEqual(h.take("send").filter(([, label]) => label === h.main().label).map(([, , channel, args]) => [channel, args[0]]), [["ball:active-changed", true]]);
  h.electron.ipcMain.emit("ball:update", { sender: {} }, { ...state, time: "24:00" });
  assert.equal(views(), 0, "only the main window may update the ball");
  h.electron.ipcMain.emit("ball:update", { sender: h.main().webContents }, { ...state, time: "24:00" });
  assert.equal(views(), 1);
  const click = () => ["ball:press", "ball:release"].forEach((channel) => h.electron.ipcMain.emit(channel, { sender: ball.webContents }));
  click();
  t.mock.timers.tick(300);
  assert.equal(h.main().visible, false, "a single click stays with the ball");
  assert.deepEqual(h.take("send").filter(([, label]) => label === h.main().label).map(([, , channel]) => channel), ["ball:clicked"]);
  click();
  click();
  await h.settle();
  assert.equal(h.main().visible, true);
  assert.equal(ball.visible, false);
  assert.deepEqual(h.take("send").filter(([, label]) => label === h.main().label).map(([, , channel, args]) => [channel, args[0]]), [["ball:active-changed", false]]);

  await h.invoke("ball:open", state);
  h.electron.ipcMain.emit("ball:press", { sender: ball.webContents });
  Object.assign(h.cursor, { x: 760, y: 650 });
  h.electron.ipcMain.emit("ball:release", { sender: ball.webContents });
  assert.deepEqual(h.readJson("focus-ball.json"), { x: 360, y: 250 }, "a dragged ball remembers its place");
  assert.equal(h.main().visible, false, "dragging does not open the main window");
  h.electron.ipcMain.emit("ball:close", { sender: ball.webContents });
  await h.settle();
  assert.equal(h.main().visible, false, "only the main window may put the ball away");
  h.electron.ipcMain.emit("ball:close", { sender: h.main().webContents });
  await h.settle();
  assert.deepEqual([h.main().visible, ball.visible], [true, false]);
  h.main().destroy();
  assert.equal(await h.invokeFrom(ball, "ball:open", state), false);
});

test("a full-screen window leaves full screen before the focus ball replaces it", async (t) => {
  const h = await startMainProcess(t);
  h.main().fullScreen = true;
  h.take();
  const opening = h.invoke("ball:open", { time: "25:00", tone: "plain" });
  await h.settle();
  assert.deepEqual([h.main().fullScreen, h.main().visible], [false, true]);
  h.main().emit("leave-full-screen");
  assert.equal(await opening, true);
  assert.equal(h.main().visible, false);
});

test("a late show event after leaving full screen does not put the focus ball away", async (t) => {
  const h = await startMainProcess(t);
  const state = { time: "25:00", tone: "plain" };
  await h.invoke("ball:open", state);
  const ball = h.windows.at(-1);
  for (let round = 0; round < 2; round += 1) {
    h.app.emit("activate");
    await h.settle();
    assert.deepEqual([h.main().visible, ball.visible], [true, false]);
    h.main().fullScreen = true;
    const opening = h.invoke("ball:open", state);
    await h.settle();
    h.main().emit("leave-full-screen");
    assert.equal(await opening, true);
    h.take();
    h.main().emit("show");
    assert.deepEqual([h.main().visible, ball.visible], [false, true]);
    assert.deepEqual(h.take("send"), [], "the page still counts the ball as open");
  }
});

test("every way back to the main window puts the focus ball away", async (t) => {
  const h = await startMainProcess(t);
  const state = { time: "25:00", tone: "plain" };
  const ways = {
    dock: () => h.app.emit("activate"),
    "second start": () => h.app.emit("second-instance"),
    tray: () => h.trays[0].emit("click"),
    settings: () => h.invoke("app:open-settings", "api"),
  };
  for (const [name, comeBack] of Object.entries(ways)) {
    await h.invoke("ball:open", state);
    const ball = h.windows.at(-1);
    // The system may not have caught up with the new window yet.
    ball.isVisible = () => false;
    assert.equal(h.main().visible, false, name);
    await comeBack();
    await h.settle();
    assert.deepEqual([h.main().visible, ball.visible], [true, false], name);
  }
});

test("asking for the main window while it leaves full screen keeps it", async (t) => {
  const h = await startMainProcess(t);
  h.main().fullScreen = true;
  const opening = h.invoke("ball:open", { time: "25:00", tone: "plain" });
  await h.settle();
  h.app.emit("activate");
  await h.settle();
  h.main().emit("leave-full-screen");
  assert.equal(await opening, false);
  assert.equal(h.main().visible, true);
});
