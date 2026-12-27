const { waitForTurnstileCallback } = require("../../../renderer/turnstile-callback-server");
const { cleanString } = require("../clean-string");

const TURNSTILE_VERIFY_TIMEOUT_MS = 120000;
const TURNSTILE_ACTIONS = new Set(["account-sync", "sign-in", "register", "recover", "regenerate-recovery"]);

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

/**
 * Human verification in the user's own browser.
 * @param {{ shell: Electron.Shell, translate: (text: string) => string }} options
 */
function createTurnstile({ shell, translate }) {
  const pendingVerifications = new WeakMap();

  /**
   * Opens the verification page and waits for its result. Each page has at most one
   * verification: a new one replaces the old one.
   * @param {Electron.WebContents} sender the page that asked
   * @param {{ gatewayUrl: string, action?: string }} input
   * @returns {Promise<string>} the verification token
   * @throws {Error} for a bad address or action, a timeout or a cancellation
   */
  async function verify(sender, input = {}) {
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
        translate,
      });
    } finally {
      sender.off("destroyed", cancel);
      if (pendingVerifications.get(sender) === controller) pendingVerifications.delete(sender);
    }
  }

  /** Stops the page's running verification, if there is one. */
  function cancel(sender) {
    pendingVerifications.get(sender)?.abort();
  }

  return { verify, cancel };
}

module.exports = { createTurnstile };
