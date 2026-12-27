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
  const modeName = (mode) => tr(mode === "rest" ? "timerModeRest" : "timerModeFocus");
  function show(message, tone = "") {
    status.textContent = message;
    status.className = `timer-sync-status ${tone}`.trim();
    status.hidden = false;
  }
  function starting(mode) {
    offlineStart = false;
    show(tr("timerStarting", { mode: modeName(mode) }));
  }
  function started(mode) {
    if (offlineStart) {
      show(tr("timerStartedOffline", { mode: modeName(mode) }), "warning");
    } else {
      show(tr("timerStarted", { mode: modeName(mode) }));
    }
  }
  function blocked() {
    show(tr("timerBlocked"), "error");
  }
  window.addEventListener("deepstudy:timer-offline", () => {
    offlineStart = true;
    show(tr("timerOffline"), "warning");
  });
  window.addEventListener("deepstudy:timer-blocked", blocked);
  return { starting, started, blocked };
}
