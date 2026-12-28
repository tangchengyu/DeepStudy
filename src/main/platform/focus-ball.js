const { createFocusBall } = require("../../../renderer/focus-ball-window");

// Only a guard: "leave-full-screen" normally arrives when the animation ends.
const LEAVE_FULL_SCREEN_MS = 3000;

// Hiding a full-screen window on macOS leaves its Space behind as an empty black screen.
function leaveFullScreen(window) {
  if (!window.isFullScreen()) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, LEAVE_FULL_SCREEN_MS);
    window.once("leave-full-screen", () => {
      clearTimeout(timer);
      resolve();
    });
    window.setFullScreen(false);
  });
}

/**
 * Swaps the main window for the floating focus ball and back.
 * @param {{
 *   BrowserWindow: typeof Electron.BrowserWindow, screen: Electron.Screen, ipcMain: Electron.IpcMain,
 *   positions: object, windows: object,
 * }} options
 */
function createFocusBallController({ BrowserWindow, screen, ipcMain, positions, windows }) {
  let focusBall;
  // Which of the two should be on screen. Asking the windows is unreliable while they change.
  let ballWanted = false;

  // Created on first use, because that also registers the ball's own channels.
  function getFocusBall() {
    focusBall ||= createFocusBall({
      BrowserWindow,
      screen,
      ipcMain,
      readPosition: positions.read,
      writePosition: positions.write,
      onOpenCard: windows.showMainWindow,
      onToggle: () => windows.sendToMainWindow("ball:clicked"),
      onAcknowledge: () => windows.sendToMainWindow("ball:acknowledged"),
    });
    return focusBall;
  }

  /**
   * Shows the ball and hides the main window.
   * @returns {Promise<boolean>} false when there is no main window, the ball could not appear,
   *   or the main window was asked for in the meantime
   */
  async function open(state) {
    const mainWindow = windows.getMainWindow();
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    ballWanted = true;
    await leaveFullScreen(mainWindow);
    if (mainWindow.isDestroyed() || !ballWanted) return false;
    const ball = getFocusBall();
    ball.update(state);
    const shown = await ball.show();
    if (!shown || !ballWanted) {
      ballWanted = false;
      ball.hide();
      return false;
    }
    mainWindow.hide();
    windows.sendToMainWindow("ball:active-changed", true);
    return true;
  }

  /** Hides the ball because the main window is back. */
  function close() {
    if (!ballWanted) return;
    ballWanted = false;
    focusBall?.hide();
    windows.sendToMainWindow("ball:active-changed", false);
  }

  /** Passes the current timer state to an existing ball. */
  function update(state) {
    focusBall?.update(state);
  }

  return { open, close, update };
}

module.exports = { createFocusBallController };
