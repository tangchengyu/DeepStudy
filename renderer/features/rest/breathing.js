// Guided breathing exercises that follow the cue timeline of their audio.

/**
 * Connects the breathing buttons and loads the cue timeline.
 * @returns {{
 *   stop(): void,
 *   snapshot(): { kind: "box"|"wim", remainingMs: number, totalMs: number } | null,
 * }} snapshot() is null while no exercise is playing.
 */
function createBreathing() {
  let frame = null,
    audio = null,
    activeKind = "",
    runId = 0;
  const stage = $("#breathing-stage");
  const plans = {
    box: {
      audio: $("#audio-breathing"),
    },
    wim: {
      audio: $("#audio-wim"),
    },
  };
  const cuesPromise = fetch("assets/audio/breathing_cues.json").then(
    (response) => {
      if (!response.ok) throw new Error(`Breathing captions: HTTP ${response.status}`);
      return response.json();
    },
  );
  const brainwave = (() => {
    let ctx = null;
    let nodes = [];
    let master = null;
    function addPair(carrier, beat, gainValue) {
      const left = ctx.createOscillator();
      const right = ctx.createOscillator();
      const leftGain = ctx.createGain();
      const rightGain = ctx.createGain();
      const merger = ctx.createChannelMerger(2);
      left.type = "sine";
      right.type = "sine";
      left.frequency.value = carrier - beat / 2;
      right.frequency.value = carrier + beat / 2;
      leftGain.gain.setValueAtTime(0, ctx.currentTime);
      rightGain.gain.setValueAtTime(0, ctx.currentTime);
      leftGain.gain.linearRampToValueAtTime(gainValue, ctx.currentTime + 1.4);
      rightGain.gain.linearRampToValueAtTime(gainValue, ctx.currentTime + 1.4);
      left.connect(leftGain);
      right.connect(rightGain);
      leftGain.connect(merger, 0, 0);
      rightGain.connect(merger, 0, 1);
      merger.connect(master);
      left.start();
      right.start();
      nodes.push(left, right, leftGain, rightGain, merger);
    }
    function start() {
      stop();
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      try {
        ctx = new AudioContext();
        master = ctx.createGain();
        master.gain.value = 0.82;
        master.connect(ctx.destination);
        addPair(220, 10, 0.014);
        addPair(174, 6, 0.01);
        ctx.resume?.();
      } catch (error) {
        console.warn(error);
        stop();
      }
    }
    function stop() {
      if (!ctx) return;
      const closing = ctx;
      try {
        const now = closing.currentTime;
        nodes.forEach((node) => {
          if (node.gain) {
            node.gain.cancelScheduledValues(now);
            node.gain.setTargetAtTime(0.0001, now, 0.08);
          }
          if (node.stop) node.stop(now + 0.35);
          if (node.disconnect) setTimeout(() => node.disconnect(), 420);
        });
        master?.disconnect();
        setTimeout(() => closing.close?.(), 450);
      } catch (error) {
        console.warn(error);
      }
      ctx = null;
      nodes = [];
      master = null;
    }
    return { start, stop };
  })();
  function stop() {
    runId += 1;
    cancelAnimationFrame(frame);
    frame = null;
    brainwave.stop();
    if (audio) {
      audio.onended = null;
      audio.pause();
      audio.currentTime = 0;
    }
    stage.hidden = true;
    $("#breathing-circle").style.transform = "scale(1)";
  }
  async function start(kind) {
    stop();
    const activeRun = runId;
    const plan = plans[kind];
    let timeline;
    try {
      timeline = (await cuesPromise)[kind];
    } catch (error) {
      console.warn("Loading the breathing captions failed:", error);
      $("#breathing-label").textContent = tr("breathingLoadFailed");
      stage.hidden = false;
      return;
    }
    if (activeRun !== runId) return;

    stage.hidden = false;
    audio = plan.audio;
    activeKind = kind;
    audio.playbackRate = timeline.playbackRate;
    audio.preservesPitch = false;
    audio.onended = stop;
    const circle = $("#breathing-circle");
    // The voice is Chinese; the captions follow the language of the app.
    const caption = (text) => timeline.translations?.[currentLocale()]?.[text] || text;
    const update = () => {
      if (activeRun !== runId || audio.paused) return;
      const currentTime = audio.currentTime;
      let cueIndex = timeline.cues.findIndex(
        (cue) => currentTime >= cue.start && currentTime < cue.end,
      );
      if (cueIndex < 0) cueIndex = timeline.cues.length - 1;
      const cue = timeline.cues[cueIndex];
      const cueDuration = Math.max(0.001, cue.end - cue.start);
      const progress = Math.max(
        0,
        Math.min(1, (currentTime - cue.start) / cueDuration),
      );
      const previousScale = timeline.cues[cueIndex - 1]?.scale ?? 1;
      const scale = previousScale + (cue.scale - previousScale) * progress;
      const secondsLeft = Math.ceil(
        Math.max(0, cue.end - currentTime) / timeline.playbackRate,
      );
      $("#breathing-label").textContent = cue.countdown
        ? tr("breathingCountdown", { label: caption(cue.label), seconds: secondsLeft })
        : caption(cue.label);
      const groupTotal = timeline.groupTotal || 3;
      $("#breathing-count").textContent = cue.group
        ? tr("breathingRound", { round: cue.group, total: groupTotal, unit: caption(timeline.groupLabel) })
        : tr("breathingStep", { step: cueIndex + 1, total: timeline.cues.length });
      circle.style.transform = `scale(${scale})`;
      frame = requestAnimationFrame(update);
    };
    audio
      .play()
      .then(() => {
        if (activeRun === runId) {
          update();
        }
      })
      .catch(() => {
        brainwave.stop();
        $("#breathing-label").textContent = tr("breathingFailed");
      });
  }
  $$(".breathing-btn").forEach((button) =>
    button.addEventListener("click", () => start(button.dataset.kind)),
  );
  $("#breathing-stop").addEventListener("click", stop);
  function snapshot() {
    if (!audio || audio.paused || !Number.isFinite(audio.duration)) return null;
    const rate = audio.playbackRate || 1;
    return {
      kind: activeKind,
      remainingMs: ((audio.duration - audio.currentTime) / rate) * 1000,
      totalMs: (audio.duration / rate) * 1000,
    };
  }
  return { stop, snapshot };
}
