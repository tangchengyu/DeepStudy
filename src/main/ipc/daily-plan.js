const { cleanString } = require("../clean-string");

/**
 * Daily plan channels. The plan itself lives in the main window, so adding a task only
 * passes it on.
 */
function registerDailyPlanIpc({ ipcMain, addToDailyPlan }) {
  ipcMain.handle("daily-plan:add-task", (_event, payload = {}) => {
    const title = cleanString(payload.title || payload.text, "");
    if (!title) throw new Error("任务名称不能为空。");
    addToDailyPlan({
      text: title,
      priority: Boolean(payload.priority),
    });
    return true;
  });
}

module.exports = { registerDailyPlanIpc };
