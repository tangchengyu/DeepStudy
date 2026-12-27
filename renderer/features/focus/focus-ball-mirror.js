// Mirrors the timers into the floating ball. This page stays the only clock:
// it keeps running while its window is hidden and sends what the ball should show.

/**
 * Connects the button that opens the ball.
 * @param {object} deps
 * @param {() => string} deps.getActiveMode
 * @param {{ snapshot(): object }} deps.FocusMode
 * @param {{ snapshot(): object }} deps.RestMode
 * @param {{ snapshot(): object|null }} deps.Breathing
 * @param {{ isAudible(): boolean }} deps.AudioControls
 * @param {{ getTasks(): object[] }} deps.DailyPlan
 * @returns {{ alert(tone: string): void, refreshView(): void }} alert() makes an open ball flash until it is acknowledged.
 */
function createFocusBall({ getActiveMode, FocusMode, RestMode, Breathing, AudioControls, DailyPlan }) {
  const openButton = $("#ball-open");
  let active = false;
  let alertTone = "";
  let poll = null;
  function view() {
    const focus = FocusMode.snapshot();
    const rest = RestMode.snapshot();
    // Starting the next timer elsewhere also answers the reminder.
    if (alertTone && (focus.running || rest.running)) alertTone = "";
    return FocusBallCore.describeBall({
      activeMode: getActiveMode(),
      focus,
      rest,
      breathing: Breathing.snapshot(),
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
  function refreshView() {
    openButton.disabled = !document.body.classList.contains("is-minimized");
    openButton.title = openButton.disabled ? "" : tr("openFocusBall");
    openButton.setAttribute("aria-label", tr("openFocusBall"));
  }
  if (window.electronAPI) {
    openButton.addEventListener("click", () => {
      window.electronAPI.openFocusBall(view()).catch((error) => console.warn(error));
    });
    window.electronAPI.onFocusBallActiveChanged(setActive);
    window.electronAPI.onFocusBallAcknowledged(() => {
      alertTone = "";
      push();
    });
  }
  refreshView();
  return { alert, refreshView };
}
