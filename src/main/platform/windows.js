const path = require("path");

const DEFAULT_WINDOW_WIDTH = 1180;
const DEFAULT_WINDOW_HEIGHT = 780;
// With fractional display scaling on Windows, the card view is a few pixels larger than
// the minimum size, and changes again when it moves to a display with another scale.
const CARD_SIZE_TOLERANCE = 8;
// Crossing displays also reports a wrong size for a moment before the window is rescaled.
const CARD_RESIZE_SETTLE_MS = 150;

function showWhenReady(window, fallbackMs = 5000) {
  let shown = false;
  const show = () => {
    if (shown || window.isDestroyed()) return;
    shown = true;
    window.show();
  };
  window.once("ready-to-show", show);
  window.webContents.once("did-finish-load", () => setTimeout(show, 50));
  setTimeout(show, fallbackMs).unref?.();
}

function attachWindowLoadDiagnostics(window, label) {
  window.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL) => {
    console.warn(`${label} failed to load ${validatedURL}: ${errorCode} ${errorDescription}`);
  });
  window.webContents.on("render-process-gone", (_event, details) => {
    console.warn(`${label} renderer exited: ${details.reason}`);
    if (!window.isDestroyed()) window.reload();
  });
}

/**
 * Creates and controls the main window, the long-task window and the timer windows.
 * @param {{
 *   BrowserWindow: typeof Electron.BrowserWindow, appRoot: string, appIcon: object,
 *   runWhenAppReady: (callback: () => unknown) => Promise<unknown>,
 *   isQuitting: () => boolean, translate: (text: string) => string, onMainWindowShown: () => void, onLongTasksOpening: () => void,
 * }} options
 *   isQuitting decides whether closing the main window hides it or really closes it.
 *   onMainWindowShown runs when the app brings the main window up. The "show" event is no
 *   substitute: macOS also sends it, late, after a window has left full screen.
 */
function createWindows({ BrowserWindow, appRoot, appIcon, runWhenAppReady, isQuitting, translate, onMainWindowShown, onLongTasksOpening }) {
  let mainWindow;
  let longTasksWindow;
  let _minimizedByCode = false;
  const timerWindows = new Map(); // keyed by mode: "stopwatch" | "countdown"

  function isTimerWindow(win) {
    for (const tw of timerWindows.values()) {
      if (tw === win) return true;
    }
    return false;
  }

  // "normal" is the ordinary window level on macOS: the window would not float at all
  // and isAlwaysOnTop() would keep reporting false, so it could never be switched off.
  function alwaysOnTopLevel(win) {
    if (process.platform === "darwin") return isTimerWindow(win) ? "torn-off-menu" : "floating";
    return isTimerWindow(win) ? "floating" : "normal";
  }

  function createMainWindow() {
    mainWindow = new BrowserWindow({
      width: 1180,
      height: 780,
      minWidth: 520,
      minHeight: 420,
      resizable: true,
      title: "DeepStudy",
      backgroundColor: "#f0f7f4",
      icon: appIcon.filePath(),
      webPreferences: {
        preload: path.join(appRoot, "preload.js"),
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });

    mainWindow.loadFile(path.join(appRoot, "renderer", "index.html"));
    mainWindow.setMenuBarVisibility(false);
    mainWindow.webContents.on("before-input-event", (event, input) => {
      if (
        input.type === "keyDown" &&
        input.control &&
        input.key.toLowerCase() === "d"
      ) {
        event.preventDefault();
        mainWindow.webContents.send("focus:open-distraction");
      }
    });
    mainWindow.on("close", (event) => {
      if (isQuitting()) return;
      event.preventDefault();
      mainWindow.hide();
    });
    let resizeTimer = null;
    mainWindow.on("resize", () => {
      // Guard: don't react when resize is triggered by autoMinimize
      if (_minimizedByCode) return;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(leaveCardViewIfEnlarged, CARD_RESIZE_SETTLE_MS);
    });
    return mainWindow;
  }

  function leaveCardViewIfEnlarged() {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const [w, h] = mainWindow.getSize();
    const [minW, minH] = mainWindow.getMinimumSize();
    if (w > minW + CARD_SIZE_TOLERANCE || h > minH + CARD_SIZE_TOLERANCE) {
      sendToMainWindow("window:minimized-changed", false);
    }
  }

  /** Creates the main window unless it exists. */
  function ensureMainWindow() {
    if (!mainWindow || mainWindow.isDestroyed()) createMainWindow();
  }

  /** Brings the main window to the front, creating it if needed. Failures are only logged. */
  function showMainWindow() {
    void bringMainWindowToFront().catch((error) => {
      console.warn("Unable to show the main window:", error);
    });
  }

  function bringMainWindowToFront() {
    return runWhenAppReady(() => {
      ensureMainWindow();
      if (mainWindow.isMinimized()) mainWindow.restore();
      const wasAlwaysOnTop = mainWindow.isAlwaysOnTop();
      mainWindow.show();
      onMainWindowShown();
      if (process.platform === "win32") {
        mainWindow.setAlwaysOnTop(true, "screen-saver");
        setTimeout(() => {
          if (!mainWindow || mainWindow.isDestroyed()) return;
          mainWindow.setAlwaysOnTop(wasAlwaysOnTop, "normal");
          mainWindow.focus();
        }, 120).unref?.();
      }
      mainWindow.moveTop?.();
      mainWindow.focus();
      return mainWindow;
    });
  }

  /** Sends to the main window; does nothing when it is gone. */
  function sendToMainWindow(channel, ...args) {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, ...args);
  }

  /** Opens the settings of the main window at the given section. */
  function openSettings(section) {
    ensureMainWindow();
    mainWindow.show();
    onMainWindowShown();
    mainWindow.focus();
    mainWindow.webContents.send("app:open-settings", section);
  }

  /** Opens the long-task window, or focuses it when it is already open. @returns {true} */
  function openLongTasksWindow() {
    onLongTasksOpening();
    if (longTasksWindow && !longTasksWindow.isDestroyed()) {
      longTasksWindow.show();
      longTasksWindow.focus();
      return true;
    }
    longTasksWindow = new BrowserWindow({
      width: 1080,
      height: 760,
      minWidth: 820,
      minHeight: 600,
      show: false,
      title: translate("长期任务备忘录"),
      backgroundColor: "#f0f7f4",
      icon: appIcon.filePath(),
      webPreferences: { preload: path.join(appRoot, "preload.js"), contextIsolation: true, nodeIntegration: false },
    });
    longTasksWindow.setMenuBarVisibility(false);
    attachWindowLoadDiagnostics(longTasksWindow, "Long tasks window");
    showWhenReady(longTasksWindow);
    longTasksWindow.on("closed", () => { longTasksWindow = null; });
    longTasksWindow.loadFile(path.join(appRoot, "renderer", "long-tasks.html"));
    return true;
  }

  /**
   * Opens a separate timer. Each mode has at most one window.
   * @param {"stopwatch" | "countdown"} mode
   * @returns {true}
   * @throws {Error} for any other mode
   */
  function openTimerWindow(mode) {
    if (!["stopwatch", "countdown"].includes(mode)) {
      throw new Error("Unsupported timer mode.");
    }

    // Reuse existing timer window for this mode
    const existing = timerWindows.get(mode);
    if (existing && !existing.isDestroyed()) {
      existing.show();
      existing.focus();
      return true;
    }

    const timerWindow = new BrowserWindow({
      width: 460,
      height: 580,
      minWidth: 420,
      minHeight: 520,
      show: false,
      alwaysOnTop: true,
      title: translate(mode === "stopwatch" ? "秒表" : "倒计时"),
      backgroundColor: "#f0f7f4",
      icon: appIcon.filePath(),
      webPreferences: {
        preload: path.join(appRoot, "preload.js"),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    timerWindow.setMenuBarVisibility(false);
    timerWindows.set(mode, timerWindow);
    timerWindow.setAlwaysOnTop(true, alwaysOnTopLevel(timerWindow));
    attachWindowLoadDiagnostics(timerWindow, "Timer window");
    showWhenReady(timerWindow, 3000);
    timerWindow.on("closed", () => {
      if (timerWindows.get(mode) === timerWindow) {
        timerWindows.delete(mode);
      }
    });
    timerWindow.loadFile(path.join(appRoot, "renderer", "timer.html"), {
      query: { mode },
    });
    return true;
  }

  /** @returns {boolean} the new state of the sender's window */
  function toggleAlwaysOnTop(sender) {
    const targetWindow = BrowserWindow.fromWebContents(sender);
    if (targetWindow && !targetWindow.isDestroyed()) {
      const current = targetWindow.isAlwaysOnTop();
      // Timer windows (秒表/倒计时) get higher priority level,
      // so they can stay on top above the main DeepStudy window
      targetWindow.setAlwaysOnTop(!current, alwaysOnTopLevel(targetWindow));
      return !current;
    }
    return false;
  }

  /** @returns {boolean} whether the sender's window stays on top */
  function isAlwaysOnTop(sender) {
    const targetWindow = BrowserWindow.fromWebContents(sender);
    return targetWindow && !targetWindow.isDestroyed() ? targetWindow.isAlwaysOnTop() : false;
  }

  /** Shrinks the sender's window to the card view. @returns {boolean} false when it is gone */
  function enterCardView(sender) {
    const targetWindow = BrowserWindow.fromWebContents(sender);
    if (targetWindow && !targetWindow.isDestroyed()) {
      // If maximized, unmaximize first so setSize takes effect cleanly
      if (targetWindow.isMaximized()) targetWindow.unmaximize();
      _minimizedByCode = true;
      targetWindow.setSize(targetWindow.getMinimumSize()[0], targetWindow.getMinimumSize()[1]);
      targetWindow.center();
      targetWindow.webContents.send("window:minimized-changed", true);
      // Clear guard after resize events settle
      setTimeout(() => { _minimizedByCode = false; }, 500);
      return true;
    }
    return false;
  }

  /** Returns the sender's window to its default size. @returns {boolean} false when it is gone */
  function leaveCardView(sender) {
    const targetWindow = BrowserWindow.fromWebContents(sender);
    if (targetWindow && !targetWindow.isDestroyed()) {
      _minimizedByCode = true;
      targetWindow.setSize(DEFAULT_WINDOW_WIDTH, DEFAULT_WINDOW_HEIGHT);
      targetWindow.center();
      targetWindow.webContents.send("window:minimized-changed", false);
      setTimeout(() => { _minimizedByCode = false; }, 500);
      return true;
    }
    return false;
  }

  return {
    getMainWindow: () => mainWindow,
    getLongTasksWindow: () => longTasksWindow,
    ensureMainWindow,
    showMainWindow,
    sendToMainWindow,
    openSettings,
    openLongTasksWindow,
    openTimerWindow,
    toggleAlwaysOnTop,
    isAlwaysOnTop,
    enterCardView,
    leaveCardView,
  };
}

module.exports = { createWindows };
