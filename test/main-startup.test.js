const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { jsonResponse, startMainProcess } = require("./helpers/main-process");

const root = path.resolve(__dirname, "..");
const packageJson = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const preload = fs.readFileSync(path.join(root, "preload.js"), "utf8");

// Stands in for the sync module and records how main.js builds and calls it.
function fakeSyncModule(log) {
  const recorder = (name) => new Proxy({}, {
    get: (_target, method) => (...args) => { log.push(["sync", name, method, args]); return { from: `${name}.${String(method)}` }; },
  });
  const factory = (name) => (options) => { log.push(["create", name, options]); return recorder(name); };
  return { createCredentialStore: factory("credentials"), createStateStore: factory("state"), createDesktopSyncService: factory("service"), createLegacyBackupStore: factory("backups") };
}

test("startup keeps its order: profile path, sync, app id, instance lock, then channels", async (t) => {
  const sync = [];
  const h = await startMainProcess(t, { waitUntilReady: false, modules: { "desktop-sync-service": fakeSyncModule({ push: (entry) => { sync.push(entry); } }) } });
  assert.equal(h.startError, null);
  assert.deepEqual(sync.map(([, name]) => name), ["credentials", "state", "backups", "service"]);
  assert.equal(sync[0][2].filePath, h.file("sync-credentials.json"), "the sync stores must see the final profile path");
  assert.equal(sync[1][2].filePath, h.file("sync-device.json"));
  assert.deepEqual([sync[2][2].userDataPath, sync[2][2].longTasksFilePath], [h.userData, h.file("long-tasks.json")]);
  const names = h.log.map(([name]) => name);
  const expected = ["app.setPath", "app.setAppUserModelId", "app.requestSingleInstanceLock"];
  assert.deepEqual(names.slice(0, expected.length), expected);
  assert.equal(h.windows.length, 0, "no window before Electron is ready");
  assert.deepEqual(new Set(names.slice(expected.length, -1)), new Set(["ipc.handle"]), "every channel is registered synchronously");
  assert.equal(h.handlers.size, 80);
  await h.ready();
  assert.deepEqual(h.take("window", "tray").map(([name]) => name), ["window", "tray"]);
});

test("a second instance exits before registering anything", async (t) => {
  const h = await startMainProcess(t, { lock: false });
  assert.equal(h.startError.message, "process.exit");
  assert.deepEqual(h.log.filter(([name]) => /exit/.test(name)), [["app.exit", 0], ["process.exit", 0]]);
  assert.equal(h.handlers.size, 0);
});

test("unsafe test profiles are refused", async (t) => {
  for (const [env, message] of [
    [{ DEEPSTUDY_TEST_MODE: "0" }, "DEEPSTUDY_TEST_USER_DATA requires DEEPSTUDY_TEST_MODE=1."],
    [{ DEEPSTUDY_TEST_USER_DATA: path.parse(root).root }, "Refusing to use a filesystem root as test userData."],
    [{ DEEPSTUDY_TEST_USER_DATA: os.tmpdir() }, "Test userData must be a descendant of the OS temporary directory."],
    [{ DEEPSTUDY_TEST_USER_DATA: path.join(os.tmpdir(), "..", "elsewhere") }, "Test userData must be a descendant of the OS temporary directory."],
  ]) {
    await t.test(message, async (child) => {
      const h = await startMainProcess(child, { env });
      assert.equal(h.startError?.message, message);
      assert.deepEqual(h.take("app.setPath"), []);
    });
  }
});

test("without a test profile the production folder name is used", async (t) => {
  const h = await startMainProcess(t, { env: { DEEPSTUDY_TEST_USER_DATA: undefined }, waitUntilReady: false });
  assert.equal(h.app.getPath("userData"), path.join(h.sandbox, "appData", "deepstudy"));
});

test("the timed test exit only works with a test profile", async (t) => {
  const h = await startMainProcess(t, { env: { DEEPSTUDY_TEST_EXIT_AFTER_MS: "5000" } });
  t.mock.timers.tick(5000);
  assert.deepEqual(h.take("app.quit"), [["app.quit"]]);
  assert.equal(h.main().close(), false);
});

test("closing all windows keeps the app in the tray", async (t) => {
  const h = await startMainProcess(t);
  h.app.emit("window-all-closed");
  assert.deepEqual(h.take("app.quit"), []);
});

test("main and preload agree on every channel", async (t) => {
  const h = await startMainProcess(t);
  const invoked = [...preload.matchAll(/ipcRenderer\.invoke\(\s*"([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual([...h.handlers.keys()].sort(), [...new Set(invoked)].sort());
});

test("each sync channel calls its one service method with the same arguments", async (t) => {
  const calls = [];
  const h = await startMainProcess(t, { modules: { "desktop-sync-service": fakeSyncModule(calls) } });
  const service = {
    config: "config", "auth-register": "register", "auth-sign-in": "signIn", "auth-recover": "recover", "auth-sign-out": "signOut", session: "session", status: "status",
    "device-register": "registerDevice", "import-preview": "previewImport", "import-commit": "commitImport", "import-progress": "importProgress", "import-progress-save": "saveImportProgress",
    push: "push", pull: "pull", "pull-commit": "commitPull", "outbox-state": "outboxState", "outbox-queue": "queueOutbox", "outbox-settle": "settleOutbox", "records-remember": "recordPulled",
    "enrollment-finish": "finishEnrollment", conflicts: "conflicts", "conflict-status": "conflictStatus", "conflict-reconcile": "reconcileConflict", "conflict-resolve": "resolveConflict",
    "timer-current": "currentTimer", "timer-claim": "claimTimer", "timer-release": "releaseTimer",
  };
  // How many of the caller's arguments each method receives.
  const arity = {
    "auth-sign-out": 0, session: 0, status: 0, "import-progress": 0, "device-register": 2, "import-commit": 2, push: 2, "outbox-queue": 2, "outbox-settle": 2, "records-remember": 2,
    "conflict-status": 2, "conflict-reconcile": 2, "conflict-resolve": 3, "timer-claim": 2, "timer-release": 2,
  };
  for (const [channel, method] of Object.entries(service)) {
    calls.length = 0;
    assert.deepEqual(await h.invoke(`sync:${channel}`, "a", "b", "c", "d"), { from: `service.${method}` });
    assert.deepEqual(calls, [["sync", "service", method, ["a", "b", "c", "d"].slice(0, arity[channel] ?? 1)]], channel);
  }
  for (const [channel, name, method, count] of [
    ["unlock", "credentials", "unlock", 0], ["snapshot-capture-long-tasks", "backups", "captureLongTasks", 0], ["snapshot-verify-long-tasks", "backups", "verifyLongTasks", 1],
    ["backup-create", "backups", "createBackup", 1], ["backup-read-long-tasks", "backups", "readLongTasks", 0],
  ]) {
    calls.length = 0;
    await h.invoke(`sync:${channel}`, "a", "b");
    assert.deepEqual(calls, [["sync", name, method, ["a", "b"].slice(0, count)]], channel);
  }
  calls.length = 0;
  h.take();
  assert.deepEqual(await h.invoke("sync:backup-write-long-tasks", "tasks", "id", "chunks"), { from: "backups.writeLongTasks" });
  assert.deepEqual(calls[0], ["sync", "backups", "writeLongTasks", ["tasks", "id", "chunks"]]);
  assert.deepEqual(await h.invoke("sync:backup-restore", "id"), { from: "backups.restoreBackup" });
  assert.deepEqual(calls.slice(1).map(([, , method]) => method), ["restoreBackup", "readLongTasks"]);
  assert.deepEqual(h.take("send").map(([, , channel, args]) => [channel, args[0]]), [["long-tasks:changed", { from: "backups.writeLongTasks" }], ["long-tasks:changed", { from: "backups.readLongTasks" }]]);
});

test("sync failures cross IPC as data", async (t) => {
  const h = await startMainProcess(t, { modules: { "desktop-sync-service": { ...fakeSyncModule([]), createDesktopSyncService: () => ({ status: () => { throw Object.assign(new Error("满了"), { code: "QUOTA", status: 429 }); } }) } } });
  assert.deepEqual(await h.invoke("sync:status"), { __deepStudySyncError: { message: "满了", code: "QUOTA", status: 429, retryAfterSeconds: 0, details: null } });
});

test("browser verification validates its input, uses the external browser and can be cancelled", async (t) => {
  const seen = [];
  const waitForTurnstileCallback = (options) => new Promise((resolve, reject) => {
    seen.push(options);
    options.signal.addEventListener("abort", () => reject(new Error("验证已取消，可重新验证。")));
    options.finish = resolve;
  });
  const h = await startMainProcess(t, { modules: { "turnstile-callback-server": { waitForTurnstileCallback } } });
  const fail = async (input) => (await h.invoke("sync:turnstile-verify", input)).__deepStudySyncError.message;
  assert.equal(await fail(undefined), "请输入同步服务地址。");
  assert.equal(await fail({ gatewayUrl: "nope" }), "同步服务地址格式无效。");
  assert.equal(await fail({ gatewayUrl: "http://a.example" }), "同步服务地址必须使用 HTTPS。");
  assert.equal(await fail({ gatewayUrl: "https://a.example", action: "x" }), "人机验证动作无效。");
  h.take();
  const first = h.invoke("sync:turnstile-verify", { gatewayUrl: "https://a.example/base//?q=1#h" });
  await h.settle();
  assert.equal(String(seen[0].gatewayUrl), "https://a.example/base");
  assert.deepEqual([seen[0].action, seen[0].timeoutMs], ["sign-in", 120000]);
  await seen[0].openExternal("https://a.example/open");
  assert.deepEqual(h.take("openExternal"), [["openExternal", "https://a.example/open"]]);
  const second = h.invoke("sync:turnstile-verify", { gatewayUrl: "http://localhost:8787", action: "register" });
  assert.equal((await first).__deepStudySyncError.message, "验证已取消，可重新验证。", "a new request replaces the old one");
  await h.invoke("sync:turnstile-cancel");
  assert.equal((await second).__deepStudySyncError.message, "验证已取消，可重新验证。");
  const third = h.invoke("sync:turnstile-verify", { gatewayUrl: "https://a.example" });
  await h.settle();
  assert.equal(h.main().webContents.listenerCount("destroyed"), 1);
  seen[2].finish("token");
  assert.equal(await third, "token");
  assert.equal(h.main().webContents.listenerCount("destroyed"), 0);
  await h.invoke("sync:turnstile-cancel");
});

const release = {
  tag_name: "master-v9.0.0", name: "v9.0.0", html_url: "https://github.com/x",
  assets: ["exe", "dmg"].map((extension) => ({ name: `DeepStudy-Setup-9.0.0.${extension}`, browser_download_url: `https://github.com/x/${extension}` })),
};

test("the update check reports the newest release and keeps the GitHub error if both sources fail", async (t) => {
  let respond = async () => jsonResponse([release]);
  const h = await startMainProcess(t, { fetch: (url) => respond(url) });
  assert.equal(await h.invoke("app:update-current-version"), "1.2.59");
  h.take();
  assert.equal((await h.invoke("app:update-check")).available, true);
  assert.deepEqual(h.take("fetch")[0][3], { accept: "application/vnd.github+json", "user-agent": "DeepStudy/1.2.59 update-checker" });
  respond = async (url) => (/atom/.test(url) ? new Response('<link href="https://github.com/tangchengyu/DeepStudy/releases/tag/master-v8.0.0"/>') : jsonResponse("", { status: 403 }));
  assert.equal((await h.invoke("app:update-check")).latestVersion, "8.0.0", "the public feed is the fallback");
  h.take();
  respond = async (url) => jsonResponse("", { status: /atom/.test(url) ? 500 : 403 });
  await assert.rejects(h.invoke("app:update-check"), { message: "检查更新失败：GitHub 返回 HTTP 403" });
  assert.equal(h.take("fetch").length, 2);
});

for (const [platform, asset, quits] of [["win32", "DeepStudy-Setup-9.0.0.exe", 1], ["darwin", "DeepStudy-Setup-9.0.0.dmg", 0]]) test(`installing downloads the asset and opens it on ${platform}`, async (t) => {
  let openError = "";
  let releases = [release];
  let status = 200;
  const h = await startMainProcess(t, { platform, openPath: async () => openError, fetch: async (url) => (/api\.github|releases\.atom/.test(url) ? jsonResponse(releases) : jsonResponse("exe", { status })) });
  const result = await h.invoke("app:update-install");
  assert.equal(result.opened, true);
  assert.equal(result.filePath, path.join(h.sandbox, "downloads", "DeepStudy Updates", asset));
  assert.equal(fs.readFileSync(result.filePath, "utf8"), "exe");
  h.take();
  t.mock.timers.tick(1500);
  assert.equal(h.take("app.quit").length, quits, "only Windows quits so the installer can replace the files");
  openError = "blocked";
  await assert.rejects(h.invoke("app:update-install"), { message: "安装包已下载，但打开失败：blocked" });
  status = 404;
  await assert.rejects(h.invoke("app:update-install"), { message: "下载更新失败：HTTP 404" });
  releases = [{ ...release, tag_name: "master-v1.0.0", name: "v1.0.0" }];
  const none = await h.invoke("app:update-install");
  assert.deepEqual([none.available, none.opened, none.filePath], [false, false, ""]);
});

test("every module loaded by the main process is inside the packaged files", () => {
  const packaged = packageJson.build.files;
  const covers = (relative) => packaged.some((pattern) => (pattern.endsWith("/**") ? relative.startsWith(pattern.slice(0, -2)) : relative === pattern));
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const relative = path.relative(root, file).replaceAll("\\", "/");
    assert.ok(covers(relative), `${relative} is missing from build.files`);
    const source = fs.readFileSync(file, "utf8");
    for (const [, request] of source.matchAll(/(?:require|import)\(\s*"(\.[^"]+)"\s*\)/g)) visit(require.resolve(path.resolve(path.dirname(file), request)));
  };
  visit(path.join(root, "main.js"));
  assert.ok(seen.size > 9);
});
