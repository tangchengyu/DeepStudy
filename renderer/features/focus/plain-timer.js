// A stopwatch or countdown that has nothing to do with focus: it keeps no session, adds nothing
// to the time audit and stays on this device. A click on the floating ball starts it.

/**
 * @param {object} deps
 * @param {() => void} deps.onChange Called whenever the shown time or the state changes.
 * @param {() => void} deps.onEnd Called when a countdown reaches zero, after the timer has been reset.
 * @returns {{
 *   toggle(setup: { kind: string, totalMs: number }): void, reset(): void, refreshFromClock(): void, isStarted(): boolean,
 *   snapshot(): { running: boolean, started: boolean, kind: string, elapsedMs: number, remainingMs: number, totalMs: number },
 * }} toggle() starts, pauses or continues; setup is only read when a new run starts. Any kind but "stopwatch" counts down.
 */
function createPlainTimer({ onChange, onEnd }) {
  let started = false,
    kind = "",
    totalMs = 0,
    countedMs = 0,
    // 0 while the timer does not run.
    segmentStart = 0,
    timer = null;
  const elapsedMs = () => countedMs + (segmentStart ? Date.now() - segmentStart : 0);
  function stop() {
    countedMs = elapsedMs();
    segmentStart = 0;
    clearInterval(timer);
    timer = null;
  }
  function tick() {
    if (kind !== "stopwatch" && elapsedMs() >= totalMs) {
      reset();
      onEnd();
      return;
    }
    onChange();
  }
  function toggle(setup) {
    if (segmentStart) {
      stop();
    } else {
      if (!started) ({ kind, totalMs } = setup);
      started = true;
      segmentStart = Date.now();
      timer = setInterval(tick, 200);
    }
    onChange();
  }
  function reset() {
    if (!started) return;
    stop();
    started = false;
    countedMs = 0;
    onChange();
  }
  function refreshFromClock() {
    if (segmentStart) tick();
  }
  function snapshot() {
    return {
      running: Boolean(segmentStart),
      started,
      kind,
      elapsedMs: elapsedMs(),
      remainingMs: Math.max(0, totalMs - elapsedMs()),
      totalMs,
    };
  }
  return { toggle, reset, refreshFromClock, isStarted: () => started, snapshot };
}
