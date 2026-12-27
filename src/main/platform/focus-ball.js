const { createFocusBall } = require("../../../renderer/focus-ball-window");

/**
 * Swaps the main window for the floating focus ball and back.
 * @param {{
 *   BrowserWindow: typeof Electron.BrowserWindow, screen: Electron.Screen, ipcMain: Electron.IpcMain,
 *   positions: object, windows: object,
 * }} options
 */
function createFocusBallController({ BrowserWindow, screen, ipcMain, positions, windows }) {
  let focusBall;

  // Created on first use, because that also registers the ball's own channels.
  function getFocusBall() {
    focusBall ||= createFocusBall({
      BrowserWindow,
      screen,
      ipcMain,
      readPosition: positions.read,
      writePosition: positions.write,
      onOpenCard: windows.showMainWindow,
      onAcknowledge: () => windows.sendToMainWindow("ball:acknowledged"),
    });
    return focusBall;
  }

  /**
   * Shows the ball and hides the main window.
   * @returns {Promise<boolean>} false when there is no main window or the ball could not appear
   */
  async function open(state) {
    const mainWindow = windows.getMainWindow();
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    const ball = getFocusBall();
    ball.update(state);
    if (!await ball.show()) return false;
    mainWindow.hide();
    windows.sendToMainWindow("ball:active-changed", true);
    return true;
  }

  /** Hides the ball, for example because the main window is back. */
  function close() {
    if (!focusBall?.isVisible()) return;
    focusBall.hide();
    windows.sendToMainWindow("ball:active-changed", false);
  }

  /** Passes the current timer state to an existing ball. */
  function update(state) {
    focusBall?.update(state);
  }

  return { open, close, update };
}

module.exports = { createFocusBallController };
