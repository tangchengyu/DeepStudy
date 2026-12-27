const http = require("http");
const crypto = require("crypto");

const CLOSE_GRACE_MS = 1000;

function callbackPage(message, translate = (text) => text) {
  return `<!doctype html><meta charset="utf-8"><title>${translate("DeepStudy 安全验证")}</title><body style="font-family:system-ui,sans-serif;padding:32px;line-height:1.7"><h1>${translate("DeepStudy 安全验证")}</h1><p>${translate(message)}</p><p>${translate("现在可以关闭这个浏览器窗口，回到 DeepStudy。")}</p></body>`;
}

/**
 * Opens the gateway's browser Turnstile page and waits for it to redirect back to a
 * one-shot loopback server with the token.
 *
 * The result is delivered as soon as the callback arrives. Shutting the server down is
 * done separately: browsers keep speculative pre-connected sockets open, and waiting for
 * `server.close()`'s callback would hang until the browser drops them.
 */
function waitForTurnstileCallback({
  gatewayUrl,
  action,
  openExternal,
  timeoutMs,
  signal,
  closeGraceMs = CLOSE_GRACE_MS,
  randomUUID = () => crypto.randomUUID(),
  onListening,
  translate,
}) {
  const state = randomUUID();

  return new Promise((resolve, reject) => {
    let settled = false;
    let timeout = null;

    const server = http.createServer((request, response) => {
      const reply = (status, contentType, body) => {
        response.writeHead(status, { "content-type": contentType, connection: "close", "cache-control": "no-store", "referrer-policy": "no-referrer" });
        response.end(body);
      };
      if (settled || request.method !== "GET") return reply(410, "text/plain", "Gone");
      let requestUrl;
      try {
        requestUrl = new URL(request.url || "/", "http://127.0.0.1");
      } catch {
        return reply(400, "text/plain", "Bad request");
      }
      if (requestUrl.pathname !== "/callback") {
        reply(404, "text/plain; charset=utf-8", "Not found");
        return;
      }
      if (requestUrl.searchParams.get("state") !== state) {
        reply(400, "text/html; charset=utf-8", callbackPage("验证状态不匹配，请回到 DeepStudy 重新打开浏览器验证。", translate));
        settle(reject, new Error("人机验证状态不匹配。"));
        return;
      }
      const error = requestUrl.searchParams.get("error");
      if (error) {
        reply(400, "text/html; charset=utf-8", callbackPage("人机验证失败，请回到 DeepStudy 重新尝试。", translate));
        settle(reject, new Error(error));
        return;
      }
      const token = String(requestUrl.searchParams.get("token") || "").trim();
      if (!token) {
        reply(400, "text/html; charset=utf-8", callbackPage("没有收到验证结果，请回到 DeepStudy 重新尝试。", translate));
        settle(reject, new Error("没有收到人机验证结果。"));
        return;
      }
      reply(200, "text/html; charset=utf-8", callbackPage("验证完成。", translate));
      settle(resolve, token);
    });

    function settle(done, value) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      signal?.removeEventListener("abort", cancel);
      done(value);
      server.close();
      server.closeIdleConnections?.();
      // Give the in-flight callback response time to flush, then drop anything left,
      // including sockets the browser pre-connected but never used.
      const forceClose = setTimeout(() => server.closeAllConnections?.(), closeGraceMs);
      forceClose.unref?.();
    }

    function cancel() {
      settle(reject, new Error("验证已取消，可重新验证。"));
    }
    if (signal?.aborted) return cancel();
    signal?.addEventListener("abort", cancel, { once: true });
    timeout = setTimeout(() => settle(reject, new Error("人机验证已超时，请重新打开浏览器验证。")), timeoutMs);
    server.once("error", (error) => settle(reject, error));
    server.listen(0, "127.0.0.1", async () => {
      if (settled) return server.close();
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      const callback = new URL(`http://127.0.0.1:${port}/callback`);
      callback.searchParams.set("state", state);
      const verifyUrl = new URL("/v1/turnstile/desktop", gatewayUrl);
      verifyUrl.searchParams.set("action", action);
      verifyUrl.searchParams.set("state", state);
      verifyUrl.searchParams.set("callback", callback.toString());
      onListening?.({ server, port, state, callbackUrl: callback.toString(), verifyUrl: verifyUrl.toString() });
      try {
        await openExternal(verifyUrl.toString());
      } catch (error) {
        settle(reject, error);
      }
    });
  });
}

module.exports = { waitForTurnstileCallback, callbackPage };
