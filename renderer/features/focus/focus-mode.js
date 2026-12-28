// The focus timer (countdown or stopwatch), its session record and the work type switch.

/**
 * Connects the focus timer.
 * @param {object} deps
 * @param {{ add(category: string, durationMs: number, start: number): void }} deps.TimeAudit
 * @param {{ log(state: string, details?: object): void }} deps.FocusTracker
 * @param {object} deps.TimerFeedback Result of createTimerFeedback().
 * @param {(mode: "focus"|"rest"|"habit") => void} deps.switchMode
 * @param {{ alert(tone: string): void }} deps.FocusBall
 * @returns {object} pauseForModal() / resumeAfterModal() around the distraction window; pauseForSync() before
 *   synced data is applied; adoptRemoteTimer(remote) to continue another device's timer; checkpoint() to store
 *   the time so far; refreshFromClock() after sleep; toggleKind(kind), refreshView() and snapshot() for the
 *   card view and the floating ball; toggle() for a click on the ball, false when the timer could not start.
 *   snapshot().plain is true while there is no focus session: then the ball runs the plain timer.
 */
function createFocusMode({ TimeAudit, FocusTracker, TimerFeedback, switchMode, FocusBall }) {
  let selectedMs = 25 * 60000,
    remaining = selectedMs,
    running = false,
    target = 0,
    timer = null,
    segmentStart = 0,
    segmentType = "core",
    sessionStart = 0,
    sessionFocusedMs = 0,
    sessionTypes = new Set(),
    pausedByModal = false,
    startPending = false,
    // True from the end of a countdown, which saves the session, until rest opens.
    finishing = false,
    // "stopwatch" counts up; "countdown" and "" both count down from selectedMs.
    // The choice belongs to the card view, see syncKindButtons().
    timerKind = "";
  const MAX_FOCUS_MS = 240 * 60000;
  const startGate = window.DeepStudyTimerSync.createSingleFlightGate();
  const display = $("#focus-timer");
  const kindButtons = { stopwatch: $("#open-stopwatch"), countdown: $("#open-countdown") };
  // Shown in place of the focus time while there is no session, and gone once one starts.
  const plainTimer = createPlainTimer({
    onChange: render,
    onEnd: () => {
      alarm();
      FocusBall.alert("plain");
      refreshView();
    },
  });
  const isStopwatch = () => timerKind === "stopwatch";
  const isTiming = () => Boolean(sessionStart) || startPending || plainTimer.isStarted();
  const elapsedMs = () => sessionFocusedMs + (segmentStart ? Date.now() - segmentStart : 0);
  const canEditDuration = () =>
    !isStopwatch() && !running && !isTiming() && remaining === selectedMs;
  function type() {
    return $("#work-type-toggle").checked ? "core" : "maintenance";
  }
  function render() {
    const plain = plainTimer.snapshot();
    display.textContent = formatFlexibleClock(isStopwatch() ? elapsedMs() : remaining);
    if (plain.started) display.textContent = formatFlexibleClock(isStopwatch() ? plain.elapsedMs : plain.remainingMs);
    display.classList.toggle("plain", plain.started);
    $("#plain-timer-note").hidden = !plain.started;
    const editable = canEditDuration();
    display.classList.toggle("editable", editable);
    display.tabIndex = editable ? 0 : -1;
    display.title = editable ? tr("editFocusDuration") : "";
    syncKindButtons();
    $("#focus-start").textContent = startPending
      ? tr("starting")
      : running
      ? tr("focusRunning")
      : sessionStart || remaining < selectedMs
        ? tr("continueFocus")
        : tr("startFocus");
    $("#focus-start").disabled = running || startPending;
    $("#focus-pause").disabled = !running && !plain.started;
    $("#focus-pause").textContent = plain.started && !plain.running ? tr("resumeTimer") : tr("pause");
  }
  function syncKindButtons() {
    const cardView = document.body.classList.contains("is-minimized");
    Object.entries(kindButtons).forEach(([kind, button]) => {
      button.classList.toggle("selected", cardView && timerKind === kind);
      if (cardView) button.setAttribute("aria-pressed", String(timerKind === kind));
      else button.removeAttribute("aria-pressed");
      // Outside the card view these buttons open the standalone timer windows.
      button.disabled = cardView && isTiming();
      button.title = !cardView ? "" : button.disabled ? tr("timerKindLocked") : tr(`${kind}KindTip`);
    });
  }
  function toggleKind(kind) {
    if (isTiming()) return;
    timerKind = timerKind === kind ? "" : kind;
    render();
  }
  // The full view has no way to show or change the choice, so it only outlives the
  // card view while a timer that depends on it is still in progress.
  function refreshView() {
    if (!document.body.classList.contains("is-minimized") && !isTiming()) timerKind = "";
    render();
  }
  function recordSegment() {
    if (!segmentStart) return;
    const duration = Date.now() - segmentStart;
    sessionFocusedMs += duration;
    TimeAudit.add(segmentType, duration, segmentStart);
    segmentStart = 0;
  }
  function tick() {
    if (isStopwatch()) {
      render();
      return;
    }
    remaining = Math.max(0, target - Date.now());
    render();
    publishTimer("heartbeat");
    if (remaining <= 0) finish();
  }
  function setDuration(ms) {
    selectedMs = Math.max(1000, Math.min(MAX_FOCUS_MS, Number(ms) || 25 * 60000));
    remaining = selectedMs;
  }
  function beginFocus() {
    return startGate.run(async () => {
      if (running || remaining <= 0) return;
      startPending = true;
      TimerFeedback.starting("focus");
      render();
      try {
        const claimAt = Date.now();
        // Other devices only understand countdowns, so a stopwatch stays on this device.
        const granted = isStopwatch() || await claimActiveTimer({
          mode: "focus", status: "running", targetEndAt: claimAt + remaining,
          remainingMs: Math.max(0, Math.round(remaining)), plannedMs: Math.max(1, Math.round(selectedMs)),
          sessionStartAt: sessionStart || claimAt, segmentStartAt: claimAt,
          accumulatedMs: Math.max(0, Math.round(sessionFocusedMs)), workType: type(),
        });
        if (!granted) { TimerFeedback.blocked(); return; }
        plainTimer.reset();
        running = true;
        target = Date.now() + remaining;
        segmentStart = Date.now();
        segmentType = type();
        sessionTypes.add(segmentType);
        if (!sessionStart) sessionStart = Date.now();
        timer = setInterval(tick, 200);
        FocusTracker.log("focus-started", {
          type:
            sessionTypes.size > 1
              ? "mixed"
              : (sessionTypes.values().next().value ?? type()),
          types: [...sessionTypes],
          ...(isStopwatch() ? { timerKind } : { plannedMinutes: selectedMs / 60000 }),
        });
        TimerFeedback.started("focus");
      } finally {
        startPending = false;
        render();
      }
    });
  }
  async function start() {
    if (running || remaining <= 0) return;
    await beginFocus();
  }
  function togglePlainTimer() {
    plainTimer.toggle({ kind: timerKind, totalMs: selectedMs });
  }
  async function toggle() {
    if (startPending || finishing) return true;
    if (running) pause();
    else if (!sessionStart) togglePlainTimer();
    else {
      await beginFocus();
      return running;
    }
    return true;
  }
  function pause(reason = "manual") {
    if (!running) return;
    if (!isStopwatch()) remaining = Math.max(0, target - Date.now());
    running = false;
    clearInterval(timer);
    timer = null;
    recordSegment();
    publishTimer("update");
    FocusTracker.log("focus-paused", { reason, remainingMs: remaining });
    render();
  }
  function saveSession(completed) {
    if (!sessionStart) return;
    const sessions = readJSON(KEYS.sessions, []);
    sessions.push({
      id: createId(),
      start: sessionStart,
      end: Date.now(),
      plannedMs: isStopwatch() ? Math.max(1, Math.round(sessionFocusedMs)) : selectedMs,
      focusedMs: Math.round(sessionFocusedMs),
      type:
        sessionTypes.size > 1
          ? "mixed"
          : (sessionTypes.values().next().value ?? type()),
      types: [...sessionTypes],
      completed,
      ...(isStopwatch() ? { timerKind } : {}),
    });
    writeJSON(KEYS.sessions, sessions.slice(-1000));
  }
  function reset() {
    if (plainTimer.isStarted()) {
      plainTimer.reset();
      refreshView();
      return;
    }
    if (running) pause("reset");
    // A stopwatch has no target to miss: stopping it is how the session ends.
    if (!finishing) saveSession(isStopwatch());
    remaining = selectedMs;
    sessionStart = 0;
    sessionFocusedMs = 0;
    sessionTypes = new Set();
    FocusTracker.log("focus-reset");
    publishTimer("release");
    refreshView();
  }
  function finish() {
    clearInterval(timer);
    running = false;
    recordSegment();
    remaining = 0;
    saveSession(true);
    finishing = true;
    FocusTracker.log("focus-completed", { type: type() });
    publishTimer("release");
    alarm();
    FocusBall.alert(type());
    render();
    setTimeout(() => {
      finishing = false;
      remaining = selectedMs;
      sessionStart = 0;
      sessionFocusedMs = 0;
      sessionTypes = new Set();
      refreshView();
      switchMode("rest");
      playFocusRestPrompt();
    }, 900);
  }
  function pauseForModal() {
    pausedByModal = running;
    if (running) pause("distraction");
    return pausedByModal;
  }
  function resumeAfterModal() {
    if (pausedByModal) {
      pausedByModal = false;
      void beginFocus();
    }
  }
  function checkpoint() {
    if (!running || !segmentStart) return;
    recordSegment();
    segmentStart = Date.now();
    segmentType = type();
    sessionTypes.add(segmentType);
  }
  setupClockEditor({
    display,
    canEdit: canEditDuration,
    getMs: () => selectedMs,
    setMs: setDuration,
    render,
    label: "editFocusDuration",
    maxHours: 4,
  });
  $("#focus-start").addEventListener("click", () => { void start(); });
  $("#focus-pause").addEventListener("click", () => {
    if (plainTimer.isStarted()) togglePlainTimer();
    else pause();
  });
  $("#focus-reset").addEventListener("click", reset);
  $("#work-type-toggle").checked =
    readJSON("mytimer.workType.v1", "core") === "core";
  $("#work-type-toggle").addEventListener("change", (event) => {
    if (running) {
      recordSegment();
      segmentStart = Date.now();
      segmentType = type();
      sessionTypes.add(segmentType);
    }
    writeJSON(
      "mytimer.workType.v1",
      event.target.checked ? "core" : "maintenance",
    );
    $("#work-type-description").textContent = event.target.checked
      ? tr("workTypeDesc")
      : tr("maintenanceWorkDesc");
  });
  $("#work-type-toggle").dispatchEvent(new Event("change"));
  render();
  function pauseForSync() {
    const wasRunning = running;
    if (running) pause("sync");
    return wasRunning;
  }
  function publishTimer(action) {
    if (isStopwatch()) return;
    publishActiveTimer(action, {
      mode: "focus",
      status: running ? "running" : "paused",
      targetEndAt: running ? target : null,
      remainingMs: Math.max(0, Math.round(remaining)),
      plannedMs: Math.max(1, Math.round(selectedMs)),
      sessionStartAt: sessionStart || Date.now(),
      segmentStartAt: running ? segmentStart : null,
      accumulatedMs: Math.max(0, Math.round(sessionFocusedMs + (running && segmentStart ? Date.now() - segmentStart : 0))),
      workType: type(),
    });
  }
  function adoptRemoteTimer(remote) {
    if (running) pause("takeover");
    clearInterval(timer);
    if (isStopwatch()) saveSession(true);
    plainTimer.reset();
    timerKind = "";
    selectedMs = Math.max(1000, Number(remote.plannedMs) || 25 * 60000);
    const remoteRemaining = remote.status === "running" && remote.targetEndAt != null && Number.isFinite(Number(remote.targetEndAt))
      ? Math.max(0, Number(remote.targetEndAt) - Date.now())
      : Math.max(0, Number(remote.remainingMs) || 0);
    remaining = Math.min(selectedMs, remoteRemaining);
    sessionStart = Math.max(0, Number(remote.sessionStartAt) || Date.now());
    sessionFocusedMs = Math.max(0, Number(remote.accumulatedMs) || 0);
    segmentType = remote.workType === "maintenance" ? "maintenance" : "core";
    sessionTypes = new Set([segmentType]);
    running = remote.status === "running" && remaining > 0;
    segmentStart = running ? Date.now() : 0;
    target = Date.now() + remaining;
    if (running) timer = setInterval(tick, 200);
    render();
  }
  function refreshFromClock() {
    if (running) tick();
    plainTimer.refreshFromClock();
  }
  function snapshot() {
    if (plainTimer.isStarted()) return { ...plainTimer.snapshot(), workType: type(), plain: true };
    return {
      running,
      started: Boolean(sessionStart),
      kind: timerKind,
      elapsedMs: elapsedMs(),
      remainingMs: running ? Math.max(0, target - Date.now()) : remaining,
      totalMs: selectedMs,
      workType: type(),
      plain: !sessionStart,
    };
  }
  return { toggle, pauseForModal, resumeAfterModal, checkpoint, pauseForSync, adoptRemoteTimer, refreshFromClock, toggleKind, refreshView, snapshot };
}
