/**
 * Shows due reminders in the tray, the taskbar, the main window and a system notification.
 * @param {{ Notification: typeof Electron.Notification, tray: object, getMainWindow: () => Electron.BrowserWindow|undefined, translate: (text: string) => string, onOpen: () => void }} options
 *   onOpen runs when the notification is clicked.
 */
function createReminderAlerts({ Notification, tray, getMainWindow, translate, onOpen }) {
  function show(due) {
    tray.setAlerting(true);
    getMainWindow()?.flashFrame(true);
    getMainWindow()?.webContents.send("reminders:due", due);
    if (Notification.isSupported()) {
      const notification = new Notification({ title: translate("长期任务提醒"), body: due.map((task) => task.title).join(translate("、")), silent: true });
      notification.on("click", onOpen);
      notification.show();
    }
  }

  function clear() {
    tray.setAlerting(false);
    getMainWindow()?.flashFrame(false);
    getMainWindow()?.webContents.send("reminders:cleared");
  }

  return { show, clear };
}

module.exports = { createReminderAlerts };
