const { cleanString } = require("../clean-string");

/** Long-task channels: the board, note images, reminders, the AI chat and dragging into the daily plan. */
function registerLongTasksIpc({ ipcMain, longTasks, longTaskAi, aiSettings, reminders, openWindow }) {
  let currentLongTaskDrag = null;

  ipcMain.handle("long-tasks:open", openWindow);
  ipcMain.handle("long-tasks:list", () => longTasks.list());
  ipcMain.handle("long-tasks:save", (_event, input) => longTasks.save(input));
  ipcMain.handle("long-tasks:save-image", (_event, payload) => longTasks.saveImage(payload));
  ipcMain.handle("long-tasks:discard-image", (_event, id) => longTasks.discardImage(id));
  ipcMain.handle("long-tasks:import-image-path", (_event, sourcePath) => longTasks.importImage(sourcePath));
  ipcMain.handle("long-tasks:read-image", (_event, id) => longTasks.readImage(id));
  ipcMain.handle("long-tasks:delete", (_event, id) => longTasks.remove(id));
  ipcMain.handle("long-tasks:complete", (_event, id) => longTasks.complete(id));
  ipcMain.handle("long-tasks:undo-complete", (_event, task) => longTasks.undoComplete(task));
  ipcMain.handle("long-tasks:reorder", (_event, updates) => longTasks.reorder(updates));
  ipcMain.handle("long-tasks:apply-operations", (_event, operations) => longTasks.applyOperations(operations));
  ipcMain.handle("long-tasks:move-to-daily-plan", (_event, payload = {}) => longTasks.moveToDailyPlan(payload.id));
  ipcMain.handle("reminders:acknowledge", () => reminders.acknowledge());

  ipcMain.handle("long-tasks:chat", (_event, payload) => longTaskAi.propose(payload));
  ipcMain.handle("long-tasks:get-config", () => aiSettings.getPublic("long-tasks"));
  ipcMain.handle("long-tasks:save-config", (_event, settings) => aiSettings.save(settings, "long-tasks"));
  ipcMain.handle("long-tasks:delete-api-profile", (_event, profileId) => aiSettings.deleteProfile(profileId, "long-tasks"));

  // The board and the main window cannot see each other's drag data, so it passes through here.
  ipcMain.handle("long-tasks:set-drag-payload", (_event, payload = {}) => {
    currentLongTaskDrag = {
      id: cleanString(payload.id),
      title: cleanString(payload.title),
      startedAt: Date.now(),
    };
    return true;
  });
  ipcMain.handle("long-tasks:get-drag-payload", () => {
    if (!currentLongTaskDrag || Date.now() - currentLongTaskDrag.startedAt > 30000) return null;
    return currentLongTaskDrag;
  });
}

module.exports = { registerLongTasksIpc };
