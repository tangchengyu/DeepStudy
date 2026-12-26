const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const MODULE_PATH = "../renderer/desktop-sync-service";

function signedInServiceForRequest(fetch, options = {}) {
  let token = "existing-login";
  const { createDesktopSyncService } = require(MODULE_PATH);
  return {
    token: () => token,
    service: createDesktopSyncService({
      fetch, ...options,
      credentialStore: { loadToken: () => token, clearToken: () => { token = ""; } },
      stateStore: { read: () => ({ gatewayUrl: "https://gateway.example", deviceId: "desktop-request-errors", activeScopeKey: "alice" }), update() {} },
    }),
  };
}

test("quota errors retain login and expose Retry-After for automatic recovery", async () => {
  const { service, token } = signedInServiceForRequest(async () => Response.json(
    { error: "SYNC_DAILY_READ_LIMIT", message: "Daily quota exceeded" },
    { status: 503, headers: { "Retry-After": "7200" } },
  ));
  await assert.rejects(service.session(), (error) => {
    assert.equal(error.code, "SYNC_DAILY_READ_LIMIT");
    assert.equal(error.retryAfterSeconds, 7200);
    assert.equal(error.details.error, "SYNC_DAILY_READ_LIMIT");
    return true;
  });
  assert.equal(token(), "existing-login");
});

test("structured retry delay remains available without a Retry-After header", async () => {
  const { service } = signedInServiceForRequest(async () => Response.json(
    { error: "SYNC_DAILY_WRITE_LIMIT", retryAfterSeconds: 5000 }, { status: 503 },
  ));
  await assert.rejects(service.session(), (error) => error.retryAfterSeconds === 5000);
});

test("a connection lost while reading the response body becomes a recoverable network error", async () => {
  const { service, token } = signedInServiceForRequest(async () => ({
    ok: true, status: 200, headers: new Headers(), text: async () => { throw new TypeError("terminated"); },
  }));
  await assert.rejects(service.session(), (error) => error.code === "NETWORK_ERROR");
  assert.equal(token(), "existing-login");
});

async function withTempDir(run) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "deepstudy-sync-test-"));
  try {
    return await run(directory);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

test("bearer persistence uses OS encryption and never writes the reusable token", async () => {
  const { createCredentialStore } = require(MODULE_PATH);
  await withTempDir((directory) => {
    const safeStorage = {
      isEncryptionAvailable: () => true,
      getSelectedStorageBackend: () => "dpapi",
      encryptString: (value) => Buffer.from(`protected:${value}`, "utf8"),
      decryptString: (value) => value.toString("utf8").replace(/^protected:/, ""),
    };
    const filePath = path.join(directory, "sync-session.json");
    const store = createCredentialStore({ fs, filePath, safeStorage, platform: "win32" });

    const result = store.saveToken("secret-bearer-token");
    assert.equal(result.persistence, "os-encrypted");
    assert.equal(store.loadToken(), "secret-bearer-token");
    assert.doesNotMatch(fs.readFileSync(filePath, "utf8"), /secret-bearer-token/);
  });
});

test("insecure or unavailable OS storage degrades to memory-only persistence", async () => {
  const { createCredentialStore } = require(MODULE_PATH);
  await withTempDir((directory) => {
    const filePath = path.join(directory, "sync-session.json");
    const store = createCredentialStore({
      fs,
      filePath,
      platform: "linux",
      safeStorage: {
        isEncryptionAvailable: () => true,
        getSelectedStorageBackend: () => "basic_text",
        encryptString: (value) => Buffer.from(value),
        decryptString: (value) => value.toString("utf8"),
      },
    });

    const result = store.saveToken("memory-secret");
    assert.equal(result.persistence, "memory-only");
    assert.equal(store.loadToken(), "memory-secret");
    assert.equal(fs.existsSync(filePath), false);
    assert.match(result.warning, /仅保留在本次运行的内存/);
  });
});

test("credential encryption availability is checked lazily after Electron becomes ready", async () => {
  const { createCredentialStore } = require(MODULE_PATH);
  await withTempDir((directory) => {
    let ready = false;
    const store = createCredentialStore({
      fs,
      filePath: path.join(directory, "sync-session.json"),
      platform: "win32",
      safeStorage: {
        isEncryptionAvailable: () => ready,
        encryptString: (value) => Buffer.from(`ready:${value}`),
        decryptString: (value) => value.toString().replace(/^ready:/, ""),
      },
    });
    ready = true;
    assert.equal(store.saveToken("after-ready").persistence, "os-encrypted");
    assert.equal(store.loadToken(), "after-ready");
  });
});

test("desktop sync uses the production gateway by default and migrates blank local state", async () => {
  const { DEFAULT_GATEWAY_URL, createStateStore } = require(MODULE_PATH);
  await withTempDir((directory) => {
    const filePath = path.join(directory, "sync-device.json");
    const first = createStateStore({ fs, filePath, createDeviceId: () => "desktop-default-device" });
    assert.equal(first.read().gatewayUrl, DEFAULT_GATEWAY_URL);

    fs.writeFileSync(filePath, JSON.stringify({ version: 2, gatewayUrl: "", deviceId: "desktop-blank-device", scopes: {} }));
    const restored = createStateStore({ fs, filePath, createDeviceId: () => "unexpected-device" });
    assert.equal(restored.read().gatewayUrl, DEFAULT_GATEWAY_URL);
  });
});

test("durable scoped outbox merges entity edits, retains tombstones, and survives a restart", async () => {
  const { createStateStore } = require(MODULE_PATH);
  await withTempDir((directory) => {
    const filePath = path.join(directory, "sync-device.json");
    const first = createStateStore({ fs, filePath, createDeviceId: () => "desktop-durable-device" });
    const scope = first.activateScope({ gatewayUrl: "https://gateway.example/", username: "Alice" });
    first.queueMutations(scope.scopeKey, [{
      mutationId: "desktop:one",
      baseRevision: 4,
      record: { entityType: "long_task", entityId: "task-1", payload: { id: "task-1", title: "first" }, deleted: false },
    }]);
    first.queueMutations(scope.scopeKey, [{
      mutationId: "desktop:two",
      baseRevision: 4,
      record: { entityType: "long_task", entityId: "task-1", payload: { id: "task-1", title: "second" }, deleted: false },
    }]);
    first.queueMutations(scope.scopeKey, [{
      mutationId: "desktop:delete",
      baseRevision: 4,
      record: { entityType: "long_task", entityId: "task-1", payload: { id: "task-1" }, deleted: true },
    }]);

    const restarted = createStateStore({ fs, filePath, createDeviceId: () => "unexpected-device" });
    const state = restarted.readScope(scope.scopeKey);
    assert.equal(state.outbox.length, 1);
    assert.equal(state.outbox[0].mutationId, "desktop:delete");
    assert.equal(state.outbox[0].record.deleted, true);
    assert.equal(state.outbox[0].baseRevision, 4);
  });
});

test("startup rebinds legacy pending mutations to the current device ID", async () => {
  const { createStateStore } = require(MODULE_PATH);
  await withTempDir((directory) => {
    const filePath = path.join(directory, "sync-device.json");
    const first = createStateStore({ fs, filePath, createDeviceId: () => "desktop-original-device" });
    const scope = first.activateScope({ gatewayUrl: "https://gateway.example", username: "alice" });
    first.queueMutations(scope.scopeKey, [{
      mutationId: "desktop:legacy-mutation",
      baseRevision: 1,
      record: {
        entityType: "soul_quote",
        entityId: "quote-1",
        payload: { id: "quote-1", text: "Preserve this quote." },
        deleted: true,
        deviceId: "desktop-original-device",
      },
    }]);

    const legacyState = JSON.parse(fs.readFileSync(filePath, "utf8"));
    legacyState.deviceId = "desktop-recovered-device";
    fs.writeFileSync(filePath, JSON.stringify(legacyState), "utf8");

    const restored = createStateStore({ fs, filePath, createDeviceId: () => "unexpected-device" });
    const recoveredMutation = restored.readScope(scope.scopeKey).outbox[0];
    assert.equal(recoveredMutation.record.deviceId, "desktop-recovered-device");
    assert.equal(recoveredMutation.record.entityType, "soul_quote");
    assert.equal(recoveredMutation.record.deleted, true);
    assert.equal(JSON.parse(fs.readFileSync(filePath, "utf8")).scopes[scope.scopeKey].outbox[0].record.deviceId, "desktop-recovered-device");
  });
});

test("queueing replaces stale in-memory mutation device IDs before persistence", async () => {
  const { createStateStore } = require(MODULE_PATH);
  await withTempDir((directory) => {
    const store = createStateStore({ fs, filePath: path.join(directory, "sync-device.json"), createDeviceId: () => "desktop-current-device" });
    const scope = store.activateScope({ gatewayUrl: "https://gateway.example", username: "alice" });
    store.queueMutations(scope.scopeKey, [{
      mutationId: "desktop:cached-stale",
      baseRevision: 2,
      record: {
        entityType: "reflection",
        entityId: "reflection-1",
        payload: { id: "reflection-1", notes: "local edit" },
        deleted: false,
        revision: 2,
        clientUpdatedAt: 10,
        serverUpdatedAt: null,
        deviceId: "desktop-stale-device",
      },
    }]);

    const stored = store.readScope(scope.scopeKey).outbox[0];
    assert.equal(stored.record.deviceId, "desktop-current-device");
    assert.equal(JSON.parse(fs.readFileSync(path.join(directory, "sync-device.json"), "utf8"))
      .scopes[scope.scopeKey].outbox[0].record.deviceId, "desktop-current-device");
  });
});

test("outbox records and cursors are isolated by normalized gateway origin and account", async () => {
  const { createStateStore } = require(MODULE_PATH);
  await withTempDir((directory) => {
    const store = createStateStore({ fs, filePath: path.join(directory, "sync-device.json"), createDeviceId: () => "desktop-isolated-device" });
    const alice = store.activateScope({ gatewayUrl: "https://gateway.example/", username: "Alice" });
    store.queueMutations(alice.scopeKey, [{
      mutationId: "desktop:alice",
      baseRevision: 0,
      record: { entityType: "reflection", entityId: "r1", payload: { id: "r1" }, deleted: false },
    }]);
    store.updateScope(alice.scopeKey, { cursor: 19 });
    const bob = store.activateScope({ gatewayUrl: "https://gateway.example", username: "Bob" });
    assert.notEqual(alice.scopeKey, bob.scopeKey);
    assert.equal(store.readScope(bob.scopeKey).outbox.length, 0);
    assert.equal(store.readScope(bob.scopeKey).cursor, 0);
    assert.equal(store.readScope(alice.scopeKey).outbox.length, 1);
    assert.equal(store.readScope(alice.scopeKey).cursor, 19);
  });
});

test("corrupt primary sync state restores complete scoped data from the verified backup", async () => {
  const { createStateStore } = require(MODULE_PATH);
  await withTempDir((directory) => {
    const filePath = path.join(directory, "sync-device.json");
    const store = createStateStore({ fs, filePath, createDeviceId: () => "desktop-backup-device" });
    const scope = store.activateScope({ gatewayUrl: "https://gateway.example", username: "alice" });
    store.queueMutations(scope.scopeKey, [{ mutationId: "desktop:backup", baseRevision: 2, record: { entityType: "reflection", entityId: "r1", payload: { id: "r1" }, deleted: false } }]);
    store.updateScope(scope.scopeKey, { cursor: 9, pendingImport: { importId: "import-1", snapshotHash: "hash", nextIndex: 2 } });
    fs.writeFileSync(filePath, "{broken", "utf8");
    const restored = createStateStore({ fs, filePath, createDeviceId: () => "unexpected-device" });
    const recoveredScope = restored.readScope(scope.scopeKey);
    assert.equal(recoveredScope.cursor, 9);
    assert.equal(recoveredScope.outbox[0].mutationId, "desktop:backup");
    assert.equal(recoveredScope.pendingImport.nextIndex, 2);
    assert.doesNotThrow(() => JSON.parse(fs.readFileSync(filePath, "utf8")));
  });
});

test("backup recovery keeps the verified backup and recovered state when primary promotion is interrupted", async () => {
  const { createStateStore } = require(MODULE_PATH);
  await withTempDir((directory) => {
    const filePath = path.join(directory, "sync-device.json");
    const store = createStateStore({ fs, filePath, createDeviceId: () => "desktop-recovery-device" });
    const alice = store.activateScope({ gatewayUrl: "https://gateway.example", username: "alice" });
    store.updateScope(alice.scopeKey, { cursor: 17 });
    fs.writeFileSync(filePath, "{corrupt-primary", "utf8");
    const interruptedFs = Object.create(fs);
    interruptedFs.renameSync = () => { throw Object.assign(new Error("simulated crash"), { code: "EACCES" }); };
    const recovered = createStateStore({ fs: interruptedFs, filePath, createDeviceId: () => "unexpected-device" });
    assert.equal(recovered.readScope(alice.scopeKey).cursor, 17);
    assert.equal(JSON.parse(fs.readFileSync(`${filePath}.bak`, "utf8")).scopes[alice.scopeKey].cursor, 17);
  });
});

test("two-phase pull commits cursor and known records atomically only for the captured scope", async () => {
  const { createStateStore } = require(MODULE_PATH);
  await withTempDir((directory) => {
    const store = createStateStore({ fs, filePath: path.join(directory, "sync-device.json"), createDeviceId: () => "desktop-pull-device" });
    const alice = store.activateScope({ gatewayUrl: "https://gateway.example", username: "alice" });
    store.commitPull({ scopeKey: alice.scopeKey, expectedOldCursor: 0, newCursor: 4, records: [{ entityType: "reflection", entityId: "r1", payload: { id: "r1" }, deleted: false, revision: 3 }] });
    assert.equal(store.readScope(alice.scopeKey).cursor, 4);
    assert.equal(store.readScope(alice.scopeKey).revisions["reflection\u0000r1"], 3);
    store.activateScope({ gatewayUrl: "https://gateway.example", username: "bob" });
    assert.throws(() => store.commitPull({ scopeKey: alice.scopeKey, expectedOldCursor: 4, newCursor: 5, records: [] }), /账号已切换/);
  });
});

test("push rebinds stale outgoing mutations to the request device ID", async () => {
  const { createCredentialStore, createDesktopSyncService, createStateStore } = require(MODULE_PATH);
  await withTempDir(async (directory) => {
    const stateStore = createStateStore({ fs, filePath: path.join(directory, "state.json"), createDeviceId: () => "desktop-current-push-device" });
    const credentialStore = createCredentialStore({ fs, filePath: path.join(directory, "token.json"), platform: "linux", safeStorage: { isEncryptionAvailable: () => false } });
    const scope = stateStore.activateScope({ gatewayUrl: "https://gateway.example", username: "alice" });
    credentialStore.saveToken("token-a", scope.scopeKey);
    let requestBody = null;
    let requestDevice = "";
    const service = createDesktopSyncService({
      credentialStore,
      stateStore,
      fetch: async (_url, init) => {
        requestDevice = init.headers["X-Device-Id"];
        requestBody = JSON.parse(init.body);
        return Response.json({ results: [] });
      },
    });

    await service.push([{
      mutationId: "desktop:stale-direct",
      baseRevision: 1,
      record: {
        entityType: "reflection",
        entityId: "reflection-1",
        payload: { id: "reflection-1", notes: "cached edit" },
        deleted: false,
        revision: 1,
        clientUpdatedAt: 10,
        serverUpdatedAt: null,
        deviceId: "desktop-stale-push-device",
      },
    }], { expectedScopeKey: scope.scopeKey, expectedAuthGeneration: stateStore.read().authGeneration });

    assert.equal(requestDevice, "desktop-current-push-device");
    assert.equal(requestBody.mutations[0].record.deviceId, "desktop-current-push-device");
  });
});

test("an in-flight account A push never commits through account B scope or token", async () => {
  const { createCredentialStore, createDesktopSyncService, createStateStore } = require(MODULE_PATH);
  await withTempDir(async (directory) => {
    const stateStore = createStateStore({ fs, filePath: path.join(directory, "state.json"), createDeviceId: () => "desktop-race-device" });
    const credentialStore = createCredentialStore({ fs, filePath: path.join(directory, "token.json"), platform: "linux", safeStorage: { isEncryptionAvailable: () => false } });
    const alice = stateStore.activateScope({ gatewayUrl: "https://gateway.example", username: "alice" });
    credentialStore.saveToken("token-a", alice.scopeKey);
    let release;
    const waiting = new Promise((resolve) => { release = resolve; });
    let authorization;
    const service = createDesktopSyncService({
      credentialStore, stateStore,
      fetch: async (_url, init) => { authorization = init.headers.Authorization; await waiting; return Response.json({ results: [] }); },
    });
    const binding = { expectedScopeKey: alice.scopeKey, expectedAuthGeneration: stateStore.read().authGeneration };
    const request = service.push([], binding);
    await Promise.resolve();
    stateStore.update({ activeScopeKey: "", authGeneration: stateStore.read().authGeneration + 1 });
    credentialStore.clearToken();
    const bob = stateStore.activateScope({ gatewayUrl: "https://gateway.example", username: "bob" });
    credentialStore.saveToken("token-b", bob.scopeKey);
    release();
    await assert.rejects(request, (error) => error.code === "SCOPE_CHANGED");
    assert.equal(authorization, "Bearer token-a");
  });
});

test("a late account A unauthorized response cannot clear account B credentials", async () => {
  const { createCredentialStore, createDesktopSyncService, createStateStore } = require(MODULE_PATH);
  await withTempDir(async (directory) => {
    const stateStore = createStateStore({ fs, filePath: path.join(directory, "state.json"), createDeviceId: () => "desktop-401-device" });
    const credentialStore = createCredentialStore({ fs, filePath: path.join(directory, "token.json"), platform: "linux", safeStorage: { isEncryptionAvailable: () => false } });
    const alice = stateStore.activateScope({ gatewayUrl: "https://gateway.example", username: "alice" });
    credentialStore.saveToken("token-a", alice.scopeKey);
    let release;
    const waiting = new Promise((resolve) => { release = resolve; });
    const service = createDesktopSyncService({
      credentialStore, stateStore,
      fetch: async () => { await waiting; return Response.json({ error: "UNAUTHORIZED" }, { status: 401 }); },
    });
    const pending = service.session();
    await Promise.resolve();
    stateStore.update({ activeScopeKey: "", username: "", authGeneration: stateStore.read().authGeneration + 1 });
    credentialStore.clearToken();
    const bob = stateStore.activateScope({ gatewayUrl: "https://gateway.example", username: "bob" });
    credentialStore.saveToken("token-b", bob.scopeKey);
    release();
    await assert.rejects(pending);
    assert.equal(stateStore.read().activeScopeKey, bob.scopeKey);
    assert.equal(credentialStore.loadToken(), "token-b");
  });
});

test("sign-out and a new sign-in are serialized so the older cleanup cannot erase the new session", async () => {
  const { createCredentialStore, createDesktopSyncService, createStateStore } = require(MODULE_PATH);
  await withTempDir(async (directory) => {
    const stateStore = createStateStore({ fs, filePath: path.join(directory, "state.json"), createDeviceId: () => "desktop-auth-lock" });
    const credentialStore = createCredentialStore({ fs, filePath: path.join(directory, "token.json"), platform: "linux", safeStorage: { isEncryptionAvailable: () => false } });
    const alice = stateStore.activateScope({ gatewayUrl: "https://gateway.example", username: "alice" });
    credentialStore.saveToken("token-a", alice.scopeKey);
    let releaseSignOut;
    const waiting = new Promise((resolve) => { releaseSignOut = resolve; });
    const routes = [];
    const service = createDesktopSyncService({
      credentialStore, stateStore,
      fetch: async (url) => {
        const route = new URL(url).pathname;
        routes.push(route);
        if (route === "/api/auth/sign-out") { await waiting; return Response.json({ ok: true }); }
        if (route === "/v1/auth/sign-in") return new Response(JSON.stringify({ user: { username: "bob" } }), { headers: { "set-auth-token": "token-b" } });
        throw new Error(`unexpected ${route}`);
      },
    });
    const signingOut = service.signOut();
    await Promise.resolve();
    const signingIn = service.signIn({ gatewayUrl: "https://gateway.example", username: "bob", password: "long-enough-password", turnstileToken: "ok" });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(routes, ["/api/auth/sign-out"]);
    releaseSignOut();
    await signingOut;
    await signingIn;
    assert.equal(stateStore.read().username, "bob");
    assert.equal(credentialStore.loadToken(), "token-b");
  });
});

test("gateway enrollment keeps bearer tokens behind the main-process interface", async () => {
  const { createDesktopSyncService } = require(MODULE_PATH);
  const requests = [];
  let storedToken = "";
  const credentialStore = {
    saveToken(value) { storedToken = value; return { persistence: "os-encrypted", warning: "" }; },
    loadToken() { return storedToken; },
    clearToken() { storedToken = ""; },
    securityStatus() { return { persistence: "os-encrypted", warning: "" }; },
  };
  const state = { gatewayUrl: "", deviceId: "desktop-test-device", username: "", cursor: 42 };
  const stateStore = {
    read: () => ({ ...state }),
    update: (patch) => Object.assign(state, patch),
  };
  const fakeFetch = async (url, init = {}) => {
    requests.push({ url, init });
    const pathname = new URL(url).pathname;
    if (pathname === "/v1/auth/register") {
      return new Response(JSON.stringify({ user: { username: "alice" }, recoveryCode: "recover-once" }), {
        status: 200,
        headers: { "content-type": "application/json", "set-auth-token": "server-bearer" },
      });
    }
    if (pathname === "/v1/auth/session") {
      return Response.json({ user: { id: "user-1", username: "alice", email: "hidden@example.invalid" } });
    }
    if (pathname === "/api/auth/sign-out") return Response.json({ success: true });
    throw new Error(`Unexpected request: ${pathname}`);
  };
  const service = createDesktopSyncService({ fetch: fakeFetch, credentialStore, stateStore });

  const registration = await service.register({
    gatewayUrl: "https://gateway.example",
    username: "alice",
    password: "correct horse battery staple",
    turnstileToken: "challenge",
  });
  assert.equal(registration.recoveryCode, "recover-once");
  assert.equal("token" in registration, false);
  assert.equal("email" in registration.user, false);
  assert.equal(storedToken, "server-bearer");

  const session = await service.session();
  assert.deepEqual(session.user, { id: "user-1", username: "alice" });
  assert.equal(requests[1].init.headers.Authorization, "Bearer server-bearer");
  assert.equal(requests[1].init.headers["X-Device-Id"], "desktop-test-device");
  assert.equal(JSON.stringify(session).includes("server-bearer"), false);

  await service.signOut();
  assert.equal(storedToken, "");
  assert.equal(state.cursor, 0);
});

test("gateway config is fetched before auth without exposing bearer credentials", async () => {
  const { createDesktopSyncService } = require(MODULE_PATH);
  const requests = [];
  const service = createDesktopSyncService({
    fetch: async (url, init = {}) => {
      requests.push({ url, init });
      return Response.json({ turnstileSiteKey: "site-key-123", minimumPasswordLength: 12 });
    },
    credentialStore: {
      loadToken: () => "stored-token",
      saveToken: () => ({ persistence: "memory-only", warning: "" }),
      clearToken() {},
      securityStatus: () => ({ persistence: "memory-only", warning: "" }),
    },
    stateStore: {
      read: () => ({ gatewayUrl: "https://gateway.example", deviceId: "desktop-config-device", username: "" }),
      update() {},
    },
  });

  const config = await service.config({ gatewayUrl: "https://gateway.example/" });

  assert.deepEqual(config, { turnstileSiteKey: "site-key-123", minimumPasswordLength: 12 });
  assert.match(requests[0].url, /^https:\/\/gateway\.example\/v1\/config$/);
  assert.equal(requests[0].init.headers.Authorization, undefined);
  assert.equal(requests[0].init.headers["X-Device-Id"], "desktop-config-device");
});

test("gateway requests time out so manual sync cannot remain pending forever", async () => {
  const { createDesktopSyncService } = require(MODULE_PATH);
  let aborted = false;
  const state = {
    gatewayUrl: "https://gateway.example",
    deviceId: "desktop-timeout-device",
    username: "alice",
    activeScopeKey: "scope-timeout",
    authGeneration: 1,
  };
  const service = createDesktopSyncService({
    requestTimeoutMs: 5,
    fetch: async (_url, init = {}) => new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => {
        aborted = true;
        reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
      });
    }),
    credentialStore: {
      loadToken: () => "token",
      saveToken: () => ({ persistence: "memory-only", warning: "" }),
      clearToken() {},
      scopeKey: () => "scope-timeout",
      securityStatus: () => ({ persistence: "memory-only", warning: "" }),
    },
    stateStore: {
      read: () => ({ ...state }),
      update: (patch) => Object.assign(state, patch),
      readScope: () => ({
        scopeKey: "scope-timeout",
        cursor: 0,
        enrolled: true,
        outbox: [],
        revisions: {},
        records: {},
        deferredPullRecords: [],
      }),
    },
  });

  await assert.rejects(
    service.pull({ cursor: 0, limit: 1 }),
    (error) => error.code === "NETWORK_TIMEOUT" && /超时/.test(error.message),
  );
  assert.equal(aborted, true);
});

test("gateway client requires an explicit takeover flag and uses the conflict-resolution contract", async () => {
  const { createDesktopSyncService } = require(MODULE_PATH);
  const requests = [];
  const service = createDesktopSyncService({
    fetch: async (url, init) => {
      requests.push({ url, init });
      return Response.json({ ok: true });
    },
    credentialStore: {
      loadToken: () => "token",
      saveToken: () => ({ persistence: "memory-only", warning: "" }),
      clearToken() {},
      securityStatus: () => ({ persistence: "memory-only", warning: "" }),
    },
    stateStore: {
      read: () => ({ gatewayUrl: "https://gateway.example", deviceId: "desktop-device-8", username: "alice" }),
      update() {},
    },
  });

  await assert.rejects(
    service.claimTimer({ mode: "focus", status: "running", plannedMs: 1500000, takeover: "yes" }),
    /“接管并继续”/,
  );
  await service.claimTimer({
    mode: "focus",
    status: "running",
    plannedMs: 1500000,
    remainingMs: 1200000,
    expectedLeaseVersion: 4,
    takeover: true,
  });
  await service.resolveConflict("conflict-1", {
    resolution: "keep_local",
    mutationId: "desktop:conflict:0001",
    expectedRemoteRevision: 3,
  });

  assert.deepEqual(JSON.parse(requests[0].init.body), {
    mode: "focus",
    status: "running",
    plannedMs: 1500000,
    remainingMs: 1200000,
    expectedLeaseVersion: 4,
    takeover: true,
  });
  assert.match(requests[1].url, /\/v1\/sync\/conflicts\/conflict-1\/resolve$/);
  assert.deepEqual(JSON.parse(requests[1].init.body), {
    resolution: "keep_local",
    mutationId: "desktop:conflict:0001",
    expectedRemoteRevision: 3,
  });
});

test("keeping a local conflict discards the deferred stale remote record", async () => {
  const { createCredentialStore, createDesktopSyncService, createStateStore } = require(MODULE_PATH);
  await withTempDir(async (directory) => {
    const stateStore = createStateStore({ fs, filePath: path.join(directory, "state.json"), createDeviceId: () => "desktop-conflict-device" });
    const credentialStore = createCredentialStore({ fs, filePath: path.join(directory, "token.json"), platform: "linux", safeStorage: { isEncryptionAvailable: () => false } });
    const account = stateStore.activateScope({ gatewayUrl: "https://gateway.example", username: "alice" });
    credentialStore.saveToken("token", account.scopeKey);
    const localRecord = { entityType: "long_task", entityId: "task-1", payload: { id: "task-1", title: "local" }, deleted: false, revision: 1 };
    stateStore.updateScope(account.scopeKey, {
      outbox: [{ mutationId: "local-mutation", baseRevision: 1, blocked: true, conflictId: "conflict-1", record: localRecord }],
      deferredPullRecords: [{ ...localRecord, payload: { id: "task-1", title: "stale remote" }, revision: 2 }],
    });
    const service = createDesktopSyncService({
      credentialStore, stateStore,
      fetch: async () => Response.json({ ok: true, resolution: "keep_local", result: { revision: 3, serverUpdatedAt: 20 } }),
    });
    await service.resolveConflict("conflict-1", {
      resolution: "keep_local", mutationId: "resolve-1", operationId: "resolve-1", expectedRemoteRevision: 2,
    });
    const scope = stateStore.readScope(account.scopeKey);
    assert.equal(scope.outbox.length, 0);
    assert.deepEqual(scope.deferredPullRecords, []);
    assert.equal(scope.records["long_task\u0000task-1"].payload.title, "local");
    assert.equal(scope.records["long_task\u0000task-1"].revision, 3);
  });
});

test("legacy backup stores original long-task bytes and can restore the test profile", async () => {
  const { createLegacyBackupStore } = require(MODULE_PATH);
  await withTempDir(async (directory) => {
    const longTasksFilePath = path.join(directory, "long-tasks.json");
    const original = '{\n  "version": 1,\n  "unknownTopLevel": "keep",\n  "tasks": [{"id":"old","notes":"a\\nb"}]\n}\n';
    fs.writeFileSync(longTasksFilePath, original, "utf8");
    const backups = createLegacyBackupStore({ fs, userDataPath: directory, longTasksFilePath });
    const captured = backups.captureLongTasks();

    const result = backups.createBackup({
      version: 1,
      localStores: { "mytimer.dailyPlan.v1": "{\"date\":\"2026-07-23\",\"tasks\":[]}" },
      longTasksFingerprint: captured.fingerprint,
    });
    assert.match(result.backupId, /^[A-Za-z0-9._-]+$/);
    const backupDirectory = path.join(directory, "sync-backups", result.backupId);
    assert.equal(fs.readFileSync(path.join(backupDirectory, "long-tasks.json"), "utf8"), original);

    assert.throws(() => backups.writeLongTasks([{ id: "unsafe" }]), /备份编号/);
    fs.writeFileSync(longTasksFilePath, JSON.stringify({ version: 1, tasks: [{ id: "edited-after-backup" }] }), "utf8");
    assert.throws(
      () => backups.writeLongTasks([{ id: "would-overwrite" }], result.backupId),
      /备份后发生变化/,
    );
    assert.equal(JSON.parse(fs.readFileSync(longTasksFilePath, "utf8")).tasks[0].id, "edited-after-backup");
    fs.writeFileSync(longTasksFilePath, original, "utf8");
    backups.writeLongTasks([{ id: "new", notes: "new\nline", plannedAt: 9 }], result.backupId);
    const changed = JSON.parse(fs.readFileSync(longTasksFilePath, "utf8"));
    assert.equal(changed.unknownTopLevel, "keep");
    assert.equal(changed.tasks[0].notes, "new\nline");

    const restored = backups.restoreBackup(result.backupId);
    assert.equal(restored.localStores["mytimer.dailyPlan.v1"], '{"date":"2026-07-23","tasks":[]}');
    assert.equal(fs.readFileSync(longTasksFilePath, "utf8"), original);
  });
});

test("legacy backup captures referenced long-task images and restores pulled chunks", async () => {
  const { createLegacyBackupStore } = require(MODULE_PATH);
  await withTempDir(async (directory) => {
    const longTasksFilePath = path.join(directory, "long-tasks.json");
    const imagesDir = path.join(directory, "long-task-images");
    fs.mkdirSync(imagesDir, { recursive: true });
    fs.writeFileSync(longTasksFilePath, JSON.stringify({
      version: 1,
      tasks: [{
        id: "with-image",
        title: "图片任务",
        notes: "![粘贴的图片](deepstudy-image://local.png)",
      }],
    }), "utf8");
    fs.writeFileSync(path.join(imagesDir, "local.png"), Buffer.from("local"));

    const backups = createLegacyBackupStore({ fs, userDataPath: directory, longTasksFilePath });
    const captured = backups.captureLongTasks();
    assert.deepEqual(captured.longTaskImageChunks, [{
      imageId: "local.png",
      index: 0,
      total: 1,
      type: "image/png",
      size: 5,
      data: Buffer.from("local").toString("base64"),
    }]);

    const backup = backups.createBackup({
      version: 1,
      localStores: { "mytimer.dailyPlan.v1": "{\"date\":\"2026-07-23\",\"tasks\":[]}" },
      longTasksFingerprint: captured.fingerprint,
    });
    backups.writeLongTasks([{
      ...captured.tasks[0],
      notes: "![粘贴的图片](deepstudy-image://remote.jpg)",
    }], backup.backupId, [{
      imageId: "remote.jpg",
      index: 0,
      total: 1,
      type: "image/jpeg",
      size: 6,
      data: Buffer.from("remote").toString("base64"),
    }]);

    assert.equal(fs.readFileSync(path.join(imagesDir, "remote.jpg"), "utf8"), "remote");
    backups.restoreBackup(backup.backupId);
    assert.equal(fs.readFileSync(path.join(imagesDir, "local.png"), "utf8"), "local");
    assert.equal(fs.existsSync(path.join(imagesDir, "remote.jpg")), false);
  });
});

test("legacy long-task image restore ignores incomplete chunks without crashing", async () => {
  const { createLegacyBackupStore } = require(MODULE_PATH);
  await withTempDir(async (directory) => {
    const longTasksFilePath = path.join(directory, "long-tasks.json");
    const imagesDir = path.join(directory, "long-task-images");
    fs.writeFileSync(longTasksFilePath, JSON.stringify({
      version: 1,
      tasks: [{ id: "plain", title: "无图片", notes: "" }],
    }), "utf8");

    const backups = createLegacyBackupStore({ fs, userDataPath: directory, longTasksFilePath });
    const captured = backups.captureLongTasks();
    const backup = backups.createBackup({
      version: 1,
      localStores: { "mytimer.dailyPlan.v1": "{\"date\":\"2026-07-23\",\"tasks\":[]}" },
      longTasksFingerprint: captured.fingerprint,
    });

    assert.doesNotThrow(() => backups.writeLongTasks([{
      id: "remote-with-missing-image",
      title: "缺少图片首片",
      notes: "![粘贴的图片](deepstudy-image://remote.png)",
    }], backup.backupId, [{
      imageId: "remote.png",
      index: 1,
      total: 2,
      type: "image/png",
      size: 12,
      data: Buffer.from("second").toString("base64"),
    }]));
    assert.equal(fs.existsSync(path.join(imagesDir, "remote.png")), false);
  });
});

test("Mac startup stays silent with no credentials or a different build, then resumes on explicit unlock", async () => {
  const { createCredentialStore } = require(MODULE_PATH);
  await withTempDir((directory) => {
    let probes = 0;
    const filePath = path.join(directory, "credentials.json");
    const store = (installationId) => createCredentialStore({
      fs, filePath, installationId, platform: "darwin",
      safeStorage: {
        isEncryptionAvailable() { probes++; return true; },
        encryptString: () => Buffer.from("encrypted"),
        decryptString: () => "saved",
      },
    });
    const first = store("first");
    assert.equal(first.loadToken(), "");
    first.securityStatus();
    assert.equal(probes, 0);
    first.saveToken("saved", "alice");
    const next = store("next");
    assert.equal(next.loadToken(), "");
    assert.equal(next.scopeKey(), "");
    assert.equal(next.securityStatus().persistence, "locked");
    assert.equal(probes, 1);
    next.unlock();
    assert.equal(next.scopeKey(), "alice");
    assert.equal(store("next").loadToken(), "saved");
    assert.equal(probes, 3);
  });
});

for (const failure of ["decrypt", "availability", "encrypt", "opt-out"]) {
  test(`Mac ${failure} keeps sign-in and authenticated sync working without persisting a token`, async () => {
    const { createCredentialStore, createDesktopSyncService, createStateStore } = require(MODULE_PATH);
    await withTempDir(async (directory) => {
      const filePath = path.join(directory, "credentials.json");
      let probes = 0;
      const credentialStore = createCredentialStore({
        fs, filePath, platform: "darwin", installationId: "new",
        safeStorage: {
          isEncryptionAvailable() {
            probes++;
            if (failure === "availability") throw new Error("locked");
            return true;
          },
          encryptString() { throw new Error("denied"); },
          decryptString() { throw new Error("denied"); },
        },
      });
      const stateStore = createStateStore({ fs, filePath: path.join(directory, "state.json") });
      const service = createDesktopSyncService({
        credentialStore, stateStore,
        fetch: async (url, init) => {
          if (url.endsWith("/sign-in")) return Response.json({ user: { username: "alice" } }, { headers: { "set-auth-token": "new-session" } });
          assert.equal(init.headers.Authorization, "Bearer new-session");
          return Response.json({ results: [] });
        },
      });
      if (failure === "decrypt") {
        fs.writeFileSync(filePath, JSON.stringify({ version: 2, encryptedToken: "YWJj", scopeKey: "alice" }));
        assert.equal(service.status().credentialStorage.persistence, "locked");
        assert.equal(probes, 0);
        credentialStore.unlock();
        assert.equal(service.status().signedIn, false);
        assert.equal(fs.existsSync(filePath), true);
      }
      await service.signIn({ username: "alice", gatewayUrl: "https://gateway.example", remember: failure !== "opt-out" });
      const status = service.status();
      assert.equal(status.signedIn, true);
      assert.equal(status.credentialStorage.persistence, "memory-only");
      await service.push([], { expectedScopeKey: status.scopeKey, expectedAuthGeneration: status.authGeneration });
      assert.equal(probes, failure === "opt-out" ? 0 : 1);
      assert.equal(fs.existsSync(filePath), false);
      assert.equal(fs.existsSync(filePath + ".bak"), false);
    });
  });
}
