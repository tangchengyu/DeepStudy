// Keeps both timers right after sleep, before synced data is applied and when taking over from another device.

/**
 * @param {object} deps
 * @param {object} deps.FocusMode Result of createFocusMode().
 * @param {object} deps.RestMode Result of createRestMode().
 * @param {(mode: "focus"|"rest") => void} deps.switchMode
 */
function connectTimerRecovery({ FocusMode, RestMode, switchMode }) {
  function refreshTimersFromClock() {
    FocusMode.refreshFromClock();
    RestMode.refreshFromClock();
  }
  window.addEventListener("focus", refreshTimersFromClock);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refreshTimersFromClock();
  });

  window.addEventListener("deepstudy:before-sync-apply", () => {
    FocusMode.pauseForSync();
    RestMode.pauseForSync();
  });

  window.addEventListener("deepstudy:timer-takeover", (event) => {
    const timer = event.detail?.timer;
    if (!timer) return;
    if (timer.mode === "focus") {
      switchMode("focus");
      FocusMode.adoptRemoteTimer(timer);
    } else if (timer.mode === "rest") {
      switchMode("rest");
      RestMode.adoptRemoteTimer(timer);
    }
  });
}
