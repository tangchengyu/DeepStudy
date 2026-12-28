const path = require("node:path");
const core = require("./focus-ball-core");

const HOVER_POLL_MS = 60;
const DRAG_POLL_MS = 12;
const COLLAPSE_DELAY_MS = 180;
const RAISE_MS = 1000;
// How long a click waits for a second one, from releasing the button to pressing it again.
const DOUBLE_CLICK_MS = 300;
// Reaching for a flashing ball stops the flashing, so the click that follows is not meant for a timer.
const DISMISS_MS = 1000;

function ballWindowOptions(platform) {
  return {
    ...core.windowBounds({ x: 0, y: 0 }),
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    // Lets the transparent margin hang off the screen. Otherwise macOS pushes the whole
    // window back inside and the orb can never reach the edge.
    enableLargerThanScreen: true,
    skipTaskbar: true,
    // Clicking the orb must not take the keyboard away from the app being used.
    focusable: false,
    acceptFirstMouse: true,
    alwaysOnTop: true,
    title: "DeepStudy",
    // Only a non-activating panel can join another app's full-screen Space on macOS.
    ...(platform === "darwin" ? { type: "panel" } : {}),
    // A tool window stays out of Alt+Tab and Task View on Windows.
    ...(platform === "win32" ? { type: "toolbar", thickFrame: false } : {}),
    webPreferences: {
      preload: path.join(__dirname, "focus-ball-preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      // On Windows, turning throttling off makes Electron leave the child window that takes
      // mouse input hidden after hide() and show(). Every press on the reopened orb is then
      // discarded. The page has no timers of its own, so throttling costs nothing.
      backgroundThrottling: platform === "win32",
    },
  };
}

function pinAboveFullScreen(window, platform) {
  window.setAlwaysOnTop(true, "screen-saver");
  if (platform === "darwin") {
    // Without skipTransformProcessType, Electron turns DeepStudy into an accessory
    // app and its Dock icon disappears.
    window.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    });
  }
}

function createFocusBall({
  BrowserWindow,
  screen,
  ipcMain,
  readPosition,
  writePosition,
  onOpenCard,
  onToggle,
  onAcknowledge,
  platform = process.platform,
}) {
  let window = null;
  let shown = false;
  let center = null;
  let state = { ...core.EMPTY_STATE };
  let expanded = false;
  let side = "right";
  let leftAt = 0;
  let hoverTimer = null;
  let raiseTimer = null;
  let drag = null;
  // A click that may still become a double click.
  let pendingClick = null;
  let acknowledgedAt = -Infinity;

  const alive = () => Boolean(window) && !window.isDestroyed();
  const fromBall = (event) => alive() && event.sender === window.webContents;

  function areaFor(point) {
    return screen.getDisplayNearestPoint({ x: Math.round(point.x), y: Math.round(point.y) }).bounds;
  }

  function send() {
    if (alive()) window.webContents.send("ball:view", { ...state, expanded, side });
  }

  function place(nextCenter) {
    center = nextCenter;
    if (alive()) window.setBounds(core.windowBounds(center));
  }

  function setExpanded(next) {
    if (expanded === next) return;
    if (next) side = core.expandSide(center, areaFor(center));
    expanded = next;
    send();
  }

  // The page cannot rely on :hover: the window is click-through outside the orb and
  // usually belongs to an inactive app. Reading the cursor works on every platform.
  function pollHover() {
    if (!alive() || drag) return;
    const over = core.hitTest(screen.getCursorScreenPoint(), center, side, expanded);
    window.setIgnoreMouseEvents(!over);
    if (over) {
      leftAt = 0;
      setExpanded(true);
      if (state.alert) {
        acknowledgedAt = Date.now();
        onAcknowledge();
      }
      return;
    }
    if (!expanded) return;
    leftAt ||= Date.now();
    if (Date.now() - leftAt >= COLLAPSE_DELAY_MS) setExpanded(false);
  }

  function moveDrag() {
    if (!drag || !alive()) return;
    const cursor = screen.getCursorScreenPoint();
    if (!drag.moved) {
      if (!core.isDrag(drag.cursor, cursor)) return;
      drag.moved = true;
      setExpanded(false);
    }
    place(core.clampCenter({
      x: drag.center.x + cursor.x - drag.cursor.x,
      y: drag.center.y + cursor.y - drag.cursor.y,
    }, areaFor(cursor)));
  }

  // On Windows every always-on-top window shares one band and the last one raised wins,
  // so clicking the taskbar would bury the orb for good. This does not take focus.
  function raise() {
    if (alive()) window.moveTop();
  }

  function press() {
    stopDrag();
    const firstClick = pendingClick;
    if (firstClick) clearTimeout(firstClick.timer);
    pendingClick = null;
    drag = {
      cursor: screen.getCursorScreenPoint(), center: { ...center }, moved: false, timer: null,
      firstClick, dismisses: Date.now() - acknowledgedAt < DISMISS_MS,
    };
    drag.timer = setInterval(moveDrag, DRAG_POLL_MS);
  }

  function stopDrag() {
    if (!drag) return false;
    moveDrag();
    clearInterval(drag.timer);
    const { moved } = drag;
    drag = null;
    if (moved) writePosition(center);
    return moved;
  }

  function release() {
    const { firstClick, dismisses } = drag;
    const moved = stopDrag();
    if (firstClick && !moved) return onOpenCard();
    if (firstClick) singleClick(firstClick);
    if (moved) return;
    const click = { dismisses };
    click.timer = setTimeout(() => {
      pendingClick = null;
      singleClick(click);
    }, DOUBLE_CLICK_MS);
    pendingClick = click;
  }

  function cancel() {
    const firstClick = drag?.firstClick;
    stopDrag();
    if (firstClick) singleClick(firstClick);
  }

  function singleClick(click) {
    if (!click.dismisses) onToggle();
  }

  function keepVisible() {
    if (center) place(core.clampCenter(center, areaFor(center)));
  }

  function create() {
    window = new BrowserWindow(ballWindowOptions(platform));
    const created = window;
    created.setMenuBarVisibility?.(false);
    pinAboveFullScreen(created, platform);
    created.setIgnoreMouseEvents(true);
    created.webContents.on("did-finish-load", send);
    created.on("closed", () => {
      if (window !== created) return;
      stopPolling();
      window = null;
    });
    return created.loadFile(path.join(__dirname, "focus-ball.html"));
  }

  function stopPolling() {
    clearInterval(hoverTimer);
    hoverTimer = null;
    clearInterval(raiseTimer);
    raiseTimer = null;
    if (drag) clearInterval(drag.timer);
    drag = null;
    if (pendingClick) clearTimeout(pendingClick.timer);
    pendingClick = null;
  }

  async function show() {
    if (!alive()) await create();
    if (!alive()) return false;
    const saved = center || readPosition();
    const start = core.isPoint(saved) ? saved : core.defaultCenter(screen.getPrimaryDisplay().workArea);
    expanded = false;
    leftAt = 0;
    place(core.clampCenter(start, areaFor(start)));
    send();
    window.showInactive();
    shown = true;
    stopPolling();
    hoverTimer = setInterval(pollHover, HOVER_POLL_MS);
    if (platform === "win32") raiseTimer = setInterval(raise, RAISE_MS);
    return true;
  }

  function hide() {
    stopPolling();
    shown = false;
    expanded = false;
    if (alive()) window.hide();
  }

  function update(nextState) {
    const next = core.normalizeState(nextState);
    if (JSON.stringify(next) === JSON.stringify(state)) return;
    state = next;
    send();
  }

  // A press can still arrive after the ball was put away, for example the third of three quick clicks.
  ipcMain.on("ball:press", (event) => { if (fromBall(event) && shown) press(); });
  ipcMain.on("ball:release", (event) => { if (fromBall(event) && drag) release(); });
  ipcMain.on("ball:cancel", (event) => { if (fromBall(event)) cancel(); });
  screen.on("display-removed", keepVisible);
  screen.on("display-metrics-changed", keepVisible);

  return {
    show,
    hide,
    update,
  };
}

module.exports = { ballWindowOptions, createFocusBall, pinAboveFullScreen };
