const test = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const http = require("node:http");

const { waitForTurnstileCallback } = require("../renderer/turnstile-callback-server");

const GATEWAY = new URL("https://gateway.example.test");

function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { body += chunk; });
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body }));
    }).on("error", reject);
  });
}

function preconnect(port) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, "127.0.0.1", () => resolve(socket));
    socket.on("error", reject);
  });
}

function withDeadline(promise, ms, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label} did not settle within ${ms}ms`)), ms); }),
  ]).finally(() => clearTimeout(timer));
}

function start(overrides = {}) {
  let listening;
  const ready = new Promise((resolve) => { listening = resolve; });
  const opened = [];
  const result = waitForTurnstileCallback({
    gatewayUrl: GATEWAY,
    action: "sign-in",
    openExternal: async (url) => { opened.push(url); },
    timeoutMs: 5000,
    closeGraceMs: 50,
    randomUUID: () => "state-123",
    onListening: listening,
    ...overrides,
  });
  return { result, ready, opened };
}

test("opens the gateway desktop verification page with a loopback callback", async () => {
  const { result, ready, opened } = start();
  const { callbackUrl } = await ready;
  const verifyUrl = new URL(opened[0]);
  assert.equal(verifyUrl.origin + verifyUrl.pathname, "https://gateway.example.test/v1/turnstile/desktop");
  assert.equal(verifyUrl.searchParams.get("action"), "sign-in");
  assert.equal(verifyUrl.searchParams.get("state"), "state-123");
  assert.equal(verifyUrl.searchParams.get("callback"), callbackUrl);
  await get(`${callbackUrl}&token=tok`);
  assert.equal(await result, "tok");
});

test("returns the token even while the browser keeps an unused pre-connected socket open", async () => {
  const { result, ready } = start();
  const { server, port, callbackUrl } = await ready;
  // Chrome opens speculative sockets to the callback host and never sends a request on them.
  const idleSocket = await preconnect(port);
  const closedByServer = new Promise((resolve) => idleSocket.once("close", resolve));
  try {
    const response = await get(`${callbackUrl}&token=browser-token`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.connection, "close");
    assert.match(response.body, /验证完成/);
    assert.equal(await withDeadline(result, 1000, "token"), "browser-token");
    await withDeadline(closedByServer, 1000, "lingering socket cleanup");
    assert.equal(server.listening, false);
  } finally {
    idleSocket.destroy();
  }
});

test("rejects a callback whose state does not match", async () => {
  const { result, ready } = start();
  const rejected = assert.rejects(result, /状态不匹配/);
  const { port } = await ready;
  const response = await get(`http://127.0.0.1:${port}/callback?state=other&token=tok`);
  assert.equal(response.status, 400);
  await rejected;
});

test("reports a browser-side verification error", async () => {
  const { result, ready } = start();
  const rejected = assert.rejects(result, /人机验证失败/);
  const { callbackUrl } = await ready;
  await get(`${callbackUrl}&error=${encodeURIComponent("人机验证失败，请重试。")}`);
  await rejected;
});

test("times out even when an unused socket is still connected", async () => {
  const { result, ready } = start({ timeoutMs: 100 });
  const { port } = await ready;
  const idleSocket = await preconnect(port);
  try {
    await assert.rejects(withDeadline(result, 1000, "timeout"), /已超时/);
  } finally {
    idleSocket.destroy();
  }
});

test("rejects when the browser cannot be opened", async () => {
  const { result } = start({ openExternal: async () => { throw new Error("no browser"); } });
  await assert.rejects(result, /no browser/);
});

test("cancelling after closing a tab stops the listener, discards late callbacks and allows retry", async () => {
  const controller = new AbortController();
  const { ready, result } = start({ signal: controller.signal });
  const { port, server } = await ready;
  const idle = await preconnect(port);
  const closed = new Promise((resolve) => idle.once("close", resolve));
  try {
    controller.abort();
    await assert.rejects(withDeadline(result, 1000, "cancel"), /取消/);
    assert.equal(server.listening, false);
    await withDeadline(closed, 1000, "cancelled socket cleanup");
    const retry = start({ randomUUID: () => "fresh-state" });
    const { callbackUrl } = await retry.ready;
    await get(callbackUrl + "&token=retry-token");
    assert.equal(await retry.result, "retry-token");
  } finally {
    idle.destroy();
  }
});

test("cancelling during startup never opens a stale verification page", async () => {
  const controller = new AbortController();
  const { result, opened } = start({ signal: controller.signal });
  controller.abort();
  await assert.rejects(result, /取消/);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(opened, []);
});

test("an empty callback fails promptly without indicating browser success", async () => {
  const { result, ready } = start();
  const rejected = assert.rejects(result, /没有收到/);
  const { callbackUrl } = await ready;
  const response = await get(callbackUrl);
  assert.equal(response.status, 400);
  assert.doesNotMatch(response.body, /验证完成/);
  await rejected;
});
