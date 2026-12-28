(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.FocusBallCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const ORB_SIZE = 64;
  // Width of the task capsule that sticks out next to the orb.
  const PILL_WIDTH = 216;
  const PILL_HEIGHT = 46;
  const PADDING = 8;
  // The window always has room for the capsule on both sides, with the orb in the
  // middle. Expanding therefore never moves or resizes the window, so nothing flickers.
  const WINDOW_WIDTH = ORB_SIZE + (PILL_WIDTH + PADDING) * 2;
  const WINDOW_HEIGHT = ORB_SIZE + PADDING * 2;
  const DRAG_THRESHOLD = 4;
  const TONES = ["plain", "core", "maintenance", "box", "wim", "rest"];
  const EMPTY_STATE = {
    time: "00:00",
    tone: "core",
    level: null,
    paused: false,
    music: false,
    alert: false,
    task: "",
  };

  function isPoint(point) {
    return Number.isFinite(point?.x) && Number.isFinite(point?.y);
  }

  function clampCenter(center, area) {
    const radius = ORB_SIZE / 2;
    const clamp = (value, min, max) => Math.round(Math.max(min, Math.min(max, value)));
    return {
      x: clamp(center.x, area.x + radius, area.x + area.width - radius),
      y: clamp(center.y, area.y + radius, area.y + area.height - radius),
    };
  }

  function defaultCenter(workArea) {
    return clampCenter({
      x: workArea.x + workArea.width - ORB_SIZE,
      y: workArea.y + workArea.height / 3,
    }, workArea);
  }

  function windowBounds(center) {
    return {
      x: Math.round(center.x - WINDOW_WIDTH / 2),
      y: Math.round(center.y - WINDOW_HEIGHT / 2),
      width: WINDOW_WIDTH,
      height: WINDOW_HEIGHT,
    };
  }

  function expandSide(center, area) {
    const needed = ORB_SIZE / 2 + PILL_WIDTH;
    return center.x + needed <= area.x + area.width ? "right" : "left";
  }

  function hitTest(point, center, side, expanded) {
    const dx = point.x - center.x;
    const dy = point.y - center.y;
    if (Math.hypot(dx, dy) <= ORB_SIZE / 2) return true;
    if (!expanded || Math.abs(dy) > PILL_HEIGHT / 2) return false;
    const outward = side === "left" ? -dx : dx;
    return outward >= 0 && outward <= ORB_SIZE / 2 + PILL_WIDTH;
  }

  function isDrag(from, to) {
    return Math.hypot(to.x - from.x, to.y - from.y) >= DRAG_THRESHOLD;
  }

  function formatBallTime(ms) {
    const total = Math.floor(Math.max(0, Number(ms) || 0) / 1000);
    const hours = Math.floor(total / 3600);
    const pad = (value) => String(value).padStart(2, "0");
    const rest = `${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
    return hours ? `${hours}:${rest}` : rest;
  }

  function firstOpenTask(tasks) {
    return [...(Array.isArray(tasks) ? tasks : [])]
      .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0)
        || (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0))
      .find((task) => !task.done)?.text || "";
  }

  // Decides which timer the orb follows: "focus", "rest" or "breathing". Focus, or the plain
  // timer in its place, wins while it is counting; otherwise a running rest timer or
  // breathing exercise; otherwise the visible mode.
  function ballSource({ activeMode, focus, rest, breathing }) {
    const resting = focus.running
      ? rest.running && activeMode === "rest"
      : rest.running || Boolean(breathing) || activeMode === "rest";
    if (!resting) return "focus";
    return breathing && !rest.running ? "breathing" : "rest";
  }

  function describeBall({ activeMode, focus, rest, breathing, music, alert, task }) {
    const shown = ballSource({ activeMode, focus, rest, breathing });
    const common = { music: Boolean(music), task: String(task || ""), alert: Boolean(alert) };
    if (alert) return { ...common, time: formatBallTime(0), tone: alert, level: 0, paused: false };
    if (shown !== "focus") {
      const source = shown === "breathing" ? breathing : rest;
      return {
        ...common,
        time: formatBallTime(source.remainingMs),
        tone: breathing ? breathing.kind : "rest",
        level: ratio(source.remainingMs, source.totalMs),
        paused: !rest.running && !breathing && rest.started,
      };
    }
    const stopwatch = focus.kind === "stopwatch";
    const focusTone = focus.workType === "maintenance" ? "maintenance" : "core";
    return {
      ...common,
      time: formatBallTime(stopwatch ? focus.elapsedMs : focus.remainingMs),
      tone: focus.plain ? "plain" : focusTone,
      level: stopwatch ? null : ratio(focus.remainingMs, focus.totalMs),
      paused: !focus.running && focus.started,
    };
  }

  function ratio(value, total) {
    if (!(total > 0) || !Number.isFinite(value)) return 0;
    return Math.round(Math.max(0, Math.min(1, value / total)) * 1000) / 1000;
  }

  function normalizeState(input) {
    const source = input && typeof input === "object" ? input : {};
    return {
      time: /^(\d{1,3}:)?\d{2}:\d{2}$/.test(source.time) ? source.time : EMPTY_STATE.time,
      tone: TONES.includes(source.tone) ? source.tone : EMPTY_STATE.tone,
      level: Number.isFinite(source.level) ? Math.max(0, Math.min(1, source.level)) : null,
      paused: source.paused === true,
      music: source.music === true,
      alert: source.alert === true,
      task: String(source.task ?? "").slice(0, 120),
    };
  }

  return {
    ORB_SIZE,
    PILL_WIDTH,
    PILL_HEIGHT,
    WINDOW_WIDTH,
    WINDOW_HEIGHT,
    EMPTY_STATE,
    isPoint,
    clampCenter,
    defaultCenter,
    windowBounds,
    expandSide,
    hitTest,
    isDrag,
    formatBallTime,
    firstOpenTask,
    ballSource,
    describeBall,
    normalizeState,
  };
});
