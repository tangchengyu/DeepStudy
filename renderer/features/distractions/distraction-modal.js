// The "I got distracted" window (Ctrl+D), which pauses focus while it is open.

/**
 * Connects the window, its shortcut and the request from the main process.
 * @param {object} deps
 * @param {() => string} deps.getActiveMode The window opens only on the focus page.
 * @param {{ pauseForModal(): boolean, resumeAfterModal(): void }} deps.FocusMode
 * @param {{ add(text: string, control: string, interest: string, durationMs: number, resolved: boolean): object }} deps.DistractionList
 * @param {{ log(state: string, details?: object): void }} deps.FocusTracker
 * @returns {{ open(): void }}
 */
function createDistractionModal({ getActiveMode, FocusMode, DistractionList, FocusTracker }) {
  let openedAt = 0,
    interval = null,
    deadline = 0,
    solving = false;
  function render() {
    const elapsed = Date.now() - openedAt;
    if (solving) {
      $("#modal-timer").textContent = `+${formatClock(elapsed).slice(3)}`;
      $("#modal-help").textContent = tr("distractionTiming");
    } else {
      $("#modal-timer").textContent = formatClock(
        Math.max(0, deadline - Date.now()),
      ).slice(3);
      if (Date.now() >= deadline)
        $("#modal-help").textContent = tr("distractionTimeUp");
    }
  }
  function open() {
    if (
      getActiveMode() !== "focus" ||
      $("#mode-shell").hidden ||
      !$("#distraction-modal").hidden
    )
      return;
    openedAt = Date.now();
    deadline = openedAt + 120000;
    solving = false;
    FocusMode.pauseForModal();
    $("#distraction-modal").hidden = false;
    $("#modal-distraction-text").focus();
    interval = setInterval(render, 200);
    render();
    FocusTracker.log("distraction-opened");
  }
  function close() {
    const duration = Date.now() - openedAt;
    DistractionList.add(
      $("#modal-distraction-text").value,
      $("#modal-control").value,
      $("#modal-interest").value,
      duration,
      solving,
    );
    $("#modal-distraction-text").value = "";
    clearInterval(interval);
    $("#distraction-modal").hidden = true;
    FocusTracker.log("distraction-ended", {
      durationMs: duration,
      continued: solving,
    });
    FocusMode.resumeAfterModal();
  }
  $("#quick-distraction").addEventListener("click", open);
  $("#modal-end").addEventListener("click", close);
  $("#modal-continue").addEventListener("click", () => {
    solving = true;
    render();
  });
  document.addEventListener("keydown", (event) => {
    if (event.ctrlKey && event.code === "KeyD" && !isTyping(event)) {
      event.preventDefault();
      open();
    }
  });
  if (window.electronAPI?.onOpenDistraction)
    window.electronAPI.onOpenDistraction(() => open());
  return { open };
}
