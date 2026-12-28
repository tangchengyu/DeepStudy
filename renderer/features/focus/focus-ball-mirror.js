// Mirrors the timers into the floating ball. This page stays the only clock:
// it keeps running while its window is hidden and sends what the ball should show.

/**
 * Connects the round logo that opens the ball with a double click, and the clicks on the ball.
 * @param {object} deps
 * @param {() => string} deps.getActiveMode
 * @param {{ snapshot(): object, toggle(): Promise<boolean> }} deps.FocusMode
 * @param {{ snapshot(): object, toggle(): Promise<boolean> }} deps.RestMode
 * @param {{ snapshot(): object|null, stop(): void }} deps.Breathing
 * @param {{ isAudible(): boolean }} deps.AudioControls
 * @param {{ getTasks(): object[] }} deps.DailyPlan
 * @returns {{ alert(tone: string): void, refreshView(): void }} alert() makes an open ball flash until it is acknowledged.
 */
function createFocusBall({ getActiveMode, FocusMode, RestMode, Breathing, AudioControls, DailyPlan }) {
  const openButton = $("#ball-open");
  let active = false;
  let alertTone = "";
  let poll = null;
  const timers = () => ({
    activeMode: getActiveMode(),
    focus: FocusMode.snapshot(),
    rest: RestMode.snapshot(),
    breathing: Breathing.snapshot(),
  });
  function view() {
    const current = timers();
    // Starting the next timer elsewhere also answers the reminder.
    if (alertTone && (current.focus.running || current.rest.running)) alertTone = "";
    return FocusBallCore.describeBall({
      ...current,
      music: AudioControls.isAudible(),
      alert: alertTone,
      task: FocusBallCore.firstOpenTask(DailyPlan.getTasks()) || tr("planEmpty"),
    });
  }
  function push() {
    if (active) window.electronAPI.updateFocusBall(view());
  }
  function setActive(next) {
    active = next;
    clearInterval(poll);
    poll = active ? setInterval(push, 200) : null;
    if (!active) alertTone = "";
    push();
  }
  function alert(tone) {
    if (!active) return;
    alertTone = tone;
    push();
  }
  // A click acts on the timer that the ball shows.
  async function toggle() {
    const source = FocusBallCore.ballSource(timers());
    let done = true;
    // An exercise follows its audio from the start, so it can be ended but not paused.
    if (source === "breathing") Breathing.stop();
    else done = await (source === "rest" ? RestMode : FocusMode).toggle();
    push();
    // The reason, such as a timer on another device, is written in the main window.
    if (!done && active) window.electronAPI.closeFocusBall();
  }
  function open() {
    window.electronAPI.openFocusBall(view()).catch((error) => console.warn(error));
  }
  function refreshView() {
    openButton.disabled = !window.electronAPI;
    openButton.title = openButton.disabled ? "" : tr("openFocusBallTip");
    openButton.setAttribute("aria-label", tr("openFocusBall"));
  }
  if (window.electronAPI) {
    openButton.addEventListener("dblclick", open);
    // Enter and Space arrive as a click that no mouse button made.
    openButton.addEventListener("click", (event) => { if (event.detail === 0) open(); });
    window.electronAPI.onFocusBallClicked(() => { void toggle(); });
    window.electronAPI.onFocusBallActiveChanged(setActive);
    window.electronAPI.onFocusBallAcknowledged(() => {
      alertTone = "";
      push();
    });
  }
  refreshView();
  return { alert, refreshView };
}
