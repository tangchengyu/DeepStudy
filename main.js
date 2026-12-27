const { app, BrowserWindow, ipcMain, dialog, safeStorage, Tray, Menu, Notification, nativeImage, powerMonitor, screen, shell, net } = require("electron");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createAppReadyRunner } = require("./renderer/app-lifecycle");
const {
  createCredentialStore,
  createDesktopSyncService,
  createLegacyBackupStore,
  createStateStore,
} = require("./renderer/desktop-sync-service");
const { registerAppIpc } = require("./src/main/ipc/app");
const { registerDailyPlanIpc } = require("./src/main/ipc/daily-plan");
const { registerLongTasksIpc } = require("./src/main/ipc/long-tasks");
const { registerNoiseIpc } = require("./src/main/ipc/noise");
const { registerPlannerIpc } = require("./src/main/ipc/planner");
const { registerSyncIpc } = require("./src/main/ipc/sync");
const { registerWindowIpc } = require("./src/main/ipc/window");
const { createAiClient } = require("./src/main/services/ai-client");
const { createAiPrompts } = require("./src/main/services/ai-prompts");
const { createAiSettingsService } = require("./src/main/services/ai-settings-service");
const { createAppPreferencesService } = require("./src/main/services/app-preferences-service");
const { createLongTaskAiService } = require("./src/main/services/long-task-ai-service");
const { createLongTaskService } = require("./src/main/services/long-task-service");
const { createNoiseService } = require("./src/main/services/noise-service");
const { createReminderService } = require("./src/main/services/reminder-service");
const { createAiSettingsRepository } = require("./src/main/repositories/ai-settings-repository");
const { createAppPreferencesRepository } = require("./src/main/repositories/app-preferences-repository");
const { translateMessage } = require("./renderer/message-translations");
const { createLocalizedIpcMain } = require("./src/main/ipc/localized-ipc");
const { createFocusBallPositionRepository } = require("./src/main/repositories/focus-ball-position-repository");
const { createLongTaskImageRepository } = require("./src/main/repositories/long-task-image-repository");
const { createLongTaskRepository } = require("./src/main/repositories/long-task-repository");
const { createNoiseRepository } = require("./src/main/repositories/noise-repository");
const { createAppIcon } = require("./src/main/platform/app-icon");
const { createAppTray } = require("./src/main/platform/tray");
const { createFocusBallController } = require("./src/main/platform/focus-ball");
const { createReminderAlerts } = require("./src/main/platform/reminder-alerts");
const { createTextFileExport } = require("./src/main/platform/text-file-export");
const { createTurnstile } = require("./src/main/platform/turnstile");
const { createUpdates } = require("./src/main/platform/updates");
const { createWindows } = require("./src/main/platform/windows");

const APP_USER_MODEL_ID = "com.deepstudy.focus";
const APP_DATA_DIR_NAME = "deepstudy";

const productionUserDataPath = path.join(app.getPath("appData"), APP_DATA_DIR_NAME);
const requestedTestUserData = cleanTestUserDataPath(
  process.env.DEEPSTUDY_TEST_USER_DATA,
  process.env.DEEPSTUDY_TEST_MODE,
  productionUserDataPath,
);
app.setPath("userData", requestedTestUserData || productionUserDataPath);

function cleanTestUserDataPath(value, testMode, productionPath) {
  if (!value) return "";
  if (testMode !== "1") throw new Error("DEEPSTUDY_TEST_USER_DATA requires DEEPSTUDY_TEST_MODE=1.");
  const resolved = path.resolve(value);
  if (resolved === path.parse(resolved).root) throw new Error("Refusing to use a filesystem root as test userData.");
  const temporaryRoot = path.resolve(os.tmpdir());
  const relativeToTemp = path.relative(temporaryRoot, resolved);
  if (!relativeToTemp || relativeToTemp.startsWith("..") || path.isAbsolute(relativeToTemp)) {
    throw new Error("Test userData must be a descendant of the OS temporary directory.");
  }
  if (resolved.toLowerCase() === path.resolve(productionPath).toLowerCase()) {
    throw new Error("Refusing to use the production DeepStudy profile for a test.");
  }
  return resolved;
}

const userDataPath = app.getPath("userData");
// A hint for avoiding interactive Keychain reads after reinstall, never an auth check.
function macInstallationId() {
  if (process.platform !== "darwin") return "";
  try {
    const stat = fs.statSync(process.execPath);
    return [app.getVersion(), stat.dev, stat.ino, stat.mtimeMs].join("-");
  } catch { return ""; }
}
const syncCredentialStore = createCredentialStore({
  fs,
  filePath: path.join(userDataPath, "sync-credentials.json"),
  safeStorage,
  installationId: macInstallationId(),
});
const syncStateStore = createStateStore({
  fs,
  filePath: path.join(userDataPath, "sync-device.json"),
});
const legacyBackupStore = createLegacyBackupStore({
  fs,
  userDataPath,
  longTasksFilePath: path.join(userDataPath, "long-tasks.json"),
});
let syncContractPromise;
const desktopSyncService = createDesktopSyncService({
  fetch: (...args) => net.fetch(...args),
  credentialStore: syncCredentialStore,
  stateStore: syncStateStore,
  hashSnapshot: async (records) => {
    syncContractPromise ||= import("./packages/sync-contract/index.js");
    return (await syncContractPromise).snapshotHash(records);
  },
});

if (process.platform === "win32") {
  app.setAppUserModelId(APP_USER_MODEL_ID);
}

const gotTheLock = app.requestSingleInstanceLock();
const runWhenAppReady = createAppReadyRunner(app);

if (!gotTheLock) {
  app.exit(0);
  process.exit(0);
}

let quitting = false;

function quit() {
  quitting = true;
  app.quit();
}

const appPreferences = createAppPreferencesService({
  repository: createAppPreferencesRepository({ userDataPath }),
  onChanged: (preferences) => {
    windows.getMainWindow()?.webContents.send("app:preferences-changed", preferences);
    windows.getLongTasksWindow()?.webContents.send("app:preferences-changed", preferences);
    tray.refreshLanguage();
  },
});
const translate = (message) => translateMessage(message, appPreferences.get().language);
const localizedIpcMain = createLocalizedIpcMain({ ipcMain, translate });
const aiPrompts = createAiPrompts({ getLanguage: () => appPreferences.get().language });
const aiSettings = createAiSettingsService({
  repository: createAiSettingsRepository({ userDataPath }),
  prompts: aiPrompts,
  safeStorage,
});
const aiClient = createAiClient({ fetch: (...args) => net.fetch(...args), aiSettings, prompts: aiPrompts });

function broadcastLongTasks(tasks) {
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send("long-tasks:changed", tasks);
}

const longTasks = createLongTaskService({
  repository: createLongTaskRepository({ userDataPath }),
  images: createLongTaskImageRepository({ userDataPath }),
  onChanged: broadcastLongTasks,
  onCompleted: (task) => windows.getMainWindow()?.webContents.send("long-tasks:completed", task),
  onCompletionUndone: (task) => windows.getMainWindow()?.webContents.send("long-tasks:completion-undone", task),
});
const longTaskAi = createLongTaskAiService({ longTasks, aiSettings, prompts: aiPrompts, aiClient });
const reminders = createReminderService({
  longTasks,
  onDue: (due) => reminderAlerts.show(due),
  onAcknowledged: () => reminderAlerts.clear(),
});
const appIcon = createAppIcon({ appRoot: __dirname, nativeImage });
const windows = createWindows({
  BrowserWindow,
  appRoot: __dirname,
  appIcon,
  runWhenAppReady,
  isQuitting: () => quitting,
  translate,
  onMainWindowShown: () => focusBall.close(),
  onLongTasksOpening: reminders.acknowledge,
});
const tray = createAppTray({
  Tray,
  Menu,
  nativeImage,
  appIcon,
  translate,
  onOpen: windows.showMainWindow,
  onOpenLongTasks: windows.openLongTasksWindow,
  onQuit: quit,
});
const reminderAlerts = createReminderAlerts({
  Notification,
  tray,
  getMainWindow: windows.getMainWindow,
  translate,
  onOpen: windows.openLongTasksWindow,
});
const focusBall = createFocusBallController({
  BrowserWindow,
  screen,
  ipcMain,
  positions: createFocusBallPositionRepository({ userDataPath }),
  windows,
});
const updates = createUpdates({ app, shell, fetch: (...args) => net.fetch(...args), quit });
const turnstile = createTurnstile({ shell, translate });
const noise = createNoiseService({ repository: createNoiseRepository({ userDataPath }) });
const textFileExport = createTextFileExport({ dialog, getMainWindow: windows.getMainWindow, translate });

registerLongTasksIpc({ ipcMain: localizedIpcMain, longTasks, longTaskAi, aiSettings, reminders, openWindow: () => windows.openLongTasksWindow() });
registerDailyPlanIpc({ ipcMain: localizedIpcMain, addToDailyPlan: (task) => windows.getMainWindow()?.webContents.send("daily-plan:add-task", task) });
registerSyncIpc({ ipcMain, desktopSyncService, syncCredentialStore, legacyBackupStore, turnstile, onLongTasksChanged: broadcastLongTasks });
registerWindowIpc({ ipcMain, windows, focusBall });
registerPlannerIpc({ ipcMain: localizedIpcMain, aiSettings, aiClient });
registerAppIpc({ ipcMain: localizedIpcMain, app, shell, windows, appPreferences, aiClient, updates, textFileExport });
registerNoiseIpc({ ipcMain: localizedIpcMain, noise });

app.on("second-instance", () => {
  windows.showMainWindow();
});

runWhenAppReady(() => {
  windows.ensureMainWindow();
  tray.create();
  reminders.check();
  setInterval(reminders.check, 30000);
  powerMonitor.on("resume", reminders.check);
  const testExitMs = Number(process.env.DEEPSTUDY_TEST_EXIT_AFTER_MS);
  if (requestedTestUserData && Number.isFinite(testExitMs) && testExitMs > 0) {
    setTimeout(quit, testExitMs);
  }
}).catch((error) => {
  console.error("DeepStudy failed to finish starting:", error);
  app.quit();
});

app.on("window-all-closed", () => {
  if (process.platform !== "win32" && quitting) app.quit();
});

app.on("activate", () => {
  windows.showMainWindow();
});

app.on("before-quit", () => { quitting = true; });
