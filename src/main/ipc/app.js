const { cleanString } = require("../clean-string");

const FREE_API_TUTORIAL_URL = "https://my.feishu.cn/docx/Sr9RdRzFaop9BSxBgcAcdxDonOc";

/** App-wide channels: preferences, settings, updates and exporting text. */
function registerAppIpc({ ipcMain, app, shell, windows, appPreferences, aiClient, updates, textFileExport }) {
  ipcMain.handle("app:get-preferences", () => appPreferences.get());
  ipcMain.handle("app:save-preferences", (_event, preferences) => appPreferences.save(preferences));
  ipcMain.handle("app:test-api-config", (_event, input) => aiClient.testApiConfiguration(input));
  ipcMain.handle("app:update-current-version", () => app.getVersion());
  ipcMain.handle("app:update-check", () => updates.check());
  ipcMain.handle("app:update-install", () => updates.install());
  ipcMain.handle("app:open-settings", (_event, section = "general") => {
    windows.openSettings(cleanString(section, "general"));
    return true;
  });
  ipcMain.handle("app:open-free-api-tutorial", () =>
    shell.openExternal(FREE_API_TUTORIAL_URL),
  );
  ipcMain.handle("dialog:save-file", (_event, payload) => textFileExport.save(payload));
}

module.exports = { registerAppIpc };
