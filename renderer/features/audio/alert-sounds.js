// Short sounds of the main page. A sound that cannot play is logged and otherwise ignored.

/** Three beeps when a timer ends. */
function alarm() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.3, 0.6].forEach((offset, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = i % 2 ? 660 : 880;
      gain.gain.setValueAtTime(0.18, ctx.currentTime + offset);
      gain.gain.exponentialRampToValueAtTime(
        0.001,
        ctx.currentTime + offset + 0.18,
      );
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + offset);
      osc.stop(ctx.currentTime + offset + 0.2);
    });
  } catch (error) {
    console.warn(error);
  }
}

/** Spoken prompt that leads from focus to rest. */
function playFocusRestPrompt() {
  const prompt = $("#audio-focus-rest-prompt");
  if (!prompt) return;
  try {
    prompt.pause();
    prompt.currentTime = 0;
    prompt.play().catch((error) => console.warn(error));
  } catch (error) {
    console.warn(error);
  }
}

/** Three seconds of beeps for a due long-task reminder. */
function playReminderSound() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const gain = ctx.createGain();
    gain.gain.value = 0.12;
    gain.connect(ctx.destination);
    for (let offset = 0; offset < 3; offset += 0.5) {
      const oscillator = ctx.createOscillator();
      oscillator.frequency.value = offset % 1 ? 720 : 880;
      oscillator.connect(gain);
      oscillator.start(ctx.currentTime + offset);
      oscillator.stop(ctx.currentTime + offset + 0.22);
    }
    setTimeout(() => ctx.close(), 3200);
  } catch (error) { console.warn(error); }
}
