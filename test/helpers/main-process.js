// Loads the real main.js with a fake Electron, so tests can drive the main process through
// its IPC channels, windows and files. `log` keeps every Electron call in order.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const Module = require("node:module");
const { EventEmitter } = require("node:events");

const defaultRoot = path.resolve(__dirname, "..", "..");
const copy = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

function createElectron({ log, ready, userAppData, downloads, version, encryptionAvailable, lock, fetch, openPath, saveDialog, notificationsSupported }) {
  const windows = [];
  const handlers = new Map();
  const ipcMain = new EventEmitter();
  ipcMain.handle = (channel, handler) => {
    if (handlers.has(channel)) throw new Error(`Attempted to register a second handler for '${channel}'`);
    handlers.set(channel, handler);
    log.push(["ipc.handle", channel]);
  };

  class FakeWindow extends EventEmitter {
    static getAllWindows() { return windows.filter((window) => !window.destroyed); }
    static fromWebContents(contents) { return windows.find((window) => window.webContents === contents) || null; }
    constructor(options) {
      super();
      this.options = options;
      this.label = `${options.title}#${windows.length}`;
      this.size = [options.width, options.height];
      this.visible = options.show !== false;
      this.top = Boolean(options.alwaysOnTop);
      this.maximized = false;
      this.fullScreen = false;
      this.minimized = false;
      this.destroyed = false;
      this.webContents = new EventEmitter();
      this.webContents.send = (channel, ...args) => log.push(["send", this.label, channel, copy(args)]);
      windows.push(this);
      log.push(["window", this.label, copy({ ...options, icon: options.icon && path.basename(options.icon), webPreferences: { ...options.webPreferences, preload: path.basename(options.webPreferences.preload) } })]);
    }
    note(name, ...args) { log.push([name, this.label, ...copy(args)]); }
    loadFile(file, options) { this.file = file; this.note("loadFile", path.basename(file), options || null); return Promise.resolve(); }
    setMenuBarVisibility(value) { this.note("setMenuBarVisibility", value); }
    show() { this.note("show"); this.visible = true; this.emit("show"); }
    showInactive() { this.note("showInactive"); this.visible = true; }
    hide() { this.note("hide"); this.visible = false; }
    focus() { this.note("focus"); }
    moveTop() { this.note("moveTop"); }
    center() { this.note("center"); }
    reload() { this.note("reload"); }
    restore() { this.note("restore"); this.minimized = false; }
    unmaximize() { this.note("unmaximize"); this.maximized = false; }
    flashFrame(value) { this.note("flashFrame", value); }
    setSize(...size) { this.note("setSize", ...size); this.size = size; this.emit("resize"); }
    getSize() { return this.size; }
    getMinimumSize() { return [this.options.minWidth, this.options.minHeight]; }
    setAlwaysOnTop(value, level) { this.note("setAlwaysOnTop", value, level); this.top = value; }
    isAlwaysOnTop() { return this.top; }
    isVisible() { return this.visible; }
    isMaximized() { return this.maximized; }
    isFullScreen() { return this.fullScreen; }
    // The system reports the end of the animation later; a test emits "leave-full-screen" itself.
    setFullScreen(value) { this.note("setFullScreen", value); this.fullScreen = value; }
    isMinimized() { return this.minimized; }
    isDestroyed() { return this.destroyed; }
    setIgnoreMouseEvents() {}
    setVisibleOnAllWorkspaces() {}
    setBounds() {}
    getBounds() { return { x: 0, y: 0, width: this.size[0], height: this.size[1] }; }
    destroy() { this.destroyed = true; this.emit("closed"); }
    // Mirrors Electron: "close" can be prevented, otherwise the window goes away.
    close() {
      let prevented = false;
      this.emit("close", { preventDefault: () => { prevented = true; } });
      if (!prevented) this.destroy();
      return prevented;
    }
  }

  const app = new EventEmitter();
  let isReady = false;
  const readyPromise = ready.then(() => { isReady = true; });
  const paths = { appData: userAppData, downloads };
  Object.assign(app, {
    getPath: (name) => paths[name],
    setPath: (name, value) => { paths[name] = value; log.push(["app.setPath", name]); },
    getVersion: () => version,
    isReady: () => isReady,
    whenReady: () => readyPromise,
    setAppUserModelId: (id) => log.push(["app.setAppUserModelId", id]),
    requestSingleInstanceLock: () => { log.push(["app.requestSingleInstanceLock"]); return lock; },
    exit: (code) => log.push(["app.exit", code]),
    quit: () => { log.push(["app.quit"]); app.emit("before-quit"); },
  });

  const trays = [];
  class Tray extends EventEmitter {
    constructor(image) { super(); this.image = image; trays.push(this); log.push(["tray", image.name]); }
    setToolTip(text) { log.push(["tray.setToolTip", text]); }
    setContextMenu(menu) { this.menu = menu; log.push(["tray.menu", menu.map((item) => item.label || item.type)]); }
    setImage(image) { log.push(["tray.setImage", image.name]); }
  }
  const image = (name) => ({ name, isEmpty: () => name === "empty", resize: ({ width, height }) => image(`${name}@${width}x${height}`) });
  const notifications = [];
  class Notification extends EventEmitter {
    static isSupported() { return notificationsSupported; }
    constructor(options) { super(); this.options = options; notifications.push(this); }
    show() { log.push(["notification", copy(this.options)]); }
  }
  const powerMonitor = new EventEmitter();
  const screen = new EventEmitter();
  const area = { x: 0, y: 0, width: 1440, height: 900 };
  const cursor = { x: 700, y: 700 };
  screen.getPrimaryDisplay = () => ({ workArea: area, bounds: area });
  screen.getDisplayNearestPoint = screen.getPrimaryDisplay;
  screen.getCursorScreenPoint = () => ({ ...cursor });

  return {
    windows, handlers, trays, notifications, cursor,
    electron: {
      app, BrowserWindow: FakeWindow, ipcMain, Tray, Notification, powerMonitor, screen,
      Menu: { buildFromTemplate: (template) => template },
      nativeImage: {
        createEmpty: () => image("empty"),
        createFromPath: (file) => image(path.basename(file)),
        createFromDataURL: (url) => image(url.includes("%23e8888a") ? "svg-alert" : "svg-normal"),
      },
      dialog: { showSaveDialog: async (window, options) => { log.push(["dialog", window?.label, copy(options)]); return saveDialog(options); } },
      safeStorage: {
        isEncryptionAvailable: () => encryptionAvailable(),
        encryptString: (text) => { log.push(["encrypt"]); return Buffer.from(`sealed:${text}`); },
        decryptString: (buffer) => {
          log.push(["decrypt"]);
          const text = buffer.toString();
          if (!text.startsWith("sealed:")) throw new Error("cannot decrypt");
          return text.slice("sealed:".length);
        },
      },
      shell: {
        openExternal: async (url) => { log.push(["openExternal", url]); },
        openPath: async (file) => { log.push(["openPath", path.basename(file)]); return openPath(file); },
      },
      net: {
        fetch: async (url, init = {}) => {
          log.push(["fetch", String(url), init.method || "GET", copy(init.headers || {}), init.body ? JSON.parse(init.body) : null]);
          return fetch(String(url), init);
        },
      },
    },
  };
}

function jsonResponse(body, { status = 200 } = {}) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return new Response(text, { status });
}

/**
 * @param {object} t node:test context; timers and Date are mocked until the test ends.
 * @param {object} [options] files to seed under userData, plus Electron behaviour overrides.
 */
async function startMainProcess(t, options = {}) {
  const {
    root = defaultRoot, files = {}, now = Date.parse("2026-03-04T05:06:07Z"), env = {}, lock = true, version = "1.2.59",
    fetch = async () => { throw new Error("fetch failed"); }, openPath = async () => "", saveDialog = async () => ({ canceled: true }),
    encryptionAvailable = () => true, notificationsSupported = true, modules = {}, waitUntilReady = true, platform = "win32",
  } = options;
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "deepstudy-main-"));
  const userData = path.join(sandbox, "profile");
  fs.mkdirSync(userData, { recursive: true });
  for (const [name, value] of Object.entries(files)) {
    const target = path.join(userData, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, Buffer.isBuffer(value) || typeof value === "string" ? value : JSON.stringify(value));
  }
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now });

  const log = [];
  let markReady;
  const ready = new Promise((resolve) => { markReady = resolve; });
  const fake = createElectron({
    log, ready, version, lock, fetch, openPath, saveDialog, encryptionAvailable, notificationsSupported,
    userAppData: path.join(sandbox, "appData"), downloads: path.join(sandbox, "downloads"),
  });

  const previousEnv = {};
  const nextEnv = { DEEPSTUDY_TEST_MODE: "1", DEEPSTUDY_TEST_USER_DATA: userData, DEEPSTUDY_TEST_EXIT_AFTER_MS: undefined, PORTABLE_EXECUTABLE_FILE: undefined, ...env };
  for (const [key, value] of Object.entries(nextEnv)) {
    previousEnv[key] = process.env[key];
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  const platformProperty = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { ...platformProperty, value: platform });
  let seed = 7;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  t.mock.method(Math, "random", random);
  t.mock.method(crypto, "randomBytes", (size) => Buffer.from(Array.from({ length: size }, () => Math.floor(random() * 256))));
  t.mock.method(process, "exit", (code) => { log.push(["process.exit", code]); throw new Error("process.exit"); });

  const load = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === "electron") return fake.electron;
    const replacement = Object.keys(modules).find((name) => request.endsWith(name));
    return replacement ? modules[replacement] : load.call(this, request, parent, isMain);
  };
  const isAppModule = (file) => file.startsWith(root + path.sep) && !file.includes(`${path.sep}node_modules${path.sep}`)
    && !file.startsWith(path.join(root, "test") + path.sep);
  const clearModules = () => Object.keys(require.cache).filter(isAppModule).forEach((file) => delete require.cache[file]);
  const restoreEnv = () => {
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  };
  t.after(() => {
    Module._load = load;
    Object.defineProperty(process, "platform", platformProperty);
    clearModules();
    restoreEnv();
    fs.rmSync(sandbox, { recursive: true, force: true });
  });

  const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
  clearModules();
  let startError = null;
  try { require(path.join(root, "main.js")); } catch (error) { startError = error; }
  log.push(["-- main.js loaded"]);
  const h = {
    ...fake, log, userData, sandbox, startError, settle,
    app: fake.electron.app,
    ready: async () => { markReady(); await settle(); },
    /** Calls a handler the way ipcRenderer.invoke does. The sender defaults to the main window. */
    invoke: async (channel, ...args) => {
      const handler = fake.handlers.get(channel);
      if (!handler) throw new Error(`No handler for ${channel}`);
      return handler({ sender: h.main()?.webContents }, ...args);
    },
    invokeFrom: async (window, channel, ...args) => fake.handlers.get(channel)({ sender: window.webContents }, ...args),
    main: () => fake.windows.find((window) => window.options.title === "DeepStudy" && !window.destroyed && window.options.minWidth),
    window: (title) => fake.windows.filter((window) => window.options.title === title && !window.destroyed).at(-1),
    /** Log entries since the last call, optionally filtered by their first item. */
    take: (...names) => { const taken = log.splice(0); return names.length ? taken.filter(([name]) => names.includes(name)) : taken; },
    file: (name) => path.join(userData, name),
    readJson: (name) => JSON.parse(fs.readFileSync(path.join(userData, name), "utf8")),
    exists: (name) => fs.existsSync(path.join(userData, name)),
  };
  if (waitUntilReady && !startError) await h.ready();
  return h;
}

module.exports = { jsonResponse, startMainProcess };
