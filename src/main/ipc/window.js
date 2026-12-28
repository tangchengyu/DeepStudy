/** Window channels: always on top, the card view, timer windows and the focus ball. */
function registerWindowIpc({ ipcMain, windows, focusBall }) {
  ipcMain.handle("window:toggle-always-on-top", (event) => windows.toggleAlwaysOnTop(event.sender));
  ipcMain.handle("window:get-always-on-top", (event) => windows.isAlwaysOnTop(event.sender));
  ipcMain.handle("window:auto-minimize", (event) => windows.enterCardView(event.sender));
  ipcMain.handle("window:auto-restore", (event) => windows.leaveCardView(event.sender));
  ipcMain.handle("window:open-timer", (_event, mode) => windows.openTimerWindow(mode));

  // Only the main window may show, feed or replace the ball.
  ipcMain.handle("ball:open", (event, state) =>
    event.sender === windows.getMainWindow()?.webContents ? focusBall.open(state) : false,
  );
  ipcMain.on("ball:update", (event, state) => {
    if (event.sender === windows.getMainWindow()?.webContents) focusBall.update(state);
  });
  ipcMain.on("ball:close", (event) => {
    if (event.sender === windows.getMainWindow()?.webContents) windows.showMainWindow();
  });
}

module.exports = { registerWindowIpc };
