// Tells the sync layer about the running timer, and the user about the result.

/** Announces a timer change ("heartbeat", "update" or "release") to the sync layer. */
function publishActiveTimer(action, timer) {
  window.dispatchEvent(new CustomEvent("deepstudy:timer-publish", { detail: { action, timer } }));
}

/**
 * Asks for permission to run a timer on this device.
 * @returns {Promise<boolean>} False when another device is counting. True when sync is not set up.
 */
async function claimActiveTimer(timer) {
  if (typeof window.DeepStudyTimerLease?.claim !== "function") return true;
  return window.DeepStudyTimerLease.claim(timer);
}

/**
 * The status line under the timers.
 * @returns {{ starting(mode: "focus"|"rest"): void, started(mode: "focus"|"rest"): void, blocked(): void }}
 */
function createTimerFeedback() {
  const status = $("#timer-sync-status");
  let offlineStart = false;
  function show(message, tone = "") {
    status.textContent = message;
    status.className = `timer-sync-status ${tone}`.trim();
    status.hidden = false;
  }
  function starting(mode) {
    offlineStart = false;
    show(`正在启动${mode === "rest" ? "休息" : "专注"}计时…`);
  }
  function started(mode) {
    if (offlineStart) {
      show(`${mode === "rest" ? "休息" : "专注"}计时已在本机开始；联网后会自动恢复同步。`, "warning");
    } else {
      show(`${mode === "rest" ? "休息" : "专注"}计时已开始。`);
    }
  }
  function blocked() {
    show("另一台设备正在计时，本机没有启动。请在账号同步中选择“接管并继续”。", "error");
  }
  window.addEventListener("deepstudy:timer-offline", () => {
    offlineStart = true;
    show("同步服务暂时不可用，将在本机继续计时；联网后自动重试。", "warning");
  });
  window.addEventListener("deepstudy:timer-blocked", blocked);
  return { starting, started, blocked };
}
