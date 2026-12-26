(() => {
  const ball = document.querySelector("#ball");
  const orb = document.querySelector("#ball-orb");
  const time = document.querySelector("#ball-time");
  const level = document.querySelector("#ball-level");
  const task = document.querySelector("#ball-task");
  const music = document.querySelector("#ball-music");

  window.focusBall.onView((view) => {
    ball.dataset.tone = view.tone;
    ball.dataset.side = view.side;
    ball.dataset.expanded = String(view.expanded);
    ball.dataset.paused = String(view.paused);
    ball.dataset.alert = String(view.alert);
    time.textContent = view.time;
    time.classList.toggle("long", view.time.length > 5);
    level.style.transform = `scaleY(${view.level ?? 0})`;
    task.textContent = view.task;
    music.hidden = !view.music;
    orb.setAttribute("aria-label", `${view.time} ${view.task}`.trim());
  });

  // The main process follows the cursor while the button is held, and decides
  // on release whether it was a click or a drag.
  orb.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    orb.setPointerCapture(event.pointerId);
    window.focusBall.press();
  });
  orb.addEventListener("pointerup", (event) => {
    if (event.button === 0) window.focusBall.release();
  });
  orb.addEventListener("pointercancel", () => window.focusBall.cancel());
})();
