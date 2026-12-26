const { app, BrowserWindow, ipcMain, dialog, safeStorage, Tray, Menu, Notification, nativeImage, powerMonitor, screen, shell, net } = require("electron");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { createAppReadyRunner } = require("./renderer/app-lifecycle");
const { withSyncError } = require("./renderer/sync-ipc-result");

function handleSyncIpc(channel, handler) {
  ipcMain.handle(channel, withSyncError(handler));
}
const {
  createCredentialStore,
  createDesktopSyncService,
  createLegacyBackupStore,
  createStateStore,
} = require("./renderer/desktop-sync-service");
const { createFocusBall } = require("./renderer/focus-ball-window");
const { importLocalImage, writeBufferAtomically } = require("./renderer/local-image-import");
const { waitForTurnstileCallback } = require("./renderer/turnstile-callback-server");
const {
  RELEASES_API_URL,
  RELEASES_ATOM_URL,
  releasesFromAtom,
  selectLatestUpdate,
} = require("./renderer/update-checker");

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

const syncUserDataPath = app.getPath("userData");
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
  filePath: path.join(syncUserDataPath, "sync-credentials.json"),
  safeStorage,
  installationId: macInstallationId(),
});
const syncStateStore = createStateStore({
  fs,
  filePath: path.join(syncUserDataPath, "sync-device.json"),
});
const legacyBackupStore = createLegacyBackupStore({
  fs,
  userDataPath: syncUserDataPath,
  longTasksFilePath: path.join(syncUserDataPath, "long-tasks.json"),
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

const {
  formatApiResponsePreview,
  sanitizeChatHistory,
  upsertApiProfile,
} = require("./renderer/planner-utils");
const { dueTasks, extractJson, fallbackAiOperationsFromText, normalizeAiOperations, normalizeTask } = require("./renderer/long-task-utils");

const DEFAULT_PLANNER_SETTINGS = {
  mode: "api",
  api: { baseUrl: "https://openrouter.ai/api/v1", model: "nvidia/nemotron-3-super-120b-a12b:free" },
};
const DEFAULT_DAILY_SYSTEM_PROMPT = [
  "You help turn a short chat into a practical daily plan for a desktop timer app.",
  "Reply in the same language as the user, defaulting to Simplified Chinese.",
  "Keep the response concise and action-oriented.",
  "When you suggest tasks to add, end with a section named exactly PLAN_ITEMS:",
  "Use one plain-text bullet per task under PLAN_ITEMS. Do not use JSON, arrays, brackets, or code blocks in PLAN_ITEMS.",
  "Each task should be specific, short, and suitable for a checklist.",
  "Split sequential user plans into separate checklist tasks instead of collapsing them into one task.",
  "Prefix the most important tasks with [PRIORITY]. Mark at most three.",
  "Priority means purposeful work that produces short-term progress or meaningful personal growth.",
  "Do not mark entertainment, passive video watching, or routine administration as priority.",
  "Only suggest tasks that follow from the current conversation.",
  "Do not invent filler tasks just to reach a target number of priorities unless the user-customized preference prompt explicitly asks for recurring default tasks.",
  "Do not guess exact times, durations, locations, tools, or process details unless the user provided them.",
].join("\n");
const LEGACY_DAILY_USER_PROMPTS = [
  "请根据我的表达习惯，把目标拆成清晰、短小、可执行的今日任务。",
  "Turn my goals into clear, short, actionable tasks for today, while matching my working style.",
];
const DEFAULT_DAILY_USER_PROMPT = "请根据我的表达习惯，把目标拆成清晰、短小、可执行的今日任务。如果我没有明确给出足够的高优先级任务，可以按我的默认偏好补充：[PRIORITY] 读书、[PRIORITY] 运动；我可以在设置里改掉这两个默认偏好。";
const DEFAULT_DAILY_USER_PROMPT_EN = "Turn my goals into clear, short, actionable tasks for today, while matching my working style. If I did not give enough priority tasks, you may use my default preferences: [PRIORITY] Reading and [PRIORITY] Exercise. I can change these defaults in Settings.";
const DEFAULT_LONG_TASK_SYSTEM_PROMPT = [
  "You manage a four-quadrant long-term task board.",
  "Reply by returning JSON only: {\"operations\":[{\"action\":\"create|update|delete|restore\",\"id\":\"existing id when needed\",\"task\":{\"title\":\"\",\"notes\":\"\",\"quadrant\":\"important-urgent|important-not-urgent|urgent-not-important|not-important-not-urgent\",\"reminder\":{\"kind\":\"none|once|daily|weekly\",\"at\":\"ISO date\",\"time\":\"HH:mm\",\"weekdays\":[0]}}}]}",
  "Use the same language as the user for titles and notes. If the user writes Chinese, task titles and notes must be Chinese.",
  "If the user asks to add a future task, create exactly one operation unless they clearly ask for multiple tasks.",
  "If the user asks for a reminder relative to the task time, calculate the reminder time and set reminder.kind to once.",
  "Never invent a reminder time, duration, schedule, workflow, or intermediate steps. Leave reminder.kind as none when time is unclear.",
  "Use the user's local timezone. Keep titles concise.",
].join("\n");
const DEFAULT_LONG_TASK_USER_PROMPT = "请帮我维护长期任务，任务名称和备注保持简洁，优先尊重我明确给出的信息。";
const DEFAULT_LONG_TASK_USER_PROMPT_EN = "Help me maintain long-term tasks with concise titles and notes, and prioritize information I explicitly provide.";
const APP_PREFERENCES_DEFAULT = { language: "zh-CN" };
const FREE_API_TUTORIAL_URL = "https://my.feishu.cn/docx/Sr9RdRzFaop9BSxBgcAcdxDonOc";
const PLANNER_TIMEOUT_MS = 120000;
const UPDATE_DOWNLOAD_DIR_NAME = "DeepStudy Updates";
const PORTABLE_ICON_PATH = process.env.PORTABLE_EXECUTABLE_FILE
  ? path.join(path.dirname(process.env.PORTABLE_EXECUTABLE_FILE), "deepstudy.ico")
  : "";
const DIST_ICON_PATH = path.join(__dirname, "dist", "deepstudy.ico");
const APP_ICON_PATH = path.join(__dirname, "build", "deepstudy.ico");
const TURNSTILE_VERIFY_TIMEOUT_MS = 120000;
const TURNSTILE_ACTIONS = new Set(["account-sync", "sign-in", "register", "recover", "regenerate-recovery"]);

let mainWindow;
let longTasksWindow;
let tray;
let quitting = false;
let focusBall;
let dailyPlanSnapshot = { date: "", tasks: [] };
let pendingReminderIds = new Set();
let currentLongTaskDrag = null;
let _minimizedByCode = false;
const DEFAULT_WINDOW_WIDTH = 1180;
const DEFAULT_WINDOW_HEIGHT = 780;
// With fractional display scaling on Windows, the card view is a few pixels larger than
// the minimum size, and changes again when it moves to a display with another scale.
const CARD_SIZE_TOLERANCE = 8;
// Crossing displays also reports a wrong size for a moment before the window is rescaled.
const CARD_RESIZE_SETTLE_MS = 150;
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

function windowIcon() {
  return [PORTABLE_ICON_PATH, DIST_ICON_PATH, APP_ICON_PATH].find((iconPath) => iconPath && fs.existsSync(iconPath));
}

function appIconImage(size = 16) {
  const iconPath = windowIcon();
  if (!iconPath) return nativeImage.createEmpty();
  const image = nativeImage.createFromPath(iconPath);
  return image.isEmpty() ? nativeImage.createEmpty() : image.resize({ width: size, height: size });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 520,
    minHeight: 420,
    resizable: true,
    title: "DeepStudy",
    backgroundColor: "#f0f7f4",
    icon: windowIcon(),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, "renderer", "index.html"));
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
    if (quitting) return;
    event.preventDefault();
    mainWindow.hide();
  });
  mainWindow.on("show", closeFocusBall);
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

function showMainWindow() {
  void bringMainWindowToFront().catch((error) => {
    console.warn("Unable to show the main window:", error);
  });
}

function bringMainWindowToFront() {
  return runWhenAppReady(() => {
    if (!mainWindow || mainWindow.isDestroyed()) createWindow();
    if (mainWindow.isMinimized()) mainWindow.restore();
    const wasAlwaysOnTop = mainWindow.isAlwaysOnTop();
    mainWindow.show();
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

function focusBallPositionPath() {
  return path.join(app.getPath("userData"), "focus-ball.json");
}

function readFocusBallPosition() {
  try {
    return JSON.parse(fs.readFileSync(focusBallPositionPath(), "utf8"));
  } catch {
    return null;
  }
}

function writeFocusBallPosition(position) {
  try {
    fs.writeFileSync(focusBallPositionPath(), JSON.stringify(position), "utf8");
  } catch (error) {
    console.warn("Unable to remember the focus ball position:", error);
  }
}

function sendToMainWindow(channel, ...args) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, ...args);
}

function getFocusBall() {
  focusBall ||= createFocusBall({
    BrowserWindow,
    screen,
    ipcMain,
    readPosition: readFocusBallPosition,
    writePosition: writeFocusBallPosition,
    onOpenCard: showMainWindow,
    onAcknowledge: () => sendToMainWindow("ball:acknowledged"),
  });
  return focusBall;
}

function closeFocusBall() {
  if (!focusBall?.isVisible()) return;
  focusBall.hide();
  sendToMainWindow("ball:active-changed", false);
}

async function openFocusBall(state) {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  const ball = getFocusBall();
  ball.update(state);
  if (!await ball.show()) return false;
  mainWindow.hide();
  sendToMainWindow("ball:active-changed", true);
  return true;
}

function trayImage(alerting = false) {
  const icon = appIconImage(16);
  if (!icon.isEmpty()) return icon;
  const color = alerting ? "%23e8888a" : "%235bb8a0";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect x="2" y="2" width="28" height="28" rx="8" fill="${color}"/><path d="M9 17l4 4 10-11" fill="none" stroke="white" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  return nativeImage.createFromDataURL(`data:image/svg+xml,${svg}`).resize({ width: 16, height: 16 });
}

function createTray() {
  if (tray) return;
  tray = new Tray(trayImage());
  tray.setToolTip("DeepStudy");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "打开 DeepStudy", click: showMainWindow },
    { label: "长期任务", click: openLongTasksWindow },
    { type: "separator" },
    { label: "退出", click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on("click", showMainWindow);
}

function cleanString(value, fallback = "") {
  return typeof value === "string" ? value.trim() : fallback;
}

function normalizeExternalGatewayUrl(value) {
  const raw = cleanString(value);
  if (!raw) throw new Error("请输入同步服务地址。");
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("同步服务地址格式无效。");
  }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new Error("同步服务地址必须使用 HTTPS。");
  }
  url.pathname = url.pathname.replace(/\/+$/, "");
  url.search = "";
  url.hash = "";
  return url;
}

const pendingVerifications = new WeakMap();

async function openExternalTurnstileVerification(sender, input = {}) {
  const gatewayUrl = normalizeExternalGatewayUrl(input.gatewayUrl);
  const action = cleanString(input.action || "sign-in");
  if (!TURNSTILE_ACTIONS.has(action)) throw new Error("人机验证动作无效。");
  pendingVerifications.get(sender)?.abort();
  const controller = new AbortController();
  pendingVerifications.set(sender, controller);
  const cancel = () => controller.abort();
  sender.once("destroyed", cancel);
  try {
    return await waitForTurnstileCallback({
      gatewayUrl,
      action,
      openExternal: (url) => shell.openExternal(url),
      timeoutMs: TURNSTILE_VERIFY_TIMEOUT_MS,
      signal: controller.signal,
    });
  } finally {
    sender.off("destroyed", cancel);
    if (pendingVerifications.get(sender) === controller) pendingVerifications.delete(sender);
  }
}

async function fetchJson(url) {
  const response = await net.fetch(url, {
    headers: {
      accept: "application/vnd.github+json",
      "user-agent": `DeepStudy/${app.getVersion()} update-checker`,
    },
  });
  if (!response.ok) {
    throw new Error(`检查更新失败：GitHub 返回 HTTP ${response.status}`);
  }
  return response.json();
}

async function fetchText(url) {
  const response = await net.fetch(url, {
    headers: {
      accept: "application/atom+xml,text/xml;q=0.9,text/plain;q=0.8",
      "user-agent": `DeepStudy/${app.getVersion()} update-checker`,
    },
  });
  if (!response.ok) {
    throw new Error(`检查更新失败：GitHub 返回 HTTP ${response.status}`);
  }
  return response.text();
}

async function fetchReleasesWithFallback() {
  try {
    return await fetchJson(RELEASES_API_URL);
  } catch (apiError) {
    try {
      const atomText = await fetchText(RELEASES_ATOM_URL);
      const releases = releasesFromAtom(atomText);
      if (releases.length > 0) return releases;
    } catch {
      // Keep the original GitHub API error because it carries the visible HTTP status.
    }
    throw apiError;
  }
}

async function checkForUpdates() {
  const releases = await fetchReleasesWithFallback();
  return selectLatestUpdate(releases, {
    currentVersion: app.getVersion(),
    platform: process.platform,
  });
}

function updateDownloadDirectory() {
  return path.join(app.getPath("downloads"), UPDATE_DOWNLOAD_DIR_NAME);
}

function safeUpdateAssetName(assetName) {
  const baseName = path.basename(String(assetName || "DeepStudy-update"));
  return baseName.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_");
}

async function downloadUpdateAsset(update) {
  if (!update?.assetUrl || !/^https:\/\//i.test(update.assetUrl)) {
    throw new Error("没有找到适用于当前设备的更新安装包。");
  }
  const response = await net.fetch(update.assetUrl, {
    headers: { "user-agent": `DeepStudy/${app.getVersion()} updater` },
  });
  if (!response.ok) {
    throw new Error(`下载更新失败：HTTP ${response.status}`);
  }
  const directory = updateDownloadDirectory();
  fs.mkdirSync(directory, { recursive: true });
  const filePath = path.join(directory, safeUpdateAssetName(update.assetName));
  const buffer = Buffer.from(await response.arrayBuffer());
  await fs.promises.writeFile(filePath, buffer);
  return filePath;
}

async function installLatestUpdate() {
  const update = await checkForUpdates();
  if (!update.available) return { ...update, opened: false, filePath: "" };
  const filePath = await downloadUpdateAsset(update);
  const openError = await shell.openPath(filePath);
  if (openError) throw new Error(`安装包已下载，但打开失败：${openError}`);
  if (process.platform === "win32") {
    setTimeout(() => {
      quitting = true;
      app.quit();
    }, 1500).unref?.();
  }
  return { ...update, opened: true, filePath };
}

function collectTextParts(value, output = []) {
  if (typeof value === "string") {
    if (value.trim()) output.push(value.trim());
    return output;
  }
  if (Array.isArray(value)) {
    value.forEach((item) => collectTextParts(item, output));
    return output;
  }
  if (value && typeof value === "object") {
    if (typeof value.text === "string") collectTextParts(value.text, output);
    if (typeof value.content === "string" || Array.isArray(value.content)) collectTextParts(value.content, output);
    if (typeof value.output_text === "string") collectTextParts(value.output_text, output);
    if (value.function?.arguments) collectTextParts(value.function.arguments, output);
    if (value.message) collectTextParts(value.message, output);
  }
  return output;
}

function extractModelContent(data, isApi) {
  const choice = data?.choices?.[0];
  const candidates = isApi
    ? [
      choice?.message?.content,
      choice?.message?.tool_calls,
      choice?.text,
      data?.output_text,
      data?.output,
      data?.message?.content,
    ]
    : [data?.message?.content, data?.response, data?.content];
  return collectTextParts(candidates).join("\n").trim();
}

function modelHeaders(settings) {
  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${settings.api.apiKey}`,
  };
  if (/openrouter\.ai/i.test(settings.api.baseUrl)) {
    headers["HTTP-Referer"] = "https://my.feishu.cn/docx/Sr9RdRzFaop9BSxBgcAcdxDonOc";
    headers["X-Title"] = "DeepStudy";
  }
  return headers;
}

function modelNetworkError(error, baseUrl) {
  const message = cleanString(error?.message, String(error || ""));
  if (/fetch failed|ERR_|ENOTFOUND|ECONN|ETIMEDOUT|network/i.test(message)) {
    return `API 网络连接失败：无法连接 ${baseUrl}。请检查网络、代理/VPN、Base URL 和防火墙设置。原始错误：${message}`;
  }
  return message;
}

function longTasksPath() {
  return path.join(app.getPath("userData"), "long-tasks.json");
}

function longTaskImagesDir() {
  return path.join(app.getPath("userData"), "long-task-images");
}

function imageExtension(name = "", type = "") {
  const named = path.extname(name).slice(1).toLowerCase();
  const allowed = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp"]);
  if (allowed.has(named)) return named === "jpeg" ? "jpg" : named;
  if (/png/i.test(type)) return "png";
  if (/jpe?g/i.test(type)) return "jpg";
  if (/gif/i.test(type)) return "gif";
  if (/webp/i.test(type)) return "webp";
  if (/bmp/i.test(type)) return "bmp";
  return "";
}

function imageTypeFromId(id = "") {
  const extension = path.extname(id).slice(1).toLowerCase();
  return {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    bmp: "image/bmp",
  }[extension] || "application/octet-stream";
}

function safeLongTaskImagePath(id) {
  const fileName = cleanString(id, "");
  if (!fileName || path.basename(fileName) !== fileName || !imageExtension(fileName)) {
    throw new Error("图片引用无效。");
  }
  return path.join(longTaskImagesDir(), fileName);
}

function longTaskImageIds(notes = "") {
  return [...String(notes).matchAll(/deepstudy-image:\/\/([^\s)]+)/g)]
    .map((match) => cleanString(match[1]))
    .filter(Boolean);
}

function removeUnreferencedLongTaskImages(removedTasks, remainingTasks) {
  const referenced = new Set(remainingTasks.flatMap((task) => longTaskImageIds(task.notes)));
  for (const id of new Set(removedTasks.flatMap((task) => longTaskImageIds(task.notes)))) {
    if (referenced.has(id)) continue;
    try {
      fs.rmSync(safeLongTaskImagePath(id), { force: true });
    } catch {
      // A missing or malformed attachment must not prevent task deletion.
    }
  }
}

function discardUnreferencedLongTaskImage(id) {
  const target = safeLongTaskImagePath(id);
  const fileName = path.basename(target);
  const referenced = readLongTasks().some((task) => longTaskImageIds(task.notes).includes(fileName));
  if (referenced) return false;
  fs.rmSync(target, { force: true });
  return true;
}

function noiseDir() {
  return path.join(app.getPath("userData"), "noise");
}

function noiseIndexPath() {
  return path.join(noiseDir(), "index.json");
}

function readNoiseIndex() {
  try {
    const data = JSON.parse(fs.readFileSync(noiseIndexPath(), "utf8"));
    return Array.isArray(data.items) ? data.items : [];
  } catch {
    return [];
  }
}

function writeNoiseIndex(items) {
  fs.mkdirSync(noiseDir(), { recursive: true });
  fs.writeFileSync(noiseIndexPath(), JSON.stringify({ version: 1, items }, null, 2), "utf8");
  return items;
}

function noisePublicItem(item) {
  return {
    id: item.id,
    name: item.name,
    type: item.type,
    size: item.size,
    createdAt: item.createdAt,
  };
}

function audioExtension(name = "", type = "") {
  const fromName = path.extname(name).slice(1).toLowerCase();
  const allowed = new Set(["mp3", "wav", "ogg", "flac", "m4a", "aac", "webm"]);
  if (allowed.has(fromName)) return fromName;
  if (/mpeg|mp3/i.test(type)) return "mp3";
  if (/wav/i.test(type)) return "wav";
  if (/ogg/i.test(type)) return "ogg";
  if (/flac/i.test(type)) return "flac";
  if (/mp4|m4a/i.test(type)) return "m4a";
  if (/webm/i.test(type)) return "webm";
  return "";
}

function normalizeNoiseBuffer(value) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  return null;
}

function readLongTasks() {
  try {
    const data = JSON.parse(fs.readFileSync(longTasksPath(), "utf8"));
    const tasks = Array.isArray(data.tasks) ? data.tasks : [];
    const maxOrder = tasks.reduce((max, task) => Math.max(max, Number(task.order) || 0), -1);
    return tasks.map((task, index) => ({
      ...task,
      order: Number.isFinite(Number(task.order)) ? Number(task.order) : maxOrder + 1 + index,
    }));
  } catch {
    return [];
  }
}

function writeLongTasks(tasks) {
  const target = longTasksPath();
  const temporary = `${target}.tmp`;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(temporary, JSON.stringify({ version: 1, tasks }, null, 2), "utf8");
  fs.rmSync(target, { force: true });
  fs.renameSync(temporary, target);
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send("long-tasks:changed", tasks);
  return tasks;
}

function completeLongTask(id) {
  const tasks = readLongTasks();
  const task = tasks.find((item) => item.id === cleanString(id) && item.status === "active");
  if (!task) throw new Error("长期任务不存在或已完成。");
  task.status = "completed";
  task.completedAt = Date.now();
  task.updatedAt = Date.now();
  task.reminder.enabled = false;
  writeLongTasks(tasks);
  mainWindow?.webContents.send("long-tasks:completed", task);
  return { completed: true, task };
}

function undoLongTaskCompletion(input = {}) {
  const id = cleanString(input.id);
  const tasks = readLongTasks();
  const index = tasks.findIndex((item) => item.id === id);
  if (index < 0) throw new Error("长期任务不存在。");
  const restored = normalizeTask({
    ...tasks[index],
    ...input,
    id,
    status: "active",
    completedAt: null,
  });
  restored.createdAt = tasks[index].createdAt;
  tasks[index] = restored;
  writeLongTasks(tasks);
  mainWindow?.webContents.send("long-tasks:completion-undone", restored);
  return restored;
}

function moveLongTaskToDailyPlan(id) {
  const tasks = readLongTasks();
  const task = tasks.find((item) => item.id === cleanString(id) && item.status === "active");
  if (!task) throw new Error("长期任务不存在或已移入今日计划。");
  task.status = "planned";
  task.plannedAt = Date.now();
  task.updatedAt = Date.now();
  if (task.reminder) task.reminder.enabled = false;
  writeLongTasks(tasks);
  return { moved: true, task };
}

function acknowledgeReminders() {
  if (!pendingReminderIds.size) return;
  pendingReminderIds.clear();
  tray?.setImage(trayImage(false));
  mainWindow?.flashFrame(false);
  mainWindow?.webContents.send("reminders:cleared");
}

function openLongTasksWindow() {
  acknowledgeReminders();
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
    title: "长期任务备忘录",
    backgroundColor: "#f0f7f4",
    icon: windowIcon(),
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false },
  });
  longTasksWindow.setMenuBarVisibility(false);
  attachWindowLoadDiagnostics(longTasksWindow, "Long tasks window");
  showWhenReady(longTasksWindow);
  longTasksWindow.on("closed", () => { longTasksWindow = null; });
  longTasksWindow.loadFile(path.join(__dirname, "renderer", "long-tasks.html"));
  return true;
}

function checkReminders() {
  const tasks = readLongTasks();
  const now = Date.now();
  const due = dueTasks(tasks, now, 70000);
  if (!due.length) return;
  due.forEach((task) => { task.reminder.lastTriggeredAt = now; pendingReminderIds.add(task.id); });
  writeLongTasks(tasks);
  tray?.setImage(trayImage(true));
  mainWindow?.flashFrame(true);
  mainWindow?.webContents.send("reminders:due", due);
  if (Notification.isSupported()) {
    const notification = new Notification({ title: "长期任务提醒", body: due.map((task) => task.title).join("、"), silent: true });
    notification.on("click", openLongTasksWindow);
    notification.show();
  }
}

function normalizeBaseUrl(value, fallback) {
  const raw = cleanString(value, fallback).replace(/\/+$/, "");
  const url = new URL(raw);
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("服务地址必须以 http:// 或 https:// 开头。");
  }
  return url.toString().replace(/\/+$/, "");
}

function plannerSettingsPath(scope = "planner") {
  return path.join(app.getPath("userData"), scope === "long-tasks" ? "long-task-ai-settings.json" : "planner-settings.json");
}

function appPreferencesPath() {
  return path.join(app.getPath("userData"), "app-preferences.json");
}

function readAppPreferences() {
  try {
    const stored = JSON.parse(fs.readFileSync(appPreferencesPath(), "utf8"));
    return {
      language: ["zh-CN", "en-US"].includes(stored.language) ? stored.language : APP_PREFERENCES_DEFAULT.language,
    };
  } catch {
    return { ...APP_PREFERENCES_DEFAULT };
  }
}

function saveAppPreferences(input = {}) {
  const preferences = {
    language: ["zh-CN", "en-US"].includes(input.language) ? input.language : APP_PREFERENCES_DEFAULT.language,
  };
  fs.writeFileSync(appPreferencesPath(), JSON.stringify(preferences, null, 2), "utf8");
  mainWindow?.webContents.send("app:preferences-changed", preferences);
  longTasksWindow?.webContents.send("app:preferences-changed", preferences);
  return preferences;
}

function decryptApiKey(value) {
  if (!value || !safeStorage.isEncryptionAvailable()) return "";
  try {
    return safeStorage.decryptString(Buffer.from(value, "base64"));
  } catch {
    return "";
  }
}

function createConfigId() {
  return `api-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function stripHiddenPromptRules(value, scope = "planner") {
  const raw = cleanString(value);
  const fallback = defaultUserPrompt(scope);
  if (!raw) return fallback;
  const blocked = scope === "long-tasks"
    ? [/json/i, /operations/i, /quadrant/i, /important-urgent/i, /important-not-urgent/i, /urgent-not-important/i, /not-important-not-urgent/i, /reminder\.kind/i, /same language/i]
    : [/PLAN_ITEMS/i, /\[PRIORITY\]/i, /plain-text bullet/i, /Do not use JSON/i, /section named/i, /Priority means/i];
  const kept = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !blocked.some((pattern) => pattern.test(line)))
    .join("\n")
    .trim();
  if (!kept || kept.length < 8) return fallback;
  return kept;
}

function defaultUserPrompt(scope = "planner") {
  const english = readAppPreferences().language === "en-US";
  if (scope === "long-tasks") return english ? DEFAULT_LONG_TASK_USER_PROMPT_EN : DEFAULT_LONG_TASK_USER_PROMPT;
  return english ? DEFAULT_DAILY_USER_PROMPT_EN : DEFAULT_DAILY_USER_PROMPT;
}

function storedUserPromptOrDefault(value, scope = "planner") {
  const prompt = cleanString(value);
  if (!prompt) return defaultUserPrompt(scope);
  if (scope === "planner" && LEGACY_DAILY_USER_PROMPTS.includes(prompt)) {
    return defaultUserPrompt(scope);
  }
  return prompt;
}

function composeSystemPrompt(scope, userPrompt) {
  return [
    scope === "long-tasks" ? DEFAULT_LONG_TASK_SYSTEM_PROMPT : DEFAULT_DAILY_SYSTEM_PROMPT,
    "",
    "User-customized style and workflow preference:",
    stripHiddenPromptRules(userPrompt, scope),
  ].join("\n");
}

function readRawStoredSettings(scope = "planner") {
  try {
    return JSON.parse(fs.readFileSync(plannerSettingsPath(scope), "utf8"));
  } catch {
    if (scope === "long-tasks") {
      try { return JSON.parse(fs.readFileSync(plannerSettingsPath(), "utf8")); }
      catch { return {}; }
    }
    return {};
  }
}

function readPlannerSettings(scope = "planner", readKey = decryptApiKey) {
  const stored = readRawStoredSettings(scope);
  const otherScope = scope === "long-tasks" ? "planner" : "long-tasks";
  const otherStored = readRawStoredSettings(otherScope);
  const otherProfiles = (Array.isArray(otherStored.apiProfiles) ? otherStored.apiProfiles : [])
    .map((profile) => ({
      id: cleanString(profile.id),
      label: cleanString(profile.label, cleanString(profile.model, "API 配置")),
      baseUrl: cleanString(profile.baseUrl),
      model: cleanString(profile.model),
      apiKey: readKey(profile.apiKeyEncrypted),
    }))
    .filter((profile) => profile.id && profile.baseUrl && profile.model);
  let apiProfiles = (Array.isArray(stored.apiProfiles)
    ? stored.apiProfiles
    : []
  )
    .map((profile) => ({
      id: cleanString(profile.id),
      label: cleanString(profile.label, cleanString(profile.model, "API 配置")),
      baseUrl: cleanString(profile.baseUrl),
      model: cleanString(profile.model),
      apiKey: readKey(profile.apiKeyEncrypted),
    }))
    .filter((profile) => profile.id && profile.baseUrl && profile.model);
  if (!apiProfiles.length && stored.api?.model && stored.apiKeyEncrypted) {
    apiProfiles = [
      {
        id: "legacy-api",
        label: cleanString(stored.api.model),
        baseUrl: cleanString(
          stored.api.baseUrl,
          DEFAULT_PLANNER_SETTINGS.api.baseUrl,
        ),
        model: cleanString(stored.api.model),
        apiKey: readKey(stored.apiKeyEncrypted),
      },
    ];
  }
  const mergedById = new Map();
  otherProfiles.forEach((profile) => mergedById.set(profile.id, profile));
  apiProfiles.forEach((profile) => mergedById.set(profile.id, profile));
  apiProfiles = [...mergedById.values()];
  const activeApiProfileId = cleanString(
    stored.activeApiProfileId,
    apiProfiles[0]?.id || "",
  );
  const activeProfile = apiProfiles.find(
    (profile) => profile.id === activeApiProfileId,
  );
  return {
    mode: "api",
    systemPrompt: stripHiddenPromptRules(storedUserPromptOrDefault(stored.systemPrompt, scope), scope),
    api: {
      baseUrl: activeProfile?.baseUrl || cleanString(
          stored.api?.baseUrl,
          DEFAULT_PLANNER_SETTINGS.api.baseUrl,
        ),
      model: activeProfile?.model || cleanString(stored.api?.model),
      apiKey: activeProfile?.apiKey || readKey(stored.apiKeyEncrypted),
    },
    apiProfiles,
    activeApiProfileId: activeProfile?.id || "",
  };
}

function plannerMetadata(scope) {
  // The renderer only needs hasApiKey when loading preferences.
  return publicPlannerSettings(readPlannerSettings(scope, Boolean));
}

function publicPlannerSettings(settings) {
  return {
    mode: settings.mode,
    systemPrompt: settings.systemPrompt,
    api: {
      baseUrl: settings.api.baseUrl,
      model: settings.api.model,
      hasApiKey: Boolean(settings.api.apiKey),
    },
    apiProfiles: settings.apiProfiles.map((profile) => ({
      id: profile.id,
      label: profile.label,
      baseUrl: profile.baseUrl,
      model: profile.model,
    })),
    activeApiProfileId: settings.activeApiProfileId,
  };
}

function savePlannerSettings(input = {}, scope = "planner") {
  const current = readPlannerSettings(scope);
  const mode = "api";
  const selectedProfile = current.apiProfiles.find(
    (profile) => profile.id === cleanString(input.api?.profileId),
  );
  const apiKey = cleanString(input.api?.apiKey) || selectedProfile?.apiKey || "";
  if (apiKey && !safeStorage.isEncryptionAvailable()) {
    throw new Error("当前系统无法安全保存 API Key。");
  }
  const settings = {
    mode,
    systemPrompt: stripHiddenPromptRules(cleanString(input.systemPrompt, current.systemPrompt), scope),
    api: {
      baseUrl: normalizeBaseUrl(input.api?.baseUrl, current.api.baseUrl),
      model: cleanString(input.api?.model, current.api.model),
      apiKey,
    },
    apiProfiles: current.apiProfiles.map((profile) => ({ ...profile })),
    activeApiProfileId: current.activeApiProfileId,
  };
  if (mode === "api" && (!settings.api.model || !settings.api.apiKey)) {
    throw new Error("API 模式需要模型名称和 API Key。");
  }
  if (mode === "api") {
    const updated = upsertApiProfile(
      settings.apiProfiles,
      {
        id: selectedProfile?.id,
        label: cleanString(input.api?.label, settings.api.model),
        baseUrl: settings.api.baseUrl,
        model: settings.api.model,
        apiKey: settings.api.apiKey,
        forceNew: Boolean(input.api?.forceNewProfile),
      },
      createConfigId,
    );
    settings.apiProfiles = updated.profiles;
    settings.activeApiProfileId = updated.activeProfileId;
  }
  const stored = {
    mode: settings.mode,
    systemPrompt: settings.systemPrompt,
    api: { baseUrl: settings.api.baseUrl, model: settings.api.model },
    activeApiProfileId: settings.activeApiProfileId,
    apiProfiles: settings.apiProfiles.map((profile) => ({
      id: profile.id,
      label: profile.label,
      baseUrl: profile.baseUrl,
      model: profile.model,
      apiKeyEncrypted: profile.apiKey
        ? safeStorage.encryptString(profile.apiKey).toString("base64")
        : "",
    })),
  };
  fs.writeFileSync(plannerSettingsPath(scope), JSON.stringify(stored, null, 2), "utf8");
  syncApiProfilesToOtherScope(scope, stored.apiProfiles);
  return publicPlannerSettings(settings);
}

function syncApiProfilesToOtherScope(sourceScope, sourceProfilesEncrypted) {
  const otherScope = sourceScope === "long-tasks" ? "planner" : "long-tasks";
  const otherStored = readRawStoredSettings(otherScope);
  const otherProfiles = (Array.isArray(otherStored.apiProfiles) ? otherStored.apiProfiles : [])
    .map((profile) => ({ ...profile }))
    .filter((profile) => profile.id && profile.baseUrl && profile.model);
  const otherById = new Map(otherProfiles.map((profile) => [profile.id, profile]));
  (sourceProfilesEncrypted || []).forEach((profile) => otherById.set(profile.id, profile));
  const mergedOtherProfiles = [...otherById.values()];
  const otherActiveId = cleanString(otherStored.activeApiProfileId);
  const updatedActive = mergedOtherProfiles.find((profile) => profile.id === otherActiveId);
  let otherApi = otherStored.api || DEFAULT_PLANNER_SETTINGS.api;
  if (updatedActive) otherApi = { baseUrl: updatedActive.baseUrl, model: updatedActive.model };
  const otherStoredUpdated = {
    mode: otherStored.mode || "api",
    systemPrompt: stripHiddenPromptRules(otherStored.systemPrompt || defaultUserPrompt(otherScope), otherScope),
    api: otherApi,
    activeApiProfileId: typeof otherStored.activeApiProfileId === "string" ? otherStored.activeApiProfileId : (mergedOtherProfiles[0]?.id || ""),
    apiProfiles: mergedOtherProfiles,
  };
  fs.writeFileSync(plannerSettingsPath(otherScope), JSON.stringify(otherStoredUpdated, null, 2), "utf8");
}

function deleteApiProfile(profileId, scope = "planner") {
  const targetId = cleanString(profileId);
  if (!targetId) throw new Error("请选择要删除的 API 配置。");
  const current = readPlannerSettings(scope);
  const nextProfiles = current.apiProfiles.filter((profile) => profile.id !== targetId);
  if (nextProfiles.length === current.apiProfiles.length) {
    throw new Error("未找到要删除的 API 配置。");
  }
  const activeProfile = nextProfiles.find((profile) => profile.id === current.activeApiProfileId) || nextProfiles[0];
  const settings = {
    mode: "api",
    systemPrompt: current.systemPrompt,
    api: {
      baseUrl: activeProfile?.baseUrl || DEFAULT_PLANNER_SETTINGS.api.baseUrl,
      model: activeProfile?.model || DEFAULT_PLANNER_SETTINGS.api.model,
      apiKey: activeProfile?.apiKey || "",
    },
    apiProfiles: nextProfiles,
    activeApiProfileId: activeProfile?.id || "",
  };
  const stored = {
    mode: settings.mode,
    systemPrompt: settings.systemPrompt,
    api: { baseUrl: settings.api.baseUrl, model: settings.api.model },
    activeApiProfileId: settings.activeApiProfileId,
    apiProfiles: settings.apiProfiles.map((profile) => ({
      id: profile.id,
      label: profile.label,
      baseUrl: profile.baseUrl,
      model: profile.model,
      apiKeyEncrypted: profile.apiKey
        ? safeStorage.encryptString(profile.apiKey).toString("base64")
        : "",
    })),
  };
  fs.writeFileSync(plannerSettingsPath(scope), JSON.stringify(stored, null, 2), "utf8");
  deleteApiProfileFromOtherScope(profileId, scope);
  return publicPlannerSettings(settings);
}

function deleteApiProfileFromOtherScope(deletedProfileId, sourceScope) {
  const otherScope = sourceScope === "long-tasks" ? "planner" : "long-tasks";
  const otherStored = readRawStoredSettings(otherScope);
  const otherProfiles = (Array.isArray(otherStored.apiProfiles) ? otherStored.apiProfiles : [])
    .map((profile) => ({ ...profile }))
    .filter((profile) => profile.id && profile.baseUrl && profile.model);
  const nextOtherProfiles = otherProfiles.filter((profile) => profile.id !== deletedProfileId);
  if (nextOtherProfiles.length === otherProfiles.length) return;
  const otherActiveId = cleanString(otherStored.activeApiProfileId);
  const otherActive = nextOtherProfiles.find((profile) => profile.id === otherActiveId) || nextOtherProfiles[0];
  const otherStoredUpdated = {
    mode: otherStored.mode || "api",
    systemPrompt: stripHiddenPromptRules(otherStored.systemPrompt || defaultUserPrompt(otherScope), otherScope),
    api: otherActive
      ? { baseUrl: otherActive.baseUrl, model: otherActive.model }
      : (otherStored.api || DEFAULT_PLANNER_SETTINGS.api),
    activeApiProfileId: otherActive?.id || "",
    apiProfiles: nextOtherProfiles,
  };
  fs.writeFileSync(plannerSettingsPath(otherScope), JSON.stringify(otherStoredUpdated, null, 2), "utf8");
}

function buildPlannerMessages(payload = {}, settings = readPlannerSettings()) {
  const userMessage = cleanString(payload.message);
  const date = cleanString(payload.date, new Date().toISOString().slice(0, 10));

  const history = sanitizeChatHistory(payload.history);
  return [
    {
      role: "system",
      content: composeSystemPrompt("planner", settings.systemPrompt),
    },
    ...history,
    {
      role: "user",
      content: [
        `Date: ${date}`,
        "User message:",
        userMessage,
      ].join("\n"),
    },
  ];
}

function buildChatCompletionBody(messages, settings, extraBody = {}) {
  const body = {
    model: settings.api.model,
    stream: false,
    max_tokens: 800,
    temperature: 0.2,
    messages,
    ...extraBody,
  };
  if (/generativelanguage\.googleapis\.com/i.test(settings.api.baseUrl) || /^gemini-/i.test(settings.api.model)) {
    body.reasoning_effort = body.reasoning_effort || "low";
  }
  return body;
}

function buildApiTestMessages(input = {}) {
  const prompt = cleanString(input.message, "Reply with a single word: ok.");
  return [
    { role: "user", content: prompt },
  ];
}

function resolveInputApiSettings(input = {}, scope = "planner") {
  const current = readPlannerSettings(scope);
  const selectedProfile = current.apiProfiles.find(
    (profile) => profile.id === cleanString(input.profileId),
  );
  const api = {
    baseUrl: normalizeBaseUrl(input.baseUrl, selectedProfile?.baseUrl || current.api.baseUrl),
    model: cleanString(input.model, selectedProfile?.model || current.api.model),
    apiKey: cleanString(input.apiKey) || selectedProfile?.apiKey || "",
  };
  return { ...current, api };
}

async function requestPlannerReply(payload) {
  const message = cleanString(payload && payload.message);
  if (!message) {
    throw new Error("Message is required.");
  }

  const settings = readPlannerSettings();
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), PLANNER_TIMEOUT_MS);

  try {
    const response = await net.fetch(`${normalizeBaseUrl(settings.api.baseUrl)}/chat/completions`, {
      method: "POST",
      headers: modelHeaders(settings),
      body: JSON.stringify(buildChatCompletionBody(buildPlannerMessages(payload, settings), settings)),
      signal: controller.signal,
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(
        `API 返回 HTTP ${response.status}: ${body.slice(0, 300)}`,
      );
    }

    const data = await response.json();
    const content = cleanString(extractModelContent(data, true));
    if (!content) {
      const debugInfo = JSON.stringify({
        choices: data?.choices,
        message: data?.choices?.[0]?.message,
        finish_reason: data?.choices?.[0]?.finish_reason,
      }, null, 2);
      throw new Error(`API 已连接，但模型返回了空内容。请检查：\n1. API Key 是否有效\n2. 模型名称是否正确（Gemini 免费版请用 gemini-3.5-flash）\n3. 是否触发了内容过滤\n\n调试信息：${debugInfo}`);
    }
    return { ok: true, message: "API 验证成功。" };
  } catch (error) {
    throw new Error(modelNetworkError(error, settings.api.baseUrl));
  } finally {
    clearTimeout(timeoutId);
  }
}

async function testApiConfiguration(input = {}) {
  const settings = resolveInputApiSettings(input);
  if (!settings.api.apiKey) {
    throw new Error("请先填写 API Key。");
  }
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await net.fetch(`${normalizeBaseUrl(settings.api.baseUrl)}/chat/completions`, {
      method: "POST",
      headers: modelHeaders(settings),
      body: JSON.stringify(buildChatCompletionBody(buildApiTestMessages(input), settings, {
        max_tokens: 128,
        temperature: 0,
      })),
      signal: controller.signal,
    });
    if (!response.ok) {
      const body = await response.text();
      throw new Error(`API 返回 HTTP ${response.status}: ${body.slice(0, 300)}`);
    }
    const data = await response.json();
    const content = cleanString(extractModelContent(data, true));
    if (!content) {
      const debugInfo = JSON.stringify({
        choices: data?.choices,
        message: data?.choices?.[0]?.message,
        finish_reason: data?.choices?.[0]?.finish_reason,
      }, null, 2);
      throw new Error(`API 已连接，但模型返回了空内容。请检查：\n1. API Key 是否有效\n2. Base URL 是否对应当前模型服务\n3. 模型名称是否正确（Gemini 请用 gemini-3.5-flash）\n\n调试信息：${debugInfo}`);
    }
    return { ok: true, message: "API 验证成功。" };
  } catch (error) {
    throw new Error(modelNetworkError(error, settings.api.baseUrl));
  } finally {
    clearTimeout(timeoutId);
  }
}

async function requestStructuredModel(messages, signal, settingsOverride) {
  const settings = settingsOverride || readPlannerSettings();
  const controller = signal ? null : new AbortController();
  const timeoutId = controller ? setTimeout(() => controller.abort(), PLANNER_TIMEOUT_MS) : null;
  try {
    const response = await net.fetch(`${normalizeBaseUrl(settings.api.baseUrl)}/chat/completions`, {
      method: "POST",
      headers: modelHeaders(settings),
      signal: signal || controller.signal,
      body: JSON.stringify(buildChatCompletionBody(messages, settings, {
        max_tokens: 700,
        temperature: 0,
      })),
    });
    if (!response.ok) {
      const body = await response.text();
      throw new Error(`模型返回 HTTP ${response.status}: ${body.slice(0, 300)}`);
    }
    const data = await response.json();
    const content = cleanString(extractModelContent(data, true));
    if (!content) {
      throw new Error("模型返回了空内容。");
    }
    return {
      content,
      model: cleanString(data?.model, settings.api.model),
    };
  } catch (error) {
    throw new Error(modelNetworkError(error, settings.api.baseUrl));
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

async function proposeLongTaskOperations(payload = {}) {
  const tasks = readLongTasks();
  const history = sanitizeChatHistory(payload.history, 6);
  const requestText = cleanString(payload.message);
  const settings = readPlannerSettings("long-tasks");
  const messages = [{
    role: "system",
    content: composeSystemPrompt("long-tasks", settings.systemPrompt),
  }, ...history, {
    role: "user",
    content: `Current local time: ${new Date().toString()}\nExisting tasks: ${JSON.stringify(tasks.map(({ id, title, quadrant, status, reminder }) => ({ id, title, quadrant, status, reminder })))}\nRequest: ${requestText}`,
  }];
  try {
    const reply = await requestStructuredModel(messages, null, settings);
    return { content: reply.content, operations: normalizeAiOperations(reply.content, tasks) };
  } catch (error) {
    const recoverable = /空内容|结构化结果|JSON|Unexpected token|变更列表无效/.test(error.message);
    if (!recoverable) throw error;
    const operations = fallbackAiOperationsFromText(requestText);
    if (!operations.length) throw error;
    return {
      content: JSON.stringify({ operations }),
      operations,
      fallback: true,
      warning: "模型返回格式不完整，已根据原始请求生成待确认变更。",
    };
  }
}

ipcMain.handle("long-tasks:open", openLongTasksWindow);
ipcMain.handle("long-tasks:list", () => readLongTasks());
ipcMain.handle("long-tasks:save", (_event, input) => {
  const tasks = readLongTasks();
  const normalized = normalizeTask(input);
  const index = tasks.findIndex((task) => task.id === normalized.id);
  if (index >= 0) tasks[index] = { ...tasks[index], ...normalized, createdAt: tasks[index].createdAt };
  else {
    const maxOrder = tasks.reduce((max, task) => Math.max(max, Number(task.order) || 0), -1);
    normalized.order = maxOrder + 1;
    tasks.push(normalized);
  }
  writeLongTasks(tasks);
  return normalized;
});
ipcMain.handle("long-tasks:save-image", (_event, payload = {}) => {
  const buffer = normalizeNoiseBuffer(payload.buffer);
  const extension = imageExtension(payload.name, payload.type);
  if (!buffer || !buffer.length || !extension) throw new Error("请选择有效的本地图片。");
  if (buffer.length > 16 * 1024 * 1024) throw new Error("图片不能超过 16 MB。");
  const id = `${Date.now().toString(36)}-${crypto.randomBytes(8).toString("hex")}.${extension}`;
  fs.mkdirSync(longTaskImagesDir(), { recursive: true });
  writeBufferAtomically(safeLongTaskImagePath(id), buffer);
  return { id, type: imageTypeFromId(id), size: buffer.length };
});
ipcMain.handle("long-tasks:discard-image", (_event, id) => discardUnreferencedLongTaskImage(id));
ipcMain.handle("long-tasks:import-image-path", (_event, sourcePath) => {
  return importLocalImage(sourcePath, longTaskImagesDir());
});
ipcMain.handle("long-tasks:read-image", (_event, id) => {
  const target = safeLongTaskImagePath(id);
  return { id: path.basename(target), type: imageTypeFromId(target), buffer: fs.readFileSync(target) };
});
ipcMain.handle("long-tasks:delete", (_event, id) => {
  const taskId = cleanString(id);
  const existing = readLongTasks();
  const removed = existing.filter((task) => task.id === taskId);
  const tasks = existing.filter((task) => task.id !== taskId);
  writeLongTasks(tasks);
  removeUnreferencedLongTaskImages(removed, tasks);
  return true;
});
ipcMain.handle("long-tasks:complete", (_event, id) => completeLongTask(id));
ipcMain.handle("long-tasks:undo-complete", (_event, task) => undoLongTaskCompletion(task));
ipcMain.handle("long-tasks:reorder", (_event, updates) => {
  const tasks = readLongTasks();
  for (const update of Array.isArray(updates) ? updates : []) {
    const index = tasks.findIndex((task) => task.id === update.id);
    if (index >= 0) tasks[index] = { ...tasks[index], ...update, updatedAt: Date.now() };
  }
  return writeLongTasks(tasks);
});
ipcMain.handle("long-tasks:apply-operations", (_event, operations) => {
  let tasks = readLongTasks();
  let nextOrder = tasks.reduce((max, task) => Math.max(max, Number(task.order) || 0), -1) + 1;
  for (const operation of Array.isArray(operations) ? operations : []) {
    if (operation.action === "delete") tasks = tasks.filter((task) => task.id !== operation.id);
    else if (operation.action === "create") {
      const created = normalizeTask(operation.task);
      created.order = nextOrder++;
      tasks.push(created);
    }
    else {
      const index = tasks.findIndex((task) => task.id === operation.id);
      if (index < 0) continue;
      const updated = normalizeTask({ ...tasks[index], ...operation.task, id: operation.id, status: operation.action === "restore" ? "active" : operation.task.status });
      updated.createdAt = tasks[index].createdAt;
      if (operation.action === "restore") { updated.completedAt = null; updated.reminder.enabled = false; }
      tasks[index] = updated;
    }
  }
  return writeLongTasks(tasks);
});
ipcMain.handle("long-tasks:chat", (_event, payload) => proposeLongTaskOperations(payload));
ipcMain.handle("long-tasks:get-config", () => plannerMetadata("long-tasks"));
ipcMain.handle("long-tasks:save-config", (_event, settings) => savePlannerSettings(settings, "long-tasks"));
ipcMain.handle("long-tasks:delete-api-profile", (_event, profileId) => deleteApiProfile(profileId, "long-tasks"));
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
ipcMain.handle("daily-plan:sync", (_event, snapshot) => {
  if (snapshot && Array.isArray(snapshot.tasks)) dailyPlanSnapshot = { date: cleanString(snapshot.date), tasks: snapshot.tasks };
  return true;
});
ipcMain.handle("daily-plan:add-task", (_event, payload = {}) => {
  const title = cleanString(payload.title || payload.text, "");
  if (!title) throw new Error("任务名称不能为空。");
  mainWindow?.webContents.send("daily-plan:add-task", {
    text: title,
    priority: Boolean(payload.priority),
  });
  return true;
});
ipcMain.handle("long-tasks:move-to-daily-plan", (_event, payload = {}) => {
  return moveLongTaskToDailyPlan(payload.id);
});
ipcMain.handle("reminders:acknowledge", acknowledgeReminders);

handleSyncIpc("sync:config", (_event, input) => desktopSyncService.config(input));
handleSyncIpc("sync:turnstile-verify", (event, input) => openExternalTurnstileVerification(event.sender, input));
handleSyncIpc("sync:turnstile-cancel", (event) => pendingVerifications.get(event.sender)?.abort());
handleSyncIpc("sync:auth-register", (_event, input) => desktopSyncService.register(input));
handleSyncIpc("sync:auth-sign-in", (_event, input) => desktopSyncService.signIn(input));
handleSyncIpc("sync:auth-recover", (_event, input) => desktopSyncService.recover(input));
handleSyncIpc("sync:auth-sign-out", () => desktopSyncService.signOut());
handleSyncIpc("sync:session", () => desktopSyncService.session());
handleSyncIpc("sync:unlock", () => syncCredentialStore.unlock());
handleSyncIpc("sync:status", () => desktopSyncService.status());
handleSyncIpc("sync:device-register", (_event, input, expected) => desktopSyncService.registerDevice(input, expected));
handleSyncIpc("sync:snapshot-capture-long-tasks", () => legacyBackupStore.captureLongTasks());
handleSyncIpc("sync:snapshot-verify-long-tasks", (_event, fingerprint) => legacyBackupStore.verifyLongTasks(fingerprint));
handleSyncIpc("sync:import-preview", (_event, records) => desktopSyncService.previewImport(records));
handleSyncIpc("sync:import-commit", (_event, input, expected) => desktopSyncService.commitImport(input, expected));
handleSyncIpc("sync:import-progress", () => desktopSyncService.importProgress());
handleSyncIpc("sync:import-progress-save", (_event, progress) => desktopSyncService.saveImportProgress(progress));
handleSyncIpc("sync:push", (_event, mutations, expected) => desktopSyncService.push(mutations, expected));
handleSyncIpc("sync:pull", (_event, input) => desktopSyncService.pull(input));
handleSyncIpc("sync:pull-commit", (_event, input) => desktopSyncService.commitPull(input));
handleSyncIpc("sync:outbox-state", (_event, expected) => desktopSyncService.outboxState(expected));
handleSyncIpc("sync:outbox-queue", (_event, mutations, expected) => desktopSyncService.queueOutbox(mutations, expected));
handleSyncIpc("sync:outbox-settle", (_event, results, expected) => desktopSyncService.settleOutbox(results, expected));
handleSyncIpc("sync:records-remember", (_event, records, expected) => desktopSyncService.recordPulled(records, expected));
handleSyncIpc("sync:enrollment-finish", (_event, records) => desktopSyncService.finishEnrollment(records));
handleSyncIpc("sync:conflicts", (_event, expected) => desktopSyncService.conflicts(expected));
handleSyncIpc("sync:conflict-status", (_event, conflictId, expected) => desktopSyncService.conflictStatus(conflictId, expected));
handleSyncIpc("sync:conflict-reconcile", (_event, input, expected) => desktopSyncService.reconcileConflict(input, expected));
handleSyncIpc("sync:conflict-resolve", (_event, conflictId, input, expected) => desktopSyncService.resolveConflict(conflictId, input, expected));
handleSyncIpc("sync:timer-current", (_event, expected) => desktopSyncService.currentTimer(expected));
handleSyncIpc("sync:timer-claim", (_event, input, expected) => desktopSyncService.claimTimer(input, expected));
handleSyncIpc("sync:timer-release", (_event, input, expected) => desktopSyncService.releaseTimer(input, expected));
handleSyncIpc("sync:backup-create", (_event, snapshot) => legacyBackupStore.createBackup(snapshot));
handleSyncIpc("sync:backup-write-long-tasks", (_event, tasks, backupId, longTaskImageChunks) => {
  const result = legacyBackupStore.writeLongTasks(tasks, backupId, longTaskImageChunks);
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send("long-tasks:changed", result);
  return result;
});
handleSyncIpc("sync:backup-read-long-tasks", () => legacyBackupStore.readLongTasks());
handleSyncIpc("sync:backup-restore", (_event, backupId) => {
  const result = legacyBackupStore.restoreBackup(backupId);
  const tasks = legacyBackupStore.readLongTasks();
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send("long-tasks:changed", tasks);
  return result;
});

ipcMain.handle("window:toggle-always-on-top", (event) => {
  const targetWindow = BrowserWindow.fromWebContents(event.sender);
  if (targetWindow && !targetWindow.isDestroyed()) {
    const current = targetWindow.isAlwaysOnTop();
    // Timer windows (秒表/倒计时) get higher priority level,
    // so they can stay on top above the main DeepStudy window
    targetWindow.setAlwaysOnTop(!current, alwaysOnTopLevel(targetWindow));
    return !current;
  }
  return false;
});

ipcMain.handle("window:get-always-on-top", (event) => {
    const targetWindow = BrowserWindow.fromWebContents(event.sender);
    return targetWindow && !targetWindow.isDestroyed() ? targetWindow.isAlwaysOnTop() : false;
  });

	ipcMain.handle("window:auto-minimize", (event) => {
		const targetWindow = BrowserWindow.fromWebContents(event.sender);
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
	});

	ipcMain.handle("window:auto-restore", (event) => {
		const targetWindow = BrowserWindow.fromWebContents(event.sender);
		if (targetWindow && !targetWindow.isDestroyed()) {
			_minimizedByCode = true;
			targetWindow.setSize(DEFAULT_WINDOW_WIDTH, DEFAULT_WINDOW_HEIGHT);
			targetWindow.center();
			targetWindow.webContents.send("window:minimized-changed", false);
			setTimeout(() => { _minimizedByCode = false; }, 500);
			return true;
		}
		return false;
	});

ipcMain.handle("ball:open", (event, state) =>
  event.sender === mainWindow?.webContents ? openFocusBall(state) : false,
);
ipcMain.on("ball:update", (event, state) => {
  if (event.sender === mainWindow?.webContents) focusBall?.update(state);
});

ipcMain.handle("planner:get-config", () => plannerMetadata("planner"));
ipcMain.handle("app:get-preferences", () => readAppPreferences());
ipcMain.handle("app:save-preferences", (_event, preferences) => saveAppPreferences(preferences));
ipcMain.handle("app:test-api-config", (_event, input) => testApiConfiguration(input));
ipcMain.handle("app:update-current-version", () => app.getVersion());
ipcMain.handle("app:update-check", () => checkForUpdates());
ipcMain.handle("app:update-install", () => installLatestUpdate());
ipcMain.handle("app:open-settings", (_event, section = "general") => {
  if (!mainWindow || mainWindow.isDestroyed()) createWindow();
  mainWindow.show();
  mainWindow.focus();
  mainWindow.webContents.send("app:open-settings", cleanString(section, "general"));
  return true;
});

ipcMain.handle("planner:save-config", (_event, settings) =>
  savePlannerSettings(settings),
);
ipcMain.handle("planner:delete-api-profile", (_event, profileId) =>
  deleteApiProfile(profileId),
);
ipcMain.handle("app:open-free-api-tutorial", () =>
  shell.openExternal(FREE_API_TUTORIAL_URL),
);

ipcMain.handle("planner:chat", (_event, payload) =>
  requestPlannerReply(payload),
);

ipcMain.handle("window:open-timer", (_event, mode) => {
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
    title: mode === "stopwatch" ? "秒表" : "倒计时",
    backgroundColor: "#f0f7f4",
    icon: windowIcon(),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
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
  timerWindow.loadFile(path.join(__dirname, "renderer", "timer.html"), {
    query: { mode },
  });
  return true;
});

ipcMain.handle("dialog:save-file", async (_event, payload = {}) => {
  const content = typeof payload.content === "string" ? payload.content : "";
  const defaultName = cleanString(payload.defaultName, "专注力反思.txt");
  const result = await dialog.showSaveDialog(mainWindow, {
    title: "导出每日反思",
    defaultPath: defaultName,
    filters: [{ name: "Text", extensions: ["txt"] }],
  });
  if (result.canceled || !result.filePath) return { canceled: true };

  fs.writeFileSync(result.filePath, content, "utf8");
  return { canceled: false, filePath: result.filePath };
});

ipcMain.handle("noise:list", () => readNoiseIndex().map(noisePublicItem));

ipcMain.handle("noise:add", (_event, payload = {}) => {
  const sourceName = cleanString(payload.name, "white-noise");
  const type = cleanString(payload.type, "audio/mpeg");
  const extension = audioExtension(sourceName, type);
  if (!extension) throw new Error("仅支持常见音频文件。");
  const buffer = normalizeNoiseBuffer(payload.buffer);
  if (!buffer || !buffer.length) throw new Error("音频文件为空。");
  if (buffer.length > 200 * 1024 * 1024) throw new Error("音频文件不能超过 200MB。");

  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const safeName = path.basename(sourceName, path.extname(sourceName)).replace(/[<>:"/\\|?*\x00-\x1F]/g, "").trim() || "white-noise";
  const fileName = `${id}.${extension}`;
  fs.mkdirSync(noiseDir(), { recursive: true });
  fs.writeFileSync(path.join(noiseDir(), fileName), buffer);
  const item = {
    id,
    name: safeName.slice(0, 80),
    type,
    size: buffer.length,
    fileName,
    createdAt: Date.now(),
  };
  const items = readNoiseIndex().concat(item);
  writeNoiseIndex(items);
  return noisePublicItem(item);
});

ipcMain.handle("noise:read", (_event, id) => {
  const item = readNoiseIndex().find((entry) => entry.id === cleanString(id));
  if (!item) throw new Error("白噪音不存在。");
  const filePath = path.join(noiseDir(), item.fileName);
  return {
    ...noisePublicItem(item),
    buffer: fs.readFileSync(filePath),
  };
});

ipcMain.handle("noise:delete", (_event, id) => {
  const targetId = cleanString(id);
  const items = readNoiseIndex();
  const item = items.find((entry) => entry.id === targetId);
  if (!item) return false;
  fs.rmSync(path.join(noiseDir(), item.fileName), { force: true });
  writeNoiseIndex(items.filter((entry) => entry.id !== targetId));
  return true;
});

app.on("second-instance", () => {
  showMainWindow();
});

runWhenAppReady(() => {
  if (!mainWindow || mainWindow.isDestroyed()) createWindow();
  createTray();
  checkReminders();
  setInterval(checkReminders, 30000);
  powerMonitor.on("resume", checkReminders);
  const testExitMs = Number(process.env.DEEPSTUDY_TEST_EXIT_AFTER_MS);
  if (requestedTestUserData && Number.isFinite(testExitMs) && testExitMs > 0) {
    setTimeout(() => {
      quitting = true;
      app.quit();
    }, testExitMs);
  }
}).catch((error) => {
  console.error("DeepStudy failed to finish starting:", error);
  app.quit();
});

app.on("window-all-closed", () => {
  if (process.platform !== "win32" && quitting) app.quit();
});

app.on("activate", () => {
  showMainWindow();
});

app.on("before-quit", () => { quitting = true; });
