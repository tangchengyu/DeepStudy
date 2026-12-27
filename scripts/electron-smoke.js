const port = process.argv[2] || "9333";
// Waits for a page to be drawn. A covered window may draw nothing, so the wait also ends by itself.
const drawn = "new Promise(resolve => { requestAnimationFrame(() => requestAnimationFrame(resolve)); setTimeout(resolve, 300); })";

async function targets() {
  const response = await fetch(`http://127.0.0.1:${port}/json`);
  if (!response.ok) throw new Error(`CDP returned ${response.status}`);
  return response.json();
}

async function evaluate(target, expression) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    const timeout = setTimeout(() => { socket.close(); reject(new Error("CDP evaluation timed out")); }, 120000);
    socket.addEventListener("open", () => socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } })));
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.id !== 1) return;
      clearTimeout(timeout); socket.close();
      if (message.result?.exceptionDetails) {
        reject(new Error(message.result.exceptionDetails.exception?.description || message.result.exceptionDetails.text));
      }
      else resolve(message.result?.result?.value);
    });
    socket.addEventListener("error", () => reject(new Error("CDP socket failed")));
  });
}

async function waitFor(predicate, timeout = 15000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    let value;
    try {
      value = await predicate();
    } catch (_) {
      value = null;
    }
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Timed out waiting for Electron window");
}

(async () => {
  const main = await waitFor(async () => (await targets()).find((target) => target.url.endsWith("renderer/index.html")));
  await waitFor(async () => evaluate(main, `document.readyState === 'complete' && Boolean(document.querySelector('#long-tasks-open')) && Boolean(document.querySelector('#app-settings-open'))`));
  // A new profile asks for the language first; the layer covers the page until it is answered.
  await waitFor(async () => evaluate(main, `(() => {
    const layer = document.querySelector('.language-choice-layer');
    layer?.querySelector('[data-language="zh-CN"]')?.click();
    return !layer && Boolean(localStorage.getItem('deepstudy.language.v1'));
  })()`));
  const tutorialFlow = await evaluate(main, `(async () => {
    const key = 'deepstudy.tutorial.seen.v1';
    const originalSeen = localStorage.getItem(key);
    document.querySelector('.tutorial-close')?.click();
    window.DeepStudyTutorial.start();
    await ${drawn};
    const layer = document.querySelector('.tutorial-layer');
    const initial = {
      visible: !layer.hidden,
      title: document.querySelector('.tutorial-title')?.textContent.trim(),
      highlighted: document.querySelector('.tutorial-focus-ring')?.getBoundingClientRect().width > 0
    };
    for (let i = 0; i < 20 && document.querySelector('.tutorial-title')?.textContent.trim() !== '捕捉干扰，不跟着它走'; i += 1) {
      document.querySelector('.tutorial-next').click();
      await ${drawn};
    }
    const shortcutStep = {
      title: document.querySelector('.tutorial-title')?.textContent.trim(),
      mentionsShortcut: document.querySelector('.tutorial-description')?.textContent.includes('Ctrl') && document.querySelector('.tutorial-description')?.textContent.includes('D'),
      focusPreview: document.querySelector('#gate-view').hidden && !document.querySelector('#mode-shell').hidden
    };
    document.querySelector('.tutorial-close').click();
    const restored = {
      gate: !document.querySelector('#gate-view').hidden,
      settingsButton: !document.querySelector('#app-settings-open').hidden,
      seen: localStorage.getItem(key) === 'true'
    };
    if (originalSeen === null) localStorage.removeItem(key);
    else localStorage.setItem(key, originalSeen);
    return { initial, shortcutStep, restored };
  })()`);
  if (!tutorialFlow.initial.visible || tutorialFlow.initial.title !== "欢迎来到DeepStudy" || !tutorialFlow.initial.highlighted) throw new Error("Product tutorial did not open with a highlighted target");
  if (tutorialFlow.shortcutStep.title !== "捕捉干扰，不跟着它走" || !tutorialFlow.shortcutStep.mentionsShortcut || !tutorialFlow.shortcutStep.focusPreview) throw new Error("Product tutorial did not explain the Ctrl+D distraction shortcut");
  if (!tutorialFlow.restored.gate || !tutorialFlow.restored.settingsButton || !tutorialFlow.restored.seen) throw new Error("Product tutorial did not exit cleanly");
  const mainState = await evaluate(main, `(() => {
    let reflections = [];
    try {
      reflections = JSON.parse(localStorage.getItem('mytimer.dailyReflection.v1') || '[]');
    } catch (_) {
      reflections = [];
    }
    const completedByDate = reflections.filter(item => String(item.kind || '').startsWith('completed-task')).reduce((counts, item) => ({ ...counts, [item.date]: (counts[item.date] || 0) + 1 }), {});
    return {
      button: Boolean(document.querySelector('#long-tasks-open')),
      settings: Boolean(document.querySelector('#app-settings-open')),
      noiseMenu: Boolean(document.querySelector('#noise-menu-button')),
      addPlaceholder: document.querySelector('#plan-input')?.getAttribute('placeholder'),
      plusRemoved: !document.querySelector('#plan-add-button'),
      title: document.title,
      gateImage: (() => {
        const image = document.querySelector('.attention-arena img');
        return {
          exists: Boolean(image),
          src: image?.getAttribute('src'),
          loaded: Boolean(image?.complete && image.naturalWidth > 0)
        };
      })(),
      maxCompletedEntriesPerDate: Math.max(0, ...Object.values(completedByDate))
    };
  })()`);
  if (!mainState.button || !mainState.settings || !mainState.noiseMenu) throw new Error("Main window controls are missing");
  if (mainState.addPlaceholder !== "添加今日任务，回车添加" || !mainState.plusRemoved) throw new Error("Daily quick-add UI was not updated");
  if (!mainState.gateImage?.exists || mainState.gateImage.src !== "assets/focus-gate.png" || !mainState.gateImage.loaded) throw new Error("Focus gate image is missing or failed to load");
  if (mainState.maxCompletedEntriesPerDate > 1) throw new Error("Completed tasks were not grouped by date");
  const quickAdd = await evaluate(main, `(() => {
    const text = 'Smoke quick add ' + Date.now();
    document.querySelector('#plan-input').value = text;
    document.querySelector('#plan-add-form').requestSubmit();
    const item = [...document.querySelectorAll('#plan-list .plan-item')].find(node => node.textContent.includes(text));
    const created = Boolean(item);
    item?.querySelector('.task-remove')?.click();
    return created;
  })()`);
  if (!quickAdd) throw new Error("Daily quick-add form did not create a task");
  const resetDialog = await evaluate(main, `(async () => {
    document.querySelector('#plan-input').value = 'Smoke reset ' + Date.now();
    document.querySelector('#plan-add-form').requestSubmit();
    const smokeItem = [...document.querySelectorAll('#plan-list .plan-item')].find(node => node.textContent.includes('Smoke reset'));
    document.querySelector('#reset-plan').click();
    const opened = !document.querySelector('#reset-confirm-modal').hidden;
    document.querySelector('#reset-confirm-cancel').click();
    await ${drawn};
    smokeItem?.querySelector('.task-remove')?.click();
    return {
      opened,
      focusTarget: document.activeElement?.id,
      stillUsable: !document.querySelector('#plan-input').disabled && !document.querySelector('#planner-input').disabled
    };
  })()`);
  if (!resetDialog.opened || !resetDialog.stillUsable) throw new Error("Reset confirmation dialog did not keep text inputs usable");
  const noiseState = await evaluate(main, `(() => {
    document.querySelector('#noise-menu-button').click();
    const labels = [...document.querySelectorAll('.noise-track-play')].map(node => node.textContent.trim());
    document.querySelector('#noise-custom-toggle').click();
    return {
      open: !document.querySelector('#noise-popover').hidden,
      labels,
      customPanel: !document.querySelector('#noise-custom-panel').hidden
    };
  })()`);
  if (!noiseState.open || !noiseState.customPanel || !["木鱼白噪音", "雨声白噪音"].every(label => noiseState.labels.includes(label))) throw new Error("White-noise menu is incomplete");
  const volumeToggle = await evaluate(main, `(() => {
    const input = document.querySelector('#noise-volume');
    const popover = document.querySelector('#noise-popover');
    const button = document.querySelector('#noise-mute-button');
    input.value = '72';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    popover.hidden = true;
    button.click();
    const muted = {
      input: input.value,
      value: document.querySelector('#volume-value').textContent,
      level: button.dataset.volumeLevel,
      open: !popover.hidden,
      label: button.getAttribute('aria-label')
    };
    button.click();
    return {
      muted,
      restored: {
        input: input.value,
        value: document.querySelector('#volume-value').textContent,
        level: button.dataset.volumeLevel,
        open: !popover.hidden,
        label: button.getAttribute('aria-label')
      }
    };
  })()`);
  if (volumeToggle.muted.input !== "0" || volumeToggle.muted.value !== "0%" || volumeToggle.muted.level !== "muted" || volumeToggle.muted.open || volumeToggle.muted.label !== "恢复白噪音音量") throw new Error("White-noise mute button did not mute cleanly");
  if (volumeToggle.restored.input !== "72" || volumeToggle.restored.value !== "72%" || volumeToggle.restored.level !== "high" || volumeToggle.restored.open || volumeToggle.restored.label !== "静音白噪音") throw new Error("White-noise mute button did not restore the previous volume");
  const compactNoiseLayout = await evaluate(main, `(async () => {
    await window.electronAPI.autoMinimize();
    await new Promise(resolve => setTimeout(resolve, 250));
    const popover = document.querySelector('#noise-popover');
    if (!popover.hidden) document.querySelector('#noise-menu-button').click();
    document.querySelector('#noise-menu-button').click();
    await ${drawn};
    const rect = popover.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + Math.min(20, rect.width / 2), rect.top + Math.min(20, rect.height / 2));
    const state = {
      directBodyChild: popover.parentElement === document.body,
      insideViewport: rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1,
      topLayer: Boolean(hit?.closest('#noise-popover')),
      scrollable: popover.scrollHeight <= popover.clientHeight + 1 || getComputedStyle(popover).overflowY === 'auto'
    };
    document.querySelector('#noise-menu-button').click();
    await window.electronAPI.autoRestore();
    await new Promise(resolve => setTimeout(resolve, 250));
    return state;
  })()`);
  if (!compactNoiseLayout.directBodyChild || !compactNoiseLayout.insideViewport || !compactNoiseLayout.topLayer || !compactNoiseLayout.scrollable) throw new Error(`White-noise popover is not a viewport-safe top-layer overlay: ${JSON.stringify(compactNoiseLayout)}`);
  const noisePlayback = await evaluate(main, `(async () => {
    const track = [...document.querySelectorAll('.noise-track-play')].find(node => node.textContent.includes('木鱼'));
    const audio = document.querySelector('#audio-muyu');
    track.click();
    // The first start of a new installation can take longer to load the sound.
    const deadline = Date.now() + 10000;
    while ((audio.paused || audio.currentTime <= 0) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
    const state = {
      paused: audio.paused,
      currentTime: audio.currentTime,
      readyState: audio.readyState,
      active: document.querySelector('.noise-track-play.active')?.textContent.includes('木鱼'),
      status: document.querySelector('#noise-status').textContent
    };
    document.querySelector('.noise-track-play.active')?.click();
    return state;
  })()`);
  if (noisePlayback.paused || noisePlayback.currentTime <= 0 || noisePlayback.readyState < 2 || !noisePlayback.active || !noisePlayback.status.includes('正在播放木鱼白噪音')) throw new Error(`Bundled white noise did not actually play: ${JSON.stringify(noisePlayback)}`);
  const focusDurationFlow = await evaluate(main, `(async () => {
    if (!document.querySelector('#gate-view').hidden) document.querySelector('#enter-gate').click();
    document.querySelector('[data-mode="focus"]').click();
    const timer = document.querySelector('#focus-timer');
    timer.click();
    const inputs = [...timer.querySelectorAll('.rest-edit-inline input')];
    const initial = inputs.map(input => input.value).join(':');
    ['0', '1', '0'].forEach((value, index) => { inputs[index].value = value; });
    inputs[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    const edited = timer.textContent.trim();
    document.querySelector('#focus-start').click();
    await new Promise(resolve => setTimeout(resolve, 300));
    const started = document.querySelector('#focus-start').textContent.trim();
    const running = timer.textContent.trim();
    document.querySelector('#focus-reset').click();
    return { initial, edited, started, running, restored: timer.textContent.trim(), editorClosed: !timer.querySelector('.rest-edit-inline') };
  })()`);
  if (focusDurationFlow.initial !== "0:25:0" || focusDurationFlow.edited !== "01:00" || focusDurationFlow.started !== "专注中" || !/^(?:01:00|00:5\d)$/.test(focusDurationFlow.running) || focusDurationFlow.restored !== "01:00" || !focusDurationFlow.editorClosed) throw new Error(`Focus duration editing is incorrect: ${JSON.stringify(focusDurationFlow)}`);
  const noiseStorage = await evaluate(main, `(async () => {
    const bytes = new Uint8Array([82, 73, 70, 70, 36, 0, 0, 0, 87, 65, 86, 69]);
    const created = await window.electronAPI.addCustomNoise({ name: 'smoke-noise.wav', type: 'audio/wav', buffer: bytes.buffer });
    const listed = await window.electronAPI.listCustomNoise();
    const loaded = await window.electronAPI.readCustomNoise(created.id);
    await window.electronAPI.deleteCustomNoise(created.id);
    const afterDelete = await window.electronAPI.listCustomNoise();
    return {
      created: Boolean(created.id),
      listed: listed.some(item => item.id === created.id),
      loadedBytes: loaded.buffer?.byteLength || loaded.buffer?.length || 0,
      deleted: !afterDelete.some(item => item.id === created.id)
    };
  })()`);
  if (!noiseStorage.created || !noiseStorage.listed || noiseStorage.loadedBytes < 12 || !noiseStorage.deleted) throw new Error("Custom white-noise storage failed");
  const mainAlwaysOnTopBeforeTimer = await evaluate(main, `window.electronAPI.getAlwaysOnTop()`);
  await evaluate(main, `document.querySelector('#open-stopwatch').click()`);
  const stopwatchWindow = await waitFor(async () => (await targets()).find((target) => target.url.includes("renderer/timer.html") && target.url.includes("mode=stopwatch")));
  const stopwatchState = await waitFor(async () => evaluate(stopwatchWindow, `(() => {
    const panel = document.querySelector('#stopwatch-panel');
    const state = {
      ready: document.readyState === 'complete',
      title: document.title,
      panelVisible: panel && !panel.hidden,
      time: document.querySelector('#sw-time')?.textContent,
      alwaysOnTop: window.electronAPI ? null : false
    };
    return state.ready && state.title === '秒表' && state.panelVisible && state.time === '00:00:00.00' ? state : false;
  })()`));
  if (!stopwatchState.ready || stopwatchState.title !== "秒表" || !stopwatchState.panelVisible || stopwatchState.time !== "00:00:00.00") throw new Error("Stopwatch window did not load correctly");
  const stopwatchAlwaysOnTop = await evaluate(stopwatchWindow, `(async () => {
    const initial = await window.electronAPI.getAlwaysOnTop();
    const afterFirstToggle = await window.electronAPI.toggleAlwaysOnTop();
    await new Promise(resolve => setTimeout(resolve, 120));
    const firstCurrent = await window.electronAPI.getAlwaysOnTop();
    const afterToggle = await window.electronAPI.toggleAlwaysOnTop();
    await new Promise(resolve => setTimeout(resolve, 120));
    const current = await window.electronAPI.getAlwaysOnTop();
    return { initial, afterFirstToggle, firstCurrent, afterToggle, current };
  })()`);
  const mainAlwaysOnTopAfterTimer = await evaluate(main, `window.electronAPI.getAlwaysOnTop()`);
  if (process.platform !== "win32" && (stopwatchAlwaysOnTop.afterFirstToggle !== !stopwatchAlwaysOnTop.initial || stopwatchAlwaysOnTop.firstCurrent !== !stopwatchAlwaysOnTop.initial || stopwatchAlwaysOnTop.afterToggle !== stopwatchAlwaysOnTop.initial || stopwatchAlwaysOnTop.current !== stopwatchAlwaysOnTop.initial)) throw new Error(`Stopwatch always-on-top did not toggle and restore on the timer window: ${JSON.stringify(stopwatchAlwaysOnTop)}`);
  if (mainAlwaysOnTopAfterTimer !== mainAlwaysOnTopBeforeTimer) throw new Error("Timer always-on-top changed the main window state");
  await evaluate(stopwatchWindow, `window.close()`);
  await evaluate(main, `document.querySelector('#open-countdown').click()`);
  const countdownWindow = await waitFor(async () => (await targets()).find((target) => target.url.includes("renderer/timer.html") && target.url.includes("mode=countdown")));
  const countdownState = await waitFor(async () => evaluate(countdownWindow, `(() => {
    const panel = document.querySelector('#countdown-panel');
    const state = {
      ready: document.readyState === 'complete',
      title: document.title,
      panelVisible: panel && !panel.hidden,
      time: document.querySelector('#cd-time')?.textContent
    };
    return state.ready && state.title === '倒计时' && state.panelVisible && state.time === '00:01:00' ? state : false;
  })()`));
  if (!countdownState.ready || countdownState.title !== "倒计时" || !countdownState.panelVisible || countdownState.time !== "00:01:00") throw new Error("Countdown window did not load correctly");
  await evaluate(countdownWindow, `window.close()`);
  await evaluate(main, `document.querySelector('#long-tasks-open').click()`);
  const longWindow = await waitFor(async () => (await targets()).find((target) => target.url.endsWith("renderer/long-tasks.html")));
  await waitFor(async () => evaluate(longWindow, `document.readyState === 'complete' && document.querySelectorAll('.quadrant').length === 4`));
  const result = await evaluate(longWindow, `(async () => {
    const withTimeout = (promise, label) => Promise.race([
      promise,
      new Promise((_, reject) => setTimeout(() => reject(new Error(label + ' timed out')), 8000))
    ]);
    if (document.querySelectorAll('.quadrant').length !== 4) throw new Error('quadrants missing');
    if (document.querySelector('.completed-section')) throw new Error('completed section should be removed');
    if (!document.querySelector('#long-ai-new') || !document.querySelector('#long-ai-settings')) throw new Error('long task AI controls missing');
    document.querySelector('#long-add').click();
    const modal = document.querySelector('#long-task-modal');
    if (modal.hidden || getComputedStyle(document.querySelector('.long-task-form')).textAlign !== 'left') throw new Error('task form styling missing');
    document.querySelector('#long-task-cancel').click();
    const quadrantStyle = getComputedStyle(document.querySelector('.quadrant'));
    const listStyle = getComputedStyle(document.querySelector('.quadrant-list'));
    if (quadrantStyle.overflow !== 'hidden' || listStyle.overflowY !== 'auto') throw new Error('quadrant scrolling layout missing');
    const noteText = '第一行\\n<img src=x onerror="window.__noteInjected=true">\\n第三行';
    const saved = await withTimeout(window.electronAPI.saveLongTask({
      title: 'Smoke task',
      notes: noteText,
      quadrant: 'important-not-urgent',
      reminder: { kind: 'none' }
    }), 'save first long task');
    const moved = await withTimeout(window.electronAPI.saveLongTask({ title: 'Smoke moved long task ' + Date.now(), quadrant: 'important-not-urgent', reminder: { kind: 'none' } }), 'save moved long task');
    const listed = await withTimeout(window.electronAPI.listLongTasks(), 'list long tasks');
    await new Promise(resolve => setTimeout(resolve, 100));
    const savedCard = [...document.querySelectorAll('.long-task-card')].find(card => card.dataset.id === saved.id);
    const visibleActions = [...savedCard.querySelectorAll('[data-action]')].map(button => button.dataset.action);
    if (visibleActions.length) throw new Error('long task card should not show inline action buttons');
    if (!savedCard.querySelector('.long-task-check input')) throw new Error('long task completion checkbox is missing');
    savedCard.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 24, clientY: 24 }));
    const menuActions = [...document.querySelectorAll('.long-task-menu [data-action]')].map(button => button.dataset.action);
    if (!['copy-today', 'delete'].every(action => menuActions.includes(action)) || menuActions.includes('edit')) throw new Error('long task context menu is incomplete');
    if (getComputedStyle(savedCard).display !== 'grid') throw new Error('long task card layout should use aligned grid');
    const config = await withTimeout(window.electronAPI.getLongTaskAiConfig(), 'get long AI config');
    await withTimeout(window.electronAPI.addTaskToDailyPlan({ title: moved.title }), 'add moved task to daily');
    await new Promise(resolve => setTimeout(resolve, 150));
    const moveResult = await withTimeout(window.electronAPI.moveLongTaskToDailyPlan({ id: moved.id }), 'move long task to daily');
    await new Promise(resolve => setTimeout(resolve, 150));
    const afterMove = await withTimeout(window.electronAPI.listLongTasks(), 'list after move');
    const movedTask = afterMove.find(task => task.id === moved.id);
    const movedCardStillVisible = Boolean(document.querySelector(\`.long-task-card[data-id="\${moved.id}"]\`));
    await new Promise(resolve => setTimeout(resolve, 150));
    const savedCardForDetail = document.querySelector(\`.long-task-card[data-id="\${saved.id}"]\`);
    const detailNotesValue = () => [...document.querySelectorAll('#task-detail-notes .markdown-line')].map(line => line.dataset.raw || line.textContent).join('\\n');
    savedCardForDetail.querySelector('.long-card-main').click();
    await new Promise(resolve => setTimeout(resolve, 80));
    const detailState = {
      visible: !document.querySelector('#task-detail-view').hidden,
      menuHidden: document.querySelector('.long-task-menu').hidden,
      title: document.querySelector('#task-detail-title').value,
      notes: detailNotesValue(),
      injectedNode: Boolean(document.querySelector('#task-detail-notes img')),
      injectedFlag: Boolean(window.__noteInjected),
    };
    document.querySelector('#long-ai-settings').click();
    await new Promise(resolve => setTimeout(resolve, 80));
    const aiSettingsKeyboardState = {
      modalHidden: document.querySelector('#long-ai-settings-modal').hidden,
      detailVisible: !document.querySelector('#task-detail-view').hidden,
    };
    if (!aiSettingsKeyboardState.modalHidden || !aiSettingsKeyboardState.detailVisible) throw new Error('Long-task AI settings should delegate to the global settings window');
    const nextNotes = \`\${noteText}\\n编辑后仍停留在详情页\`;
    const notesEditor = document.querySelector('#task-detail-notes');
    notesEditor.replaceChildren(...nextNotes.split('\\n').map(raw => {
      const line = document.createElement('div');
      line.className = 'markdown-line';
      line.dataset.raw = raw;
      line.textContent = raw;
      return line;
    }));
    window.saveDetailEdits();
    await new Promise(resolve => setTimeout(resolve, 1200));
    const editState = {
      detailVisible: !document.querySelector('#task-detail-view').hidden,
      notes: detailNotesValue(),
    };
    document.querySelector('#task-detail-back').click();
    await new Promise(resolve => setTimeout(resolve, 80));
    const listState = {
      visible: !document.querySelector('#quadrant-list-view').hidden,
      title: document.querySelector('#quadrant-view-title').textContent,
      containsTask: Boolean(document.querySelector(\`#quadrant-view-list .long-task-card[data-id="\${saved.id}"]\`)),
    };
    document.querySelector('#quadrant-back').click();
    document.querySelector('[data-open-quadrant="important-not-urgent"]').click();
    await new Promise(resolve => setTimeout(resolve, 80));
    const directOpenWorks = !document.querySelector('#quadrant-list-view').hidden;
    document.querySelector('#quadrant-back').click();
    document.querySelector(\`.long-task-card[data-id="\${saved.id}"] .long-card-main\`).click();
    await new Promise(resolve => setTimeout(resolve, 80));
    const completion = await withTimeout(window.electronAPI.completeLongTask(saved.id), 'complete long task');
    await new Promise(resolve => setTimeout(resolve, 150));
    const completionReturnedToList = !document.querySelector('#quadrant-list-view').hidden && document.querySelector('#task-detail-view').hidden;
    await withTimeout(window.electronAPI.deleteLongTask(saved.id), 'delete long task');
    return { quadrants: 4, persisted: listed.some(task => task.id === saved.id), aiMode: config.mode, menuActions, detailState, aiSettingsKeyboardState, editState, listState, directOpenWorks, completion: completion.completed, completionReturnedToList, noteText, moved: moveResult.moved, movedStatus: movedTask?.status, movedCardStillVisible, movedId: moved.id, movedTitle: moved.title };
  })()`);
  if (!result.persisted) throw new Error("Long task persistence failed");
  if (!result.detailState.menuHidden) throw new Error("Long task menu remained open after entering detail");
  if (!result.detailState.visible || result.detailState.title !== "Smoke task" || result.detailState.notes !== result.noteText) throw new Error("Long task detail did not preserve its content");
  if (result.detailState.injectedNode || result.detailState.injectedFlag) throw new Error("Long task notes were rendered as HTML");
  if (!result.editState.detailVisible || result.editState.notes !== `${result.noteText}\n编辑后仍停留在详情页`) throw new Error("Long task detail did not refresh after editing");
  if (!result.listState.visible || result.listState.title !== "重要不紧急" || !result.listState.containsTask || !result.directOpenWorks) throw new Error("Quadrant drill-down navigation failed");
  if (!result.completion) throw new Error("Long task completion failed");
  if (!result.completionReturnedToList) throw new Error("Long task completion did not return to the quadrant list");
  if (!result.moved || result.movedStatus !== "planned" || result.movedCardStillVisible) throw new Error(`Moved long task did not leave the active quadrant without completion: ${JSON.stringify({ moved: result.moved, movedStatus: result.movedStatus, movedCardStillVisible: result.movedCardStillVisible })}`);
  const localImageFlow = await evaluate(longWindow, `(async () => {
    const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='), char => char.charCodeAt(0));
    const stored = await window.electronAPI.saveLongTaskImage({ buffer: bytes.buffer, type: 'image/png', name: 'smoke-pixel.png' });
    const marker = '![Smoke image](deepstudy-image://' + stored.id + ')';
    const task = await window.electronAPI.saveLongTask({ title: 'Smoke local image ' + Date.now(), notes: marker, quadrant: 'important-not-urgent', reminder: { kind: 'none' } });
    await new Promise(resolve => setTimeout(resolve, 180));
    render();
    const card = document.querySelector('.long-task-card[data-id="' + task.id + '"]');
    card?.querySelector('.long-card-main')?.click();
    const deadline = Date.now() + 5000;
    let image;
    while (Date.now() < deadline) {
      image = document.querySelector('#task-detail-notes img[data-local-image]');
      if (image?.complete && image.naturalWidth > 0) break;
      await new Promise(resolve => setTimeout(resolve, 80));
    }
    const persisted = (await window.electronAPI.listLongTasks()).find(item => item.id === task.id);
    const loaded = await window.electronAPI.readLongTaskImage(stored.id);
    const state = {
      marker: persisted?.notes,
      rendered: image?.naturalWidth === 1,
      bytes: loaded?.buffer?.byteLength || loaded?.buffer?.length || 0,
      bufferType: loaded?.buffer?.constructor?.name,
      head: loaded?.buffer ? Array.from(new Uint8Array(loaded.buffer.buffer || loaded.buffer, loaded.buffer.byteOffset || 0, Math.min(12, loaded.buffer.byteLength || loaded.buffer.length || 0))) : [],
      image: image ? { complete: image.complete, naturalWidth: image.naturalWidth, src: image.getAttribute('src'), alt: image.alt, className: image.className } : null
    };
    await window.electronAPI.deleteLongTask(task.id);
    return state;
  })()`);
  if (!localImageFlow.marker?.startsWith('![Smoke image](deepstudy-image://') || !localImageFlow.rendered || localImageFlow.bytes < 20) throw new Error(`Local long-task image flow failed: ${JSON.stringify(localImageFlow)}`);
  const movedTitleLiteral = JSON.stringify(result.movedTitle || "");
  const movedReflectionFlow = await evaluate(main, `(async () => {
    const title = ${movedTitleLiteral};
    await new Promise(resolve => setTimeout(resolve, 150));
    const key = 'mytimer.dailyReflection.v1';
    const readReflections = () => JSON.parse(localStorage.getItem(key) || '[]');
    const beforeReflection = readReflections().some(item => String(item.content || '').includes(title));
    let item = [...document.querySelectorAll('#plan-list .plan-item')].find(node => node.textContent.includes(title));
    if (!item) {
      document.querySelector('#plan-input').value = title;
      document.querySelector('#plan-add-form').requestSubmit();
      await new Promise(resolve => setTimeout(resolve, 250));
      item = [...document.querySelectorAll('#plan-list .plan-item')].find(node => node.textContent.includes(title));
    }
    if (!item) return { foundInPlan: false, beforeReflection };
    const checkbox = item.querySelector('input[type="checkbox"]');
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 150));
    const afterReflection = readReflections().some(item => String(item.content || '').includes(title));
    item.querySelector('.task-remove')?.click();
    const cleaned = readReflections().map(item => {
      if (!String(item.content || '').includes(title)) return item;
      return { ...item, content: String(item.content || '').split('\\n').filter(line => !line.includes(title)).join('\\n').trim() };
    }).filter(item => item.content);
    localStorage.setItem(key, JSON.stringify(cleaned));
    return { foundInPlan: true, beforeReflection, afterReflection };
  })()`);
  await evaluate(longWindow, `window.electronAPI.deleteLongTask(${JSON.stringify(result.movedId)})`);
  if (!movedReflectionFlow.foundInPlan || movedReflectionFlow.beforeReflection || !movedReflectionFlow.afterReflection) throw new Error(`Moved long task reflection flow is incorrect: ${JSON.stringify(movedReflectionFlow)}`);
  const longReflection = await evaluate(main, `(() => {
    const key = 'mytimer.dailyReflection.v1';
    const items = JSON.parse(localStorage.getItem(key) || '[]');
    const found = items.some(item => String(item.content || '').includes('Smoke task'));
    const cleaned = items.map(item => {
      if (!String(item.content || '').includes('Smoke task')) return item;
      return { ...item, content: String(item.content || '').split('\\n').filter(line => !line.includes('Smoke task')).join('\\n').trim() };
    }).filter(item => item.content);
    localStorage.setItem(key, JSON.stringify(cleaned));
    return found;
  })()`);
  if (!longReflection) throw new Error("Completed long task was not recorded in daily reflection");
  const restMessageLayout = await evaluate(main, `(() => {
    if (!document.querySelector('#gate-view').hidden) document.querySelector('#enter-gate').click();
    document.querySelector('[data-mode="rest"]').click();
    const message = document.querySelector('.rest-message');
    const spans = [...message.querySelectorAll(':scope > span')];
    const termTips = [...document.querySelectorAll('.term-tip[title], .mode-tab[title], .breathing-btn[title]')].map(node => node.getAttribute('title'));
    const breathingTips = [...document.querySelectorAll('.breathing-btn')].map(button => ({ label: button.textContent.trim(), title: button.getAttribute('title') }));
    const restTimer = document.querySelector('#rest-timer');
    const restTimerBeforeEdit = restTimer.textContent.trim();
    restTimer.click();
    const restEditor = restTimer.querySelector('.rest-edit-inline');
    const restInputs = [...restEditor.querySelectorAll('label input')].map(input => input.type);
    const restEditorDisplay = getComputedStyle(restEditor).display;
    restEditor.querySelector('input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const distractionColor = getComputedStyle(document.querySelector('.legend-dot.audit-segment.distraction')).backgroundColor;
    return {
      spanCount: spans.length,
      textAlign: getComputedStyle(message).textAlign,
      display: getComputedStyle(message).display,
      first: spans[0]?.textContent.trim(),
      second: spans[1]?.textContent.trim(),
      stacked: spans.length === 2 && spans[1].getBoundingClientRect().top > spans[0].getBoundingClientRect().top,
      termTips,
      breathingTips,
      restEditorDisplay,
      restInputTypes: restInputs,
      restTimerRestored: !restTimer.querySelector('.rest-edit-inline') && restTimer.textContent.trim() === restTimerBeforeEdit,
      distractionColor
    };
  })()`);
  if (restMessageLayout.spanCount !== 2 || restMessageLayout.textAlign !== "center" || restMessageLayout.display !== "grid" || !restMessageLayout.stacked) throw new Error("Rest message is not rendered as two centered lines");
  if (!["专注模式", "分散模式"].every(keyword => restMessageLayout.termTips.some(title => title?.includes(keyword))) || !["4-4-4-4 腹式呼吸", "冰人呼吸法"].every(label => restMessageLayout.breathingTips.some(item => item.label.includes(label) && item.title?.trim()))) throw new Error("Mode and breathing glossary tooltips are missing");
  if (restMessageLayout.restEditorDisplay !== "inline-flex" || restMessageLayout.restInputTypes.join() !== "number,number,number" || !restMessageLayout.restTimerRestored) throw new Error("Click-to-edit rest duration control is not grouped or restored correctly");
  if (!/217,\s*143,\s*145/.test(restMessageLayout.distractionColor)) throw new Error("Time audit distraction color does not match the current red token");
  const gateChrome = await evaluate(main, `(() => {
    document.querySelector('#back-to-gate').click();
    const soulBefore = !document.querySelector('#app-settings-open').hidden;
    document.querySelector('#enter-gate').click();
    return {
      soulBefore,
      soulAfter: !document.querySelector('#app-settings-open').hidden
    };
  })()`);
  if (!gateChrome.soulBefore || gateChrome.soulAfter) throw new Error("Settings button visibility does not match the gate state");
  const stickyHeaderLayout = await evaluate(main, `(() => {
    const mainArea = document.querySelector('#main-area');
    mainArea.scrollTop = 120;
    const header = document.querySelector('.mode-sticky-header');
    const back = document.querySelector('#back-to-gate');
    const mainRect = mainArea.getBoundingClientRect();
    const headerRect = header.getBoundingClientRect();
    const backRect = back.getBoundingClientRect();
    return {
      topGap: Math.abs(headerRect.top - mainRect.top),
      backWidth: backRect.width,
      headerWidth: headerRect.width,
      backLeftAligned: Math.abs(backRect.left - headerRect.left) < 16
    };
  })()`);
  if (stickyHeaderLayout.topGap > 12 || stickyHeaderLayout.backWidth > 140 || stickyHeaderLayout.backWidth > stickyHeaderLayout.headerWidth * 0.35 || !stickyHeaderLayout.backLeftAligned) throw new Error("Sticky mode header is misaligned or the back button is stretched");
  const gateLayout = await evaluate(main, `(async () => {
    const gateView = document.querySelector('#gate-view');
    const shell = document.querySelector('#mode-shell');
    shell.hidden = true;
    gateView.hidden = false;
    await ${drawn};
    const screen = document.querySelector('#focus-quote-screen');
    const text = document.querySelector('#focus-quote-text');
    const screenRect = screen.getBoundingClientRect();
    const textRect = text.getBoundingClientRect();
    return {
      textAlign: getComputedStyle(text).textAlign,
      insideWidth: textRect.left >= screenRect.left && textRect.right <= screenRect.right,
      insideHeight: textRect.top >= screenRect.top && textRect.bottom <= screenRect.bottom,
      width: textRect.width,
      screenWidth: screenRect.width
    };
  })()`);
  if (gateLayout.textAlign !== "center" || !gateLayout.insideWidth || !gateLayout.insideHeight || gateLayout.width < gateLayout.screenWidth * 0.55) throw new Error("Focus gate quote layout can still collapse or overflow after returning");
  const apiSettings = await evaluate(main, `(() => {
    document.querySelector('#app-settings-open').click();
    return {
      tutorial: Boolean(document.querySelector('#free-api-tutorial')),
      apiOnly: Boolean(document.querySelector('#api-settings')) && !document.querySelector('.provider-switch'),
      navItems: document.querySelectorAll('.settings-nav-item').length,
      apiTest: Boolean(document.querySelector('#api-test')),
      contextMenu: Boolean(document.querySelector('.task-context-menu')),
      dropTarget: Boolean(document.querySelector('.plan-list-wrap'))
    };
  })()`);
  if (!apiSettings.tutorial || !apiSettings.apiOnly || apiSettings.navItems < 6 || !apiSettings.apiTest || !apiSettings.contextMenu || !apiSettings.dropTarget) throw new Error("API settings or daily plan interactions are incomplete");
  const englishCoverage = await evaluate(main, `(async () => {
    const previous = await window.electronAPI.getAppPreferences();
    await window.electronAPI.saveAppPreferences({ language: 'en-US' });
    window.DeepStudyI18n.setLanguage('en-US');
    document.querySelector('#planner-settings-close').click();
    await new Promise(resolve => setTimeout(resolve, 220));
    switchMode('focus');
    const focus = [
      document.querySelector('#plan-date').textContent,
      document.querySelector('#work-type-description').textContent,
      document.querySelector('#distraction-grid').textContent
    ].join(' ');
    switchMode('rest');
    const rest = [
      document.querySelector('.rest-message').textContent,
      document.querySelector('.breathing-options').textContent
    ].join(' ');
    switchMode('habit');
    const habit = [
      document.querySelector('.target-banner').textContent,
      document.querySelector('#habit-mode > .card .card-title-row').textContent
    ].join(' ');
    return { previousLanguage: previous.language || 'zh-CN', focus, rest, habit, hasHan: /[\u3400-\u9fff]/.test([focus, rest, habit].join(' ')) };
  })()`);
  const longEnglishCoverage = await evaluate(longWindow, `(async () => {
    await new Promise(resolve => setTimeout(resolve, 220));
    render();
    const copy = [
      document.querySelector('.long-task-header h1').textContent,
      document.querySelector('.long-task-header p').textContent,
      ...[...document.querySelectorAll('.quadrant-heading')].map(node => node.textContent),
      document.querySelector('.task-detail-complete').textContent,
      document.querySelector('.task-detail-title-field > span').textContent,
      document.querySelector('.task-detail-notes-field > span').textContent
    ].join(' ');
    return { copy, hasHan: /[\u3400-\u9fff]/.test(copy) };
  })()`);
  await evaluate(main, `document.querySelector('#open-stopwatch').click()`);
  const englishTimerWindow = await waitFor(async () => (await targets()).find((target) => target.url.includes("renderer/timer.html") && target.url.includes("mode=stopwatch")));
  const englishTimerCoverage = await waitFor(async () => evaluate(englishTimerWindow, `(() => {
    const copy = [document.title, document.querySelector('#timer-title')?.textContent, document.querySelector('.aot-label')?.textContent, document.querySelector('#sw-start')?.textContent].join(' ');
    return copy.includes('Stopwatch') && !/[\u3400-\u9fff]/.test(copy) ? { copy, hasHan: false } : false;
  })()`));
  await evaluate(englishTimerWindow, `window.close()`);
  await evaluate(main, `window.electronAPI.saveAppPreferences({ language: ${JSON.stringify(englishCoverage.previousLanguage)} })`);
  if (englishCoverage.hasHan || longEnglishCoverage.hasHan || englishTimerCoverage.hasHan) throw new Error(`English UI still contains built-in Chinese copy: ${JSON.stringify({ englishCoverage, longEnglishCoverage, englishTimerCoverage })}`);
  process.stdout.write(JSON.stringify({ main: mainState, longTasks: result, apiSettings, compactNoiseLayout, localImageFlow, englishCoverage, longEnglishCoverage, englishTimerCoverage }, null, 2));
})().catch((error) => { console.error(error); process.exitCode = 1; });
