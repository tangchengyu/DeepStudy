// The white-noise panel: built-in and custom tracks, volume, mute and speed.

/**
 * Connects the panel and loads the custom tracks.
 * @returns {{ isAudible(): boolean, refreshLanguage(): void }} isAudible() tells whether a track is
 *   playing at a volume above zero.
 */
function createAudioControls() {
  const defaultTracks = [
    { id: "muyu", name: "木鱼白噪音", kind: "default", player: $("#audio-muyu") },
    { id: "rain", name: "雨声白噪音", kind: "default", player: $("#audio-rain") },
  ];
  let customTracks = [];
  let selectedFile = null;
  let activeTrackId = "";
  const customPlayers = new Map();
  const menuButton = $("#noise-menu-button");
  const popover = $("#noise-popover");
  document.body.append(popover);
  const noiseList = $("#noise-list");
  const customToggle = $("#noise-custom-toggle");
  const customPanel = $("#noise-custom-panel");
  const dropzone = $("#noise-dropzone");
  const fileInput = $("#noise-file-input");
  const pickFile = $("#noise-pick-file");
  const addFile = $("#noise-add-file");
  const status = $("#noise-status");
  const volumeInput = $("#noise-volume");
  const volumeValue = $("#volume-value");
  const muteButton = $("#noise-mute-button");
  const VOLUME_KEY = "deepstudy.noiseVolume.v1";
  const LAST_VOLUME_KEY = "deepstudy.lastNoiseVolume.v1";
  let rate = 1;
  function normalizeVolume(value, fallback = 0.7) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.max(0, Math.min(1, parsed)) : fallback;
  }
  let volume = normalizeVolume(readJSON(VOLUME_KEY, 0.7));
  let lastNonZeroVolume = Math.max(0.01, normalizeVolume(
    readJSON(LAST_VOLUME_KEY, volume || 0.7),
    volume || 0.7,
  ));
  function allTracks() {
    return defaultTracks.concat(customTracks);
  }
  function allPlayers() {
    return defaultTracks.map((track) => track.player).concat([...customPlayers.values()]);
  }
  function trackName(track) {
    if (track.id === "muyu") return tr("muyuNoise");
    if (track.id === "rain") return tr("rainNoise");
    return track.name;
  }
  function applyVolume() {
    allPlayers().forEach((player) => {
      player.volume = volume;
    });
    volumeInput.value = String(Math.round(volume * 100));
    volumeValue.textContent = `${Math.round(volume * 100)}%`;
    const volumeLevel = volume === 0 ? "muted" : volume < 0.5 ? "low" : "high";
    const muteTitle = volume === 0 ? tr("unmuteNoise") : tr("muteNoise");
    muteButton.dataset.volumeLevel = volumeLevel;
    muteButton.title = muteTitle;
    muteButton.setAttribute("aria-label", muteTitle);
    muteButton.classList.toggle("active", volume === 0);
  }
  function setVolume(nextVolume) {
    volume = Math.max(0, Math.min(1, Number(nextVolume) || 0));
    if (volume > 0) {
      lastNonZeroVolume = volume;
      writeJSON(LAST_VOLUME_KEY, lastNonZeroVolume);
    }
    writeJSON(VOLUME_KEY, volume);
    applyVolume();
  }
  function setStatus(message, isError = false) {
    status.textContent = message;
    status.classList.toggle("error", isError);
  }
  function playbackErrorMessage(track, player, error) {
    const mediaCode = player?.error?.code;
    const detail = mediaCode ? tr("noiseErrorCode", { code: mediaCode }) : "";
    return `${tr("noiseFailed", { name: trackName(track), detail })}${error?.message ? ` ${error.message}` : ""}`;
  }
  function stopOtherTracks(trackId) {
    allTracks().forEach((track) => {
      const player = playerForExistingTrack(track);
      if (!player || track.id === trackId) return;
      player.pause();
      player.currentTime = 0;
    });
  }
  function playerForExistingTrack(track) {
    return track.kind === "default" ? track.player : customPlayers.get(track.id);
  }
  async function loadCustomPlayer(track) {
    if (customPlayers.has(track.id)) return customPlayers.get(track.id);
    const item = await window.electronAPI?.readCustomNoise(track.id);
    if (!item?.buffer) throw new Error(tr("audioNotRead"));
    const blob = new Blob([item.buffer], { type: item.type || "audio/mpeg" });
    const player = new Audio(URL.createObjectURL(blob));
    player.loop = true;
    player.preload = "auto";
    player.volume = volume;
    player.playbackRate = rate;
    customPlayers.set(track.id, player);
    return player;
  }
  async function playerForTrack(track) {
    return track.kind === "default" ? track.player : loadCustomPlayer(track);
  }
  function renderTracks() {
    noiseList.replaceChildren();
    allTracks().forEach((track) => {
      const row = document.createElement("div");
      row.className = "noise-track";
      const play = document.createElement("button");
      play.type = "button";
      play.className = "noise-track-play secondary-btn";
      const state = document.createElement("span");
      state.className = "noise-track-state";
      state.setAttribute("aria-hidden", "true");
      const label = document.createElement("span");
      label.className = "noise-track-label";
      label.textContent = trackName(track);
      play.append(state, label);
      play.title = trackName(track);
      play.classList.toggle("active", activeTrackId === track.id);
      play.setAttribute("aria-pressed", String(activeTrackId === track.id));
      play.setAttribute("aria-label", `${activeTrackId === track.id ? tr("pauseVerb") : tr("play")} ${trackName(track)}`);
      play.addEventListener("click", () => toggleTrack(track));
      row.append(play);
      if (track.kind === "custom") {
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "noise-remove";
        remove.textContent = "×";
        remove.title = tr("delete");
        remove.addEventListener("click", async () => {
          if (activeTrackId === track.id) {
            const player = customPlayers.get(track.id);
            player?.pause();
            activeTrackId = "";
          }
          await window.electronAPI?.deleteCustomNoise(track.id);
          const cached = customPlayers.get(track.id);
          if (cached?.src) URL.revokeObjectURL(cached.src);
          customPlayers.delete(track.id);
          customTracks = customTracks.filter((item) => item.id !== track.id);
          renderTracks();
        });
        row.append(remove);
      }
      noiseList.append(row);
    });
  }
  async function toggleTrack(track) {
    try {
      const player = await playerForTrack(track);
      if (activeTrackId === track.id && !player.paused) {
        player.pause();
        activeTrackId = "";
        setStatus(tr("pausedNoise", { name: trackName(track) }));
        renderTracks();
        return;
      }
      stopOtherTracks(track.id);
      if (volume === 0) setVolume(lastNonZeroVolume || 0.7);
      player.volume = volume;
      player.playbackRate = rate;
      setStatus(tr("loadingNoise", { name: trackName(track) }));
      await player.play();
      activeTrackId = track.id;
      setStatus(tr("playingNoise", { name: trackName(track) }));
      renderTracks();
    } catch (error) {
      console.warn(error);
      activeTrackId = "";
      setStatus(playbackErrorMessage(track, playerForExistingTrack(track), error), true);
      renderTracks();
    }
  }
  async function refreshCustomTracks() {
    try {
      const items = await window.electronAPI?.listCustomNoise();
      customTracks = (Array.isArray(items) ? items : []).map((item) => ({
        ...item,
        kind: "custom",
      }));
      renderTracks();
    } catch (error) {
      console.warn(error);
      renderTracks();
    }
  }
  function chooseFile(file) {
    selectedFile = file && file.type.startsWith("audio/") ? file : null;
    addFile.disabled = !selectedFile;
    setStatus(selectedFile ? tr("selectedFile", { name: selectedFile.name }) : tr("selectAudioFile"), !selectedFile);
  }
  function toggleMute() {
    if (volume > 0) {
      lastNonZeroVolume = volume;
      setVolume(0);
    } else {
      setVolume(lastNonZeroVolume || 0.7);
    }
  }
  function positionPopover() {
    if (popover.hidden) return;
    const trigger = menuButton.getBoundingClientRect();
    const edge = 8;
    const width = Math.min(300, Math.max(180, window.innerWidth - edge * 2));
    const left = Math.min(Math.max(edge, trigger.left), window.innerWidth - width - edge);
    const viewportMaxHeight = Math.max(120, window.innerHeight - edge * 2);
    const desiredHeight = Math.min(popover.scrollHeight || 260, viewportMaxHeight);
    const belowTop = trigger.bottom + edge;
    const belowSpace = window.innerHeight - belowTop - edge;
    const aboveSpace = trigger.top - edge * 2;
    const preferredTop = belowSpace >= Math.min(desiredHeight, 220) || belowSpace >= aboveSpace
      ? belowTop
      : trigger.top - edge - desiredHeight;
    const top = Math.min(Math.max(edge, preferredTop), window.innerHeight - edge - Math.min(desiredHeight, 120));
    popover.style.setProperty("--noise-popover-left", `${left}px`);
    popover.style.setProperty("--noise-popover-right", "auto");
    popover.style.setProperty("--noise-popover-top", `${top}px`);
    popover.style.setProperty("--noise-popover-max-height", `${Math.max(96, window.innerHeight - top - edge)}px`);
  }
  function setMenuOpen(open) {
    popover.hidden = !open;
    menuButton.classList.toggle("active", open || Boolean(activeTrackId));
    menuButton.setAttribute("aria-expanded", String(open));
    if (open) requestAnimationFrame(positionPopover);
  }
  menuButton.addEventListener("click", (event) => {
    event.stopPropagation();
    setMenuOpen(popover.hidden);
  });
  muteButton.addEventListener("click", (event) => {
    event.stopPropagation();
    toggleMute();
  });
  popover.addEventListener("click", (event) => event.stopPropagation());
  document.addEventListener("click", (event) => {
    if (!$("#noise-control").contains(event.target)) setMenuOpen(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !popover.hidden) setMenuOpen(false);
  });
  window.addEventListener("resize", positionPopover);
  window.addEventListener("scroll", positionPopover, true);
  customToggle.addEventListener("click", () => {
    customPanel.hidden = !customPanel.hidden;
  });
  pickFile.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", () => chooseFile(fileInput.files?.[0]));
  dropzone.addEventListener("click", () => fileInput.click());
  dropzone.addEventListener("dragover", (event) => {
    event.preventDefault();
    dropzone.classList.add("drag-over");
  });
  dropzone.addEventListener("dragleave", () => dropzone.classList.remove("drag-over"));
  dropzone.addEventListener("drop", (event) => {
    event.preventDefault();
    dropzone.classList.remove("drag-over");
    chooseFile(event.dataTransfer.files?.[0]);
  });
  addFile.addEventListener("click", async () => {
    if (!selectedFile) return;
    addFile.disabled = true;
    setStatus(tr("adding"));
    try {
      const buffer = await selectedFile.arrayBuffer();
      const item = await window.electronAPI?.addCustomNoise({
        name: selectedFile.name,
        type: selectedFile.type,
        buffer,
      });
      customTracks.push({ ...item, kind: "custom" });
      selectedFile = null;
      fileInput.value = "";
      setStatus(tr("noiseAdded"));
      renderTracks();
    } catch (error) {
      addFile.disabled = false;
      setStatus(error.message || tr("addFailed"), true);
    }
  });
  $$(".audio-rate").forEach((button) =>
    button.addEventListener("click", () => {
      rate = Number(button.dataset.rate);
      allPlayers().forEach((x) => {
        x.playbackRate = rate;
      });
      $$(".audio-rate").forEach((x) =>
        x.classList.toggle("active", x === button),
      );
    }),
  );
  volumeInput.addEventListener("input", () => {
    setVolume(Number(volumeInput.value) / 100);
  });
  renderTracks();
  applyVolume();
  refreshCustomTracks();
  function isAudible() {
    const track = allTracks().find((item) => item.id === activeTrackId);
    const player = track && playerForExistingTrack(track);
    return Boolean(player) && !player.paused && volume > 0;
  }
  /** Writes the track names and the mute button again after the language has changed. */
  function refreshLanguage() {
    renderTracks();
    applyVolume();
  }
  return { isAudible, refreshLanguage };
}
