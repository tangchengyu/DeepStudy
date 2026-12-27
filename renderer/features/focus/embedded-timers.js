// Stopwatch and countdown panels inside the main page. The standalone window is timer.html with timer.js.

/** Connects the stopwatch panel. */
function setupStopwatch() {
  let running = false,
    startAt = 0,
    elapsed = 0,
    raf = 0,
    lastLap = 0,
    lapNo = 0;
  const display = $("#sw-time");
  const render = () => {
    const current = elapsed + (running ? performance.now() - startAt : 0);
    display.textContent = formatClock(current, true);
    if (running) raf = requestAnimationFrame(render);
  };
  $("#sw-start").addEventListener("click", () => {
    if (running) return;
    running = true;
    startAt = performance.now();
    $("#sw-start").disabled = true;
    $("#sw-stop").disabled = false;
    $("#sw-lap").disabled = false;
    render();
  });
  $("#sw-stop").addEventListener("click", () => {
    if (!running) return;
    elapsed += performance.now() - startAt;
    running = false;
    cancelAnimationFrame(raf);
    $("#sw-start").disabled = false;
    $("#sw-stop").disabled = true;
    $("#sw-lap").disabled = true;
    render();
  });
  $("#sw-reset").addEventListener("click", () => {
    if (running) return;
    elapsed = 0;
    lastLap = 0;
    lapNo = 0;
    $("#lap-list").replaceChildren();
    render();
  });
  $("#sw-lap").addEventListener("click", () => {
    if (!running) return;
    const total = elapsed + performance.now() - startAt;
    const li = document.createElement("li");
    li.innerHTML = `<span>#${++lapNo}</span><span>${formatClock(total - lastLap, true)}</span><span>${formatClock(total, true)}</span>`;
    lastLap = total;
    $("#lap-list").append(li);
  });
  render();
}

/** Connects the countdown panel. */
function setupCountdown() {
  let total = 60000,
    remaining = total,
    running = false,
    target = 0,
    timer = null;
  const display = $("#cd-time");
  const read = () =>
    ((Number($("#cd-h").value) || 0) * 3600 +
      (Number($("#cd-m").value) || 0) * 60 +
      (Number($("#cd-s").value) || 0)) *
    1000;
  const render = () => {
    display.textContent = formatClock(remaining);
    $("#cd-progress").style.width = `${total ? (remaining / total) * 100 : 0}%`;
    $("#cd-start").disabled = running || remaining <= 0;
    $("#cd-pause").disabled = !running;
  };
  const tick = () => {
    remaining = Math.max(0, target - Date.now());
    render();
    if (!remaining) {
      clearInterval(timer);
      running = false;
      alarm();
      render();
    }
  };
  const set = (ms) => {
    if (running) return;
    total = remaining = ms;
    const sec = Math.floor(ms / 1000);
    $("#cd-h").value = Math.floor(sec / 3600);
    $("#cd-m").value = Math.floor((sec % 3600) / 60);
    $("#cd-s").value = sec % 60;
    render();
  };
  $("#cd-start").addEventListener("click", () => {
    if (running || !remaining) return;
    running = true;
    target = Date.now() + remaining;
    timer = setInterval(tick, 100);
    render();
  });
  $("#cd-pause").addEventListener("click", () => {
    if (!running) return;
    remaining = Math.max(0, target - Date.now());
    running = false;
    clearInterval(timer);
    render();
  });
  $("#cd-reset").addEventListener("click", () => {
    if (running) return;
    set(read());
  });
  $$(".preset-row button").forEach((x) =>
    x.addEventListener("click", () => set(Number(x.dataset.seconds) * 1000)),
  );
  $$("#cd-h,#cd-m,#cd-s").forEach((x) =>
    x.addEventListener("input", () => set(read())),
  );
  render();
}

/** Shows only one of the two panels when the page is opened with ?mode=stopwatch or ?mode=countdown. */
function showTimerFromUrl() {
  const timerMode = new URLSearchParams(location.search).get("mode");
  if (timerMode === "stopwatch" || timerMode === "countdown") {
    document.body.classList.add("timer-window");
    $("#gate-view").hidden = true;
    $("#mode-shell").hidden = true;
    $("#timer-only").hidden = false;
    $("#stopwatch-panel").hidden = timerMode !== "stopwatch";
    $("#countdown-panel").hidden = timerMode !== "countdown";
    document.title = timerMode === "stopwatch" ? "秒表" : "倒计时";
  }
}
