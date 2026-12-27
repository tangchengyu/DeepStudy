/** Daily planner AI channels: connection settings and chat. */
function registerPlannerIpc({ ipcMain, aiSettings, aiClient }) {
  ipcMain.handle("planner:get-config", () => aiSettings.getPublic("planner"));
  ipcMain.handle("planner:save-config", (_event, settings) =>
    aiSettings.save(settings),
  );
  ipcMain.handle("planner:delete-api-profile", (_event, profileId) =>
    aiSettings.deleteProfile(profileId),
  );
  ipcMain.handle("planner:chat", (_event, payload) =>
    aiClient.requestPlannerReply(payload),
  );
}

module.exports = { registerPlannerIpc };
