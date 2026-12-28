// The rest timer. Its time is recorded only when rest completes or the user returns to focus.

/**
 * Connects the rest timer.
 * @param {object} deps
 * @param {{ add(category: string, durationMs: number, start: number): void }} deps.TimeAudit
 * @param {{ log(state: string): void }} deps.FocusTracker
 * @param {object} deps.TimerFeedback Result of createTimerFeedback().
 * @param {(mode: "focus"|"rest"|"habit") => void} deps.switchMode
 * @param {{ stop(): void }} deps.Breathing
 * @param {{ alert(tone: string): void }} deps.FocusBall
 * @returns {object} pauseForSync(), adoptRemoteTimer(remote), refreshFromClock(), render(), snapshot() and toggle(), as in createFocusMode().
 *   Toggling a rest that is over returns to focus.
 */
function createRestMode({ TimeAudit, FocusTracker, TimerFeedback, switchMode, Breathing, FocusBall }) {
  let total = 15 * 60000,
    remaining = total,
    running = false,
    target = 0,
    timer = null,
    segmentStart = 0,
    completedSegments = [],
    restStart = 0,
    startPending = false;
  const startGate = window.DeepStudyTimerSync.createSingleFlightGate();
  const canEditDuration = () =>
    !running && !startPending && !completedSegments.length && remaining === total;
  function render() {
    const display = $("#rest-timer");
    display.textContent = formatFlexibleClock(remaining);
    const editable = canEditDuration();
    display.classList.toggle("editable", editable);
    display.tabIndex = editable ? 0 : -1;
    display.title = editable ? tr("editRestDuration") : "";
    $("#rest-start").disabled = running || startPending || remaining <= 0;
    $("#rest-start").textContent = startPending ? tr("starting") : remaining < total ? tr("continueRest") : tr("startRest");
    $("#rest-pause").disabled = !running;
  }
  function captureSegment() {
    if (segmentStart) {
      completedSegments.push({
        start: segmentStart,
        durationMs: Date.now() - segmentStart,
      });
      segmentStart = 0;
    }
  }
  function recordCompletedSession() {
    completedSegments.forEach((segment) =>
      TimeAudit.add("rest", segment.durationMs, segment.start),
    );
    completedSegments = [];
  }
  function tick() {
    remaining = Math.max(0, target - Date.now());
    render();
    publishTimer("heartbeat");
    if (!remaining) {
      clearInterval(timer);
      running = false;
      captureSegment();
      recordCompletedSession();
      Breathing.stop();
      FocusTracker.log("rest-completed");
      publishTimer("release");
      alarm();
      FocusBall.alert("rest");
      render();
    }
  }
  function start() {
    return startGate.run(async () => {
      if (running || remaining <= 0) return;
      startPending = true;
      TimerFeedback.starting("rest");
      render();
      try {
        const claimAt = Date.now();
        const accumulated = completedSegments.reduce((sum, segment) => sum + segment.durationMs, 0);
        const granted = await claimActiveTimer({
          mode: "rest", status: "running", targetEndAt: claimAt + remaining,
          remainingMs: Math.max(0, Math.round(remaining)), plannedMs: Math.max(1, Math.round(total)),
          sessionStartAt: restStart || claimAt, segmentStartAt: claimAt,
          accumulatedMs: Math.max(0, Math.round(accumulated)), workType: "rest",
        });
        if (!granted) { TimerFeedback.blocked(); return; }
        running = true;
        target = Date.now() + remaining;
        segmentStart = Date.now();
        if (!restStart) restStart = segmentStart;
        timer = setInterval(tick, 200);
        FocusTracker.log("rest-started");
        TimerFeedback.started("rest");
      } finally {
        startPending = false;
        render();
      }
    });
  }
  function pause() {
    if (!running) return;
    remaining = Math.max(0, target - Date.now());
    running = false;
    clearInterval(timer);
    captureSegment();
    publishTimer("update");
    Breathing.stop();
    FocusTracker.log("rest-paused");
    render();
  }
  async function toggle() {
    if (startPending) return true;
    if (running) pause();
    else if (remaining <= 0) returnToFocus();
    else {
      await start();
      return running;
    }
    return true;
  }
  function reset() {
    if (running) pause();
    completedSegments = [];
    total = 15 * 60000;
    remaining = total;
    restStart = 0;
    publishTimer("release");
    Breathing.stop();
    render();
  }
  function returnToFocus() {
    if (running) {
      clearInterval(timer);
      running = false;
      timer = null;
      captureSegment();
    }
    if (completedSegments.length) recordCompletedSession();
    completedSegments = [];
    total = 15 * 60000;
    remaining = total;
    restStart = 0;
    publishTimer("release");
    Breathing.stop();
    FocusTracker.log("rest-return-focus");
    render();
    switchMode("focus");
  }

  $("#rest-start").addEventListener("click", () => { void start(); });
  $("#rest-pause").addEventListener("click", pause);
  $("#rest-reset").addEventListener("click", reset);
  $("#rest-return-focus").addEventListener("click", returnToFocus);
  setupClockEditor({
    display: $("#rest-timer"),
    canEdit: canEditDuration,
    getMs: () => total,
    setMs: (ms) => { total = remaining = ms; },
    render,
    label: "editRestDuration",
    maxHours: 23,
  });
  render();
  function pauseForSync() {
    const wasRunning = running;
    if (running) pause();
    return wasRunning;
  }
  function publishTimer(action) {
    const accumulated = completedSegments.reduce((sum, segment) => sum + segment.durationMs, 0)
      + (running && segmentStart ? Date.now() - segmentStart : 0);
    publishActiveTimer(action, {
      mode: "rest",
      status: running ? "running" : "paused",
      targetEndAt: running ? target : null,
      remainingMs: Math.max(0, Math.round(remaining)),
      plannedMs: Math.max(1, Math.round(total)),
      sessionStartAt: restStart || Date.now(),
      segmentStartAt: running ? segmentStart : null,
      accumulatedMs: Math.max(0, Math.round(accumulated)),
      workType: "rest",
    });
  }
  function adoptRemoteTimer(remote) {
    if (running) pause();
    clearInterval(timer);
    total = Math.max(1000, Number(remote.plannedMs) || 15 * 60000);
    const remoteRemaining = remote.status === "running" && remote.targetEndAt != null && Number.isFinite(Number(remote.targetEndAt))
      ? Math.max(0, Number(remote.targetEndAt) - Date.now())
      : Math.max(0, Number(remote.remainingMs) || 0);
    remaining = Math.min(total, remoteRemaining);
    completedSegments = [];
    restStart = Math.max(0, Number(remote.sessionStartAt) || Date.now());
    running = remote.status === "running" && remaining > 0;
    segmentStart = running ? Date.now() : 0;
    target = Date.now() + remaining;
    if (running) timer = setInterval(tick, 200);
    render();
  }
  function refreshFromClock() {
    if (running) tick();
  }
  function snapshot() {
    return {
      running,
      started: Boolean(restStart),
      remainingMs: running ? Math.max(0, target - Date.now()) : remaining,
      totalMs: total,
    };
  }
  return { toggle, pauseForSync, adoptRemoteTimer, refreshFromClock, render, snapshot };
}
