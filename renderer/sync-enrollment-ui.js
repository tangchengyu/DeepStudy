(function () {
  if (!window.electronAPI || !window.DeepStudyLegacySync || !window.DeepStudySyncEnrollment) return;

  const byId = (id) => document.getElementById(id);
  const remember = byId("sync-remember");
  byId("sync-remember-option").hidden = !/Mac/i.test(navigator.platform);
  const modal = byId("sync-modal");
  const status = byId("sync-status");
  const automaticStatus = byId("sync-auto-status");
  const recoveryCode = byId("sync-recovery-code");
  const recoveryWrap = byId("sync-recovery-code-wrap");
  const confirmImport = byId("sync-import-confirm");
  const previewResult = byId("sync-preview-result");
  const conflictList = byId("sync-conflict-list");
  const conflictToolbar = byId("sync-conflict-toolbar");
  const conflictProgress = byId("sync-conflict-progress");
  const keepAllRemote = byId("sync-conflicts-keep-remote");
  const keepAllLocal = byId("sync-conflicts-keep-local");
  const deviceRetry = byId("sync-device-retry");
  const timerSection = byId("sync-timer-section");
  const timerSummary = byId("sync-timer-summary");
  const recoverySaved = byId("sync-recovery-saved");
  const authSection = byId("sync-wizard-auth");
  const importSection = byId("sync-wizard-import");
  const manageSection = byId("sync-wizard-manage");
  const sessionBadge = byId("sync-session-badge");
  const turnstileStatus = byId("sync-turnstile-status");
  const turnstileOpen = byId("sync-turnstile-open");
  const turnstileCancel = byId("sync-turnstile-cancel");
  const ACCOUNT_TURNSTILE_ACTION = "account-sync";
  let profileOperation = Promise.resolve();
  let profileTransitioning = false;
  let gatewayConfig = { turnstileSiteKey: "", minimumPasswordLength: 10 };
  let gatewayConfigRequest = 0;
  let turnstileToken = "";
  let turnstileAction = ACCOUNT_TURNSTILE_ACTION;
  let gatewayConfigTimer = 0;
  let turnstileTokenTimer = 0;
  let sessionErrorVisible = false;
  let currentConflicts = [];
  let automaticConflictScan = null;
  let automaticState = { phase: "preparing" };
  let signedIn = false;
  let shownPreview = null;

  function runProfileExclusive(work) {
    const result = profileOperation.then(work, work);
    profileOperation = result.catch(() => {});
    return result;
  }
  const controller = window.DeepStudySyncEnrollment.createEnrollmentController({
    api: window.electronAPI,
    legacySync: window.DeepStudyLegacySync,
    storage: window.localStorage,
    deviceName: navigator.userAgentData?.platform || navigator.platform || "DeepStudy desktop",
    platform: /Mac/i.test(navigator.platform) ? "macos" : /Win/i.test(navigator.platform) ? "windows" : "desktop",
    beforeApply: async () => window.dispatchEvent(new CustomEvent("deepstudy:before-sync-apply")),
    onImportProgress: (event) => {
      if (event?.phase === "commit") {
        const done = Math.max(0, Number(event.nextIndex) || 0);
        const total = Math.max(done, Number(event.totalItems) || 0);
        setStatus(tr("syncUploading", { done, total }));
      } else if (event?.phase === "pull") {
        setStatus(tr("syncReadingBack", { count: Math.max(0, Number(event.nextIndex) || 0) }));
      } else if (event?.phase === "apply") {
        setStatus(tr("syncApplying", { count: Math.max(0, Number(event.nextIndex) || 0) }));
      } else if (event?.phase === "finish") {
        setStatus(tr("syncFirstFinished"));
      }
    },
  });
  const continuousSync = window.DeepStudyContinuousSync.createContinuousSync({
    api: window.electronAPI,
    legacySync: window.DeepStudyLegacySync,
    storage: window.localStorage,
    applyPulled: async (records, _deviceId, options) => controller.applyRemoteRecords(records, options),
    rollbackPulled: async (backupId) => controller.restoreBackup(backupId),
    runExclusive: runProfileExclusive,
    onStateChange: renderAutomaticStatus,
  });
  const timerLease = window.DeepStudyTimerSync.createTimerLeaseManager({
    api: window.electronAPI,
    getStatus: () => controller.status(),
    onBlocked: (remote) => {
      window.dispatchEvent(new CustomEvent("deepstudy:before-sync-apply"));
      window.dispatchEvent(new CustomEvent("deepstudy:timer-blocked", { detail: { timer: remote } }));
      timerSection.hidden = false;
      timerSummary.textContent = tr("syncTimerElsewhere");
    },
    onError: (error) => setStatus(tr("syncTimerNotClaimed", { message: errorText(error) }), true),
    onOffline: (error) => window.dispatchEvent(new CustomEvent("deepstudy:timer-offline", {
      detail: { message: errorText(error) },
    })),
  });
  window.DeepStudyTimerLease = {
    claim: (timer) => timerLease.claim(timer),
  };

  async function reconcileTimer(local) {
    return window.DeepStudyTimerSync.reconcileSameDeviceTimer({
      api: window.electronAPI,
      leaseManager: timerLease,
      local,
      hydrate: (timer) => window.dispatchEvent(new CustomEvent("deepstudy:timer-takeover", { detail: { timer } })),
    });
  }

  async function runAuthTransition(work) {
    profileTransitioning = true;
    continuousSync.stop();
    try {
      const before = await controller.status();
      if (before.signedIn && before.enrollmentComplete) {
        await reconcileTimer(before);
        window.dispatchEvent(new CustomEvent("deepstudy:before-sync-apply"));
        const timerReleased = await timerLease.release();
        if (!timerReleased) {
          throw new Error(tr("syncLeaseNotReleased"));
        }
        await continuousSync.syncOnce();
        const settled = await controller.status();
        if (settled.outboxCount || settled.blockedConflictCount || settled.deferredPullCount) {
          throw new Error(tr("syncUnsettled"));
        }
      }
      return await runProfileExclusive(work);
    } finally {
      profileTransitioning = false;
      void controller.status().then((current) => {
        if (current.signedIn && current.enrollmentComplete) continuousSync.start();
      }).catch(() => {});
    }
  }

  function errorText(error) {
    return localizeMessage(error?.message || String(error));
  }

  function setStatus(message, isError = false) {
    sessionErrorVisible = false;
    status.textContent = String(message || "");
    status.classList.toggle("error", isError);
  }

  function renderConflictCount(value) {
    const count = Math.max(0, Number(value) || 0);
    const badge = byId("sync-conflict-count");
    const accountButton = byId("sync-account-open");
    badge.textContent = String(count);
    badge.hidden = count === 0;
    accountButton.classList.toggle("has-conflicts", count > 0);
    accountButton.setAttribute("aria-label", count > 0 ? tr("syncButtonConflicts", { count }) : tr("accountSync"));
  }

  function scheduleAutomaticConflictScan() {
    if (automaticConflictScan) return;
    automaticConflictScan = new Promise((resolve) => setTimeout(resolve, 0))
      .then(() => refreshConflicts({ autoResolve: true }))
      .catch((error) => setStatus(formatSyncError(error), true))
      .finally(() => { automaticConflictScan = null; });
  }

  function clockTime(timestamp) {
    return new Date(timestamp).toLocaleTimeString(currentLocale() === "en-US" ? "en-US" : undefined);
  }

  function automaticStatusText(state) {
    if (state.phase === "retrying") {
      return tr("syncRetrying", { message: formatSyncError(state.error), time: clockTime(state.retryAt) });
    }
    if (state.phase === "synced") {
      let message = tr("syncSynced", { time: clockTime(state.lastSyncedAt) });
      if (state.pendingCount) message += tr("syncPending", { count: state.pendingCount });
      if (state.conflictCount) message += tr("syncConflicting", { count: state.conflictCount });
      return message;
    }
    if (state.phase === "signed-out") return tr("syncNeedsSignIn");
    if (state.phase === "not-enrolled") return tr("syncNeedsFirstSync");
    if (state.phase === "preparing") return tr("syncPreparing");
    return tr("syncChecking");
  }

  function showAutomaticStatus() {
    const message = automaticStatusText(automaticState);
    automaticStatus.textContent = message;
    if (automaticState.phase !== "preparing") byId("sync-account-open").title = message;
  }

  function renderAutomaticStatus(state) {
    automaticState = state.phase === "retrying" ? { ...state, retryAt: Date.now() + state.retryDelayMs } : state;
    let isError = false;
    if (state.phase === "retrying") {
      isError = true;
    } else if (state.phase === "synced") {
      isError = Boolean(state.conflictCount);
      renderConflictCount(state.conflictCount);
      if (state.conflictCount) scheduleAutomaticConflictScan();
      if (state.records?.length) notifySyncApplied();
      if (sessionErrorVisible) setStatus(tr("syncReconnected"));
    } else if (state.phase === "signed-out") {
      renderConflictCount(0);
      void refreshStatus();
    }
    automaticStatus.classList.toggle("error", isError);
    showAutomaticStatus();
  }

  function setBusy(button, busy) {
    button.disabled = busy;
    button.setAttribute("aria-busy", String(busy));
  }

  function setTurnstileStatus(message, isError = false) {
    turnstileStatus.textContent = String(message || "");
    turnstileStatus.classList.toggle("error", isError);
  }

  /** @param {"syncPassword" | "syncNewPassword"} field */
  function passwordRuleText(field) {
    return tr("syncPasswordRule", { field: tr(field), minimum: gatewayConfig.minimumPasswordLength });
  }

  function updatePasswordGuidance() {
    const passwordRule = byId("sync-password-rule");
    const newPasswordRule = byId("sync-new-password-rule");
    if (passwordRule) passwordRule.textContent = passwordRuleText("syncPassword");
    if (newPasswordRule) newPasswordRule.textContent = passwordRuleText("syncNewPassword");
  }

  function validateNewPassword(value, field) {
    const length = String(value || "").length;
    if (length < gatewayConfig.minimumPasswordLength || length > 128) {
      throw new Error(passwordRuleText(field));
    }
  }

  function formatSyncError(error) {
    const rawCode = String(error?.code || error?.details?.error || error?.message || "");
    const messages = {
      INVALID_PASSWORD: passwordRuleText("syncPassword"),
      INVALID_RECOVERY_REQUEST: `${tr("syncErrorRecoveryRequest")}${passwordRuleText("syncNewPassword")}`,
      INVALID_USERNAME: tr("syncErrorUsername"),
      INVALID_CREDENTIALS: tr("syncErrorCredentials"),
      INVALID_RECOVERY_CODE: tr("syncErrorRecoveryCode"),
      TURNSTILE_REJECTED: tr("syncErrorTurnstile"),
      RATE_LIMITED: tr("syncErrorRate"),
      USERNAME_EXISTS: tr("syncErrorUsernameExists"),
      UNAUTHORIZED: tr("syncErrorUnauthorized"),
      INTERNAL_ERROR: tr("syncErrorInternal"),
      NETWORK_ERROR: tr("syncErrorNetwork"),
      NETWORK_TIMEOUT: tr("syncErrorTimeout"),
      SYNC_DAILY_READ_LIMIT: tr("syncErrorReadLimit"),
      SYNC_DAILY_WRITE_LIMIT: tr("syncErrorWriteLimit"),
      SYNC_STORAGE_LIMIT: tr("syncErrorStorage"),
      REQUEST_TOO_LARGE: tr("syncErrorTooLarge"),
    };
    const code = Object.keys(messages).find((key) => rawCode === key || new RegExp(`\\b${key}\\b`).test(rawCode));
    return messages[code] || errorText(error);
  }

  function shouldResetTurnstileAfterAuthError(error) {
    const code = String(error?.code || error?.details?.error || "");
    return Boolean(code && ![
      "INVALID_PASSWORD",
      "INVALID_RECOVERY_REQUEST",
      "INVALID_USERNAME",
      "INVALID_CREDENTIALS",
      "INVALID_RECOVERY_CODE",
      "RATE_LIMITED",
    ].includes(code));
  }

  function rememberTurnstileToken(token) {
    clearTimeout(turnstileTokenTimer);
    turnstileToken = String(token || "");
    if (!turnstileToken) return;
    turnstileTokenTimer = setTimeout(() => {
      turnstileToken = "";
      setTurnstileStatus(tr("syncTokenExpired"), true);
    }, 270000);
  }

  function resetTurnstileToken(action = turnstileAction) {
    turnstileAction = action;
    rememberTurnstileToken("");
    if (!gatewayConfig.turnstileSiteKey) {
      setTurnstileStatus(tr("syncNoSecurity"), true);
      if (turnstileOpen) turnstileOpen.disabled = true;
      return;
    }
    if (turnstileOpen) turnstileOpen.disabled = false;
    setTurnstileStatus(tr("syncVerifyHint"));
  }

  async function loadGatewayConfig() {
    const requestId = ++gatewayConfigRequest;
    setTurnstileStatus(tr("syncReadingConfig"));
    try {
      const config = await window.electronAPI.syncConfig({ gatewayUrl: byId("sync-gateway-url").value.trim() });
      if (requestId !== gatewayConfigRequest) return;
      gatewayConfig = {
        turnstileSiteKey: String(config?.turnstileSiteKey || ""),
        minimumPasswordLength: Math.max(10, Number(config?.minimumPasswordLength) || 10),
      };
      byId("sync-password").minLength = String(gatewayConfig.minimumPasswordLength);
      byId("sync-new-password").minLength = String(gatewayConfig.minimumPasswordLength);
      updatePasswordGuidance();
      resetTurnstileToken(turnstileAction);
    } catch (error) {
      if (requestId !== gatewayConfigRequest) return;
      gatewayConfig = { turnstileSiteKey: "", minimumPasswordLength: 10 };
      updatePasswordGuidance();
      rememberTurnstileToken("");
      if (turnstileOpen) turnstileOpen.disabled = true;
      setTurnstileStatus(errorText(error), true);
    }
  }

  function scheduleGatewayConfigLoad() {
    cancelVerification();
    gatewayConfigRequest++;
    gatewayConfig.turnstileSiteKey = "";
    rememberTurnstileToken("");
    turnstileOpen.disabled = true;
    setTurnstileStatus(tr("syncReadingConfig"));
    clearTimeout(gatewayConfigTimer);
    gatewayConfigTimer = setTimeout(() => { void loadGatewayConfig(); }, 350);
  }

  function authInput() {
    if (!gatewayConfig.turnstileSiteKey) throw new Error(tr("syncNoSecurityContinue"));
    if (!turnstileToken) throw new Error(tr("syncVerifyFirst"));
    return {
      gatewayUrl: byId("sync-gateway-url").value.trim(),
      username: byId("sync-username").value.trim(),
      password: byId("sync-password").value,
      remember: remember.checked,
      turnstileToken,
    };
  }

  function showRecoveryCode(value) {
    recoveryCode.textContent = String(value || "");
    recoveryWrap.hidden = !value;
    recoverySaved.checked = false;
  }

  function mayCloseRecoveryNotice() {
    if (!recoveryWrap.hidden && !recoverySaved.checked) {
      setStatus(tr("syncConfirmRecoverySaved"), true);
      return false;
    }
    return true;
  }

  function notifySyncApplied({ closeModal = false } = {}) {
    window.dispatchEvent(new CustomEvent("deepstudy:sync-data-changed", {
      detail: { source: "account-sync" },
    }));
    if (closeModal && mayCloseRecoveryNotice()) modal.hidden = true;
  }

  async function action(button, work, successText, options = {}) {
    setBusy(button, true);
    setStatus(options.processingText || tr("syncProcessing"));
    try {
      const result = await work();
      setStatus(successText);
      return result;
    } catch (error) {
      setStatus(formatSyncError(error), true);
      if (typeof options?.onError === "function") options.onError(error);
      return null;
    } finally {
      setBusy(button, false);
    }
  }

  function renderCredentialState(local) {
    const locked = local.credentialStorage?.persistence === "locked";
    byId("sync-locked").hidden = !locked;
    byId("sync-restore-panel").hidden = !locked;
    if (local.credentialStorage?.accessDenied) {
      remember.checked = false;
      remember.disabled = true;
    }
  }

  function showSessionBadge() {
    sessionBadge.textContent = tr(signedIn ? "syncSignedIn" : "syncNotSignedIn");
  }

  async function refreshStatus() {
    const local = await controller.status();
    renderCredentialState(local);
    renderConflictCount(local.blockedConflictCount);
    byId("sync-gateway-url").value ||= local.gatewayUrl || "";
    byId("sync-username").value ||= local.username || "";
    const storageNote = local.credentialStorage?.warning ? ` ${localizeMessage(local.credentialStorage.warning)}` : "";
    if (!local.signedIn) {
      authSection.hidden = false;
      importSection.hidden = true;
      manageSection.hidden = true;
      signedIn = false;
      showSessionBadge();
      renderConflictCount(0);
      setStatus(`${tr("syncNotSignedInStatus")}${storageNote}`);
      timerSection.hidden = true;
      return;
    }
    authSection.hidden = true;
    importSection.hidden = Boolean(local.enrollmentComplete);
    manageSection.hidden = !local.enrollmentComplete;
    signedIn = true;
    showSessionBadge();
    let session;
    try {
      session = await controller.session();
      const nextStep = local.enrollmentComplete ? "" : tr("syncFirstSyncNext");
      setStatus(`${session.user?.username ? tr("syncSignedInAs", { name: session.user.username }) : tr("syncSignedInStatus")}${nextStep}${storageNote}`);
    } catch (error) {
      setStatus(formatSyncError(error), true);
      sessionErrorVisible = true;
      timerSection.hidden = true;
      return;
    }
    try {
      if (!local.enrollmentComplete) {
        timerSection.hidden = true;
        return;
      }
      const timerState = await reconcileTimer(local);
      const timer = timerState.timer;
      timerSection.hidden = timerState.kind !== "other-device";
      if (timerState.kind === "other-device") {
        timerSummary.textContent = tr("syncTimerRemaining", {
          mode: tr(timer.mode === "rest" ? "timerModeRest" : "timerModeFocus"),
          minutes: Math.ceil(timer.remainingMs / 60000),
        });
      } else if (timerState.kind === "expired" && !timerState.released) {
        setStatus(tr("syncTimerEnded"), true);
      }
    } catch (error) {
      setStatus(formatSyncError(error), true);
    }
  }

  function renderPreview(preview) {
    shownPreview = preview;
    const counts = preview?.counts || {};
    const local = Math.max(0, Number(counts.local) || 0);
    const cloud = Math.max(0, Number(counts.cloud) || 0);
    const additions = Math.max(0, Number(counts.additions) || 0);
    const conflicts = Math.max(0, Number(counts.conflicts) || 0);
    const duplicates = Math.max(0, Number(counts.duplicates) || 0);
    const merged = Math.max(0, Number(counts.merged) || 0);
    const upload = additions + conflicts;
    const writeback = merged || Math.max(local, cloud);
    const deferred = Math.max(0, Number(preview?.deferredRecords) || 0);
    const deferredText = deferred > 0 ? tr("syncDeferredImages", { count: deferred }) : "";
    previewResult.textContent = tr("syncPreview", { local, cloud, upload, writeback, duplicates, conflicts, deferred: deferredText });
    confirmImport.textContent = previewConfirmLabel({ local, cloud, upload, writeback });
    confirmImport.disabled = false;
  }

  function previewConfirmLabel({ local, cloud, upload }) {
    if (local === 0 && cloud > 0) return tr("syncDownloadAccount");
    if (cloud === 0 && upload > 0) return tr("syncMergeAccount");
    if (local > 0 && cloud > 0) return tr("syncMergeBoth");
    return tr("syncFinishFirst");
  }

  function conflictButton(label, className, onClick) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.textContent = label;
    button.addEventListener("click", onClick);
    return button;
  }

  function conflictValue(value) {
    if (value === undefined) return tr("syncMissingValue");
    if (value === null) return "null";
    return typeof value === "string" ? value : JSON.stringify(value, null, 2);
  }

  function appendComparisonRows(container, rows, className = "") {
    for (const row of rows) {
      const line = document.createElement("div");
      line.className = `sync-conflict-row is-different ${className}`.trim();
      const path = document.createElement("code");
      const local = document.createElement("pre");
      const remote = document.createElement("pre");
      path.textContent = row.path;
      local.textContent = conflictValue(row.local);
      remote.textContent = conflictValue(row.remote);
      line.append(path, local, remote);
      container.append(line);
    }
  }

  function appendFullRecord(container, label, record) {
    const section = document.createElement("section");
    const heading = document.createElement("strong");
    const content = document.createElement("pre");
    heading.textContent = label;
    content.textContent = JSON.stringify(record ?? null, null, 2);
    section.append(heading, content);
    container.append(section);
  }

  function resolveConflictRecord(conflict, resolution) {
    return controller.resolveConflict(
      conflict.id,
      window.DeepStudyConflictActions.resolutionInput(conflict, resolution),
    );
  }

  async function refreshConflicts({ autoResolve = true } = {}) {
    let result = await controller.conflicts();
    let conflicts = Array.isArray(result.conflicts) ? result.conflicts : [];
    if (autoResolve) {
      const identical = conflicts.filter((conflict) => (
        window.DeepStudyConflictView.compareRecords(conflict.local, conflict.remote).contentEqual
      ));
      if (identical.length) {
        const settled = await window.DeepStudyConflictActions.resolveAllConflicts({
          conflicts: identical,
          resolution: "keep_remote",
          resolve: (conflict, resolution) => runProfileExclusive(() => resolveConflictRecord(conflict, resolution)),
        });
        if (settled.resolved.length) {
          await continuousSync.syncOnce();
          notifySyncApplied();
          result = await controller.conflicts();
          conflicts = Array.isArray(result.conflicts) ? result.conflicts : [];
        }
        if (settled.failed.length) {
          setStatus(tr("syncSameUnsettled", { count: settled.failed.length }), true);
        }
      }
    }
    currentConflicts = conflicts;
    renderConflictCount(conflicts.length);
    conflictList.replaceChildren();
    conflictToolbar.hidden = conflicts.length === 0;
    conflictProgress.textContent = "";
    if (!conflicts.length) {
      const empty = document.createElement("p");
      empty.textContent = tr("syncNoConflicts");
      conflictList.append(empty);
      return;
    }
    for (const conflict of conflicts) {
      const item = document.createElement("article");
      item.className = "sync-conflict-item";
      const summary = document.createElement("p");
      summary.textContent = `${conflict.entityType} / ${conflict.entityId}`;
      const comparison = window.DeepStudyConflictView.compareRecords(conflict.local, conflict.remote);
      const comparisonPanel = document.createElement("div");
      comparisonPanel.className = "sync-conflict-comparison";
      const labels = document.createElement("div");
      labels.className = "sync-conflict-row sync-conflict-labels";
      labels.append(document.createElement("span"));
      for (const label of [tr("syncLocalVersion"), tr("syncCloudVersion")]) {
        const strong = document.createElement("strong");
        strong.textContent = label;
        labels.append(strong);
      }
      comparisonPanel.append(labels);
      if (comparison.contentEqual) {
        const notice = document.createElement("p");
        notice.className = "sync-conflict-equal";
        notice.textContent = tr("syncSameContent");
        comparisonPanel.append(notice);
      } else {
        appendComparisonRows(comparisonPanel, comparison.rows);
      }
      const metadata = document.createElement("details");
      const metadataSummary = document.createElement("summary");
      const metadataRows = document.createElement("div");
      metadataSummary.textContent = tr("syncMetadata", { count: comparison.metadataRows.length });
      appendComparisonRows(metadataRows, comparison.metadataRows, "is-metadata");
      metadata.append(metadataSummary, metadataRows);
      const full = document.createElement("details");
      const fullSummary = document.createElement("summary");
      const versions = document.createElement("div");
      fullSummary.textContent = tr("syncFullData");
      versions.className = "sync-conflict-versions";
      appendFullRecord(versions, tr("syncLocalVersion"), conflict.local);
      appendFullRecord(versions, tr("syncCloudVersion"), conflict.remote);
      full.append(fullSummary, versions);
      const actions = document.createElement("div");
      actions.className = "sync-actions";
      actions.append(
        conflictButton(tr("syncKeepCloud"), "secondary-btn", async (event) => {
          const result = await action(event.currentTarget, () => runProfileExclusive(() => resolveConflictRecord(conflict, "keep_remote")), tr("syncConflictResolved"));
          if (result) { await continuousSync.syncOnce(); notifySyncApplied(); await refreshConflicts(); }
        }),
        conflictButton(tr("syncKeepLocal"), "primary-btn", async (event) => {
          const result = await action(event.currentTarget, () => runProfileExclusive(() => resolveConflictRecord(conflict, "keep_local")), tr("syncLocalSaved"));
          if (result) { await continuousSync.syncOnce(); notifySyncApplied(); await refreshConflicts(); }
        }),
      );
      item.append(summary, comparisonPanel, metadata, full, actions);
      conflictList.append(item);
    }
  }

  async function resolveAllConflicts(resolution) {
    if (!currentConflicts.length) return;
    if (resolution === "keep_remote" && !window.confirm(
      tr("syncKeepAllCloudConfirm", { count: currentConflicts.length }),
    )) return;
    setBusy(keepAllRemote, true);
    setBusy(keepAllLocal, true);
    const choice = tr(resolution === "keep_local" ? "syncLocal" : "syncCloud");
    try {
      const settled = await window.DeepStudyConflictActions.resolveAllConflicts({
        conflicts: [...currentConflicts],
        resolution,
        resolve: (conflict, selected) => runProfileExclusive(() => resolveConflictRecord(conflict, selected)),
        onProgress: ({ completed, total }) => {
          conflictProgress.textContent = tr("syncResolving", { completed, total });
        },
      });
      if (settled.resolved.length) {
        await continuousSync.syncOnce();
        notifySyncApplied();
      }
      await refreshConflicts({ autoResolve: false });
      if (settled.failed.length) {
        setStatus(tr("syncPartlyKept", { count: settled.resolved.length, choice, failed: settled.failed.length }), true);
      } else {
        setStatus(tr("syncAllKept", { count: settled.resolved.length, choice }));
      }
    } finally {
      setBusy(keepAllRemote, false);
      setBusy(keepAllLocal, false);
    }
  }

  byId("sync-unlock").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await runAuthTransition(() => window.electronAPI.syncUnlock());
      await refreshStatus();
      if (!manageSection.hidden) await refreshConflicts();
    } catch (error) {
      setStatus(formatSyncError(error), true);
    } finally {
      button.disabled = false;
    }
  });
  byId("sync-account-open").addEventListener("click", async () => {
    modal.hidden = false;
    await refreshStatus();
    await loadGatewayConfig();
    if (!manageSection.hidden) await refreshConflicts();
  });
  byId("sync-close").addEventListener("click", () => {
    if (!mayCloseRecoveryNotice()) return;
    cancelVerification();
    modal.hidden = true;
  });
  byId("sync-gateway-url").addEventListener("input", scheduleGatewayConfigLoad);
  let verificationPending = null;
  function cancelVerification() {
    if (!verificationPending || verificationPending.cancelled) return;
    verificationPending.cancelled = true;
    void window.electronAPI.syncTurnstileCancel().catch((error) => setStatus(formatSyncError(error), true));
  }
  turnstileCancel.addEventListener("click", cancelVerification);

  async function verifyInBrowser() {
    if (verificationPending) throw new Error(tr("syncFinishVerification"));
    if (!gatewayConfig.turnstileSiteKey) throw new Error(tr("syncSecurityNotReady"));
    const request = gatewayConfigRequest;
    const attempt = { cancelled: false };
    verificationPending = attempt;
    const waitingButtons = ["sync-sign-in", "sync-register", "sync-recover", "sync-unlock"]
      .map(byId).filter((button) => !button.disabled);
    waitingButtons.forEach((button) => { button.disabled = true; });
    turnstileOpen.hidden = true;
    turnstileCancel.hidden = false;
    rememberTurnstileToken("");
    setTurnstileStatus(tr("syncKeepBrowserOpen"));
    setStatus(tr("syncWaitingBrowser"));
    try {
      const token = await window.electronAPI.syncTurnstileVerify({
        gatewayUrl: byId("sync-gateway-url").value.trim(),
        action: turnstileAction,
      });
      if (attempt.cancelled || request !== gatewayConfigRequest || modal.hidden) throw new Error(tr("syncVerificationCancelled"));
      if (!token) throw new Error(tr("syncNoResult"));
      rememberTurnstileToken(token);
      setTurnstileStatus(tr("syncVerified"));
      return token;
    } catch (error) {
      if (request === gatewayConfigRequest) setTurnstileStatus(formatSyncError(error), true);
      throw error;
    } finally {
      verificationPending = null;
      turnstileOpen.hidden = false;
      turnstileCancel.hidden = true;
      waitingButtons.forEach((button) => { button.disabled = false; });
    }
  }

  turnstileOpen?.addEventListener("click", (event) => {
    void action(event.currentTarget, verifyInBrowser, tr("syncVerifiedNext"));
  });
  recoverySaved.addEventListener("change", () => {
    if (recoverySaved.checked) setStatus(tr("syncRecoveryConfirmed"));
  });
  byId("sync-register").addEventListener("click", async (event) => {
    if (!mayCloseRecoveryNotice()) return;
    const result = await action(event.currentTarget, () => {
      const input = authInput();
      validateNewPassword(input.password, "syncPassword");
      return runAuthTransition(() => controller.register(input));
    }, tr("syncRegistered"), {
      onError: (error) => { if (shouldResetTurnstileAfterAuthError(error)) resetTurnstileToken(); },
    });
    if (result?.recoveryCode) showRecoveryCode(result.recoveryCode);
    if (result) {
      byId("sync-password").value = "";
      resetTurnstileToken();
      await refreshStatus();
      const state = await controller.status();
      if (state.signedIn && state.enrollmentComplete) continuousSync.start();
      deviceRetry.hidden = !result.deviceRegistrationWarning;
      if (result.deviceRegistrationWarning) setStatus(tr("syncRetryDevice", { message: localizeMessage(result.deviceRegistrationWarning) }), true);
    }
  });
  byId("sync-sign-in").addEventListener("click", async (event) => {
    if (!mayCloseRecoveryNotice()) return;
    const result = await action(event.currentTarget, async () => {
      const username = byId("sync-username").value.trim();
      const password = byId("sync-password").value;
      if (!/^[a-z0-9_.]{3,30}$/i.test(username)) throw new Error(tr("syncUsernameRule"));
      if (!password) throw new Error(tr("syncEnterPassword"));
      if (!turnstileToken) await verifyInBrowser();
      const input = authInput();
      if (input.username !== username || input.password !== password) {
        throw new Error(tr("syncCredentialsChanged"));
      }
      setStatus(tr("syncSigningIn"));
      return runAuthTransition(() => controller.signIn(input));
    }, tr("syncSignInDone"), {
      onError: (error) => { if (shouldResetTurnstileAfterAuthError(error)) resetTurnstileToken(); },
    });
    if (result) {
      byId("sync-password").value = "";
      resetTurnstileToken();
      await refreshStatus();
      const state = await controller.status();
      if (state.signedIn && state.enrollmentComplete) continuousSync.start();
      deviceRetry.hidden = !result.deviceRegistrationWarning;
      if (result.deviceRegistrationWarning) setStatus(tr("syncRetryDevice", { message: localizeMessage(result.deviceRegistrationWarning) }), true);
    }
  });
  byId("sync-sign-out").addEventListener("click", async (event) => {
    if (!mayCloseRecoveryNotice()) return;
    const result = await action(event.currentTarget, () => runAuthTransition(() => controller.signOut()), tr("syncSignedOut"));
    if (!result) return;
    showRecoveryCode("");
    deviceRetry.hidden = true;
    await refreshStatus();
  });
  deviceRetry.addEventListener("click", async (event) => {
    const result = await action(event.currentTarget, () => controller.registerDevice(), tr("syncDeviceRegistered"));
    if (result) deviceRetry.hidden = true;
  });
  byId("sync-recover").addEventListener("click", async (event) => {
    if (!mayCloseRecoveryNotice()) return;
    const result = await action(event.currentTarget, () => runAuthTransition(() => {
      const input = authInput();
      const newPassword = byId("sync-new-password").value;
      validateNewPassword(newPassword, "syncNewPassword");
      return controller.recover({
        gatewayUrl: input.gatewayUrl,
        username: input.username,
        recoveryCode: byId("sync-recovery-input").value.trim(),
        newPassword,
        turnstileToken: input.turnstileToken,
      });
    }), tr("syncPasswordReset"), {
      onError: (error) => { if (shouldResetTurnstileAfterAuthError(error)) resetTurnstileToken(); },
    });
    if (result) {
      byId("sync-recovery-input").value = "";
      byId("sync-new-password").value = "";
      resetTurnstileToken();
    }
    if (result?.recoveryCode) showRecoveryCode(result.recoveryCode);
  });
  byId("sync-import-preview").addEventListener("click", async (event) => {
    const result = await action(event.currentTarget, () => runProfileExclusive(() => controller.previewFirstImport()), tr("syncPreviewDone"));
    if (result) renderPreview(result);
  });
  confirmImport.addEventListener("click", async (event) => {
    const result = await action(event.currentTarget, () => runProfileExclusive(() => controller.commitFirstImport()), tr("syncFirstVerified"), {
      processingText: tr("syncFirstStarting"),
    });
    if (result) {
      confirmImport.disabled = true;
      shownPreview = null;
      previewResult.textContent = tr("syncApplied", { count: result.apply.appliedRecords, id: result.apply.backupId });
      notifySyncApplied();
      await refreshStatus();
      continuousSync.start();
    }
  });
  byId("sync-pull").addEventListener("click", async (event) => {
    const result = await action(event.currentTarget, () => continuousSync.syncOnce(), tr("syncPulled"), {
      processingText: tr("syncPulling"),
    });
    if (result?.skipped) {
      previewResult.textContent = "";
      await refreshStatus().catch(() => {});
      setStatus(result.skipped === "signed-out"
        ? tr("syncSkippedSignedOut")
        : tr("syncSkippedFirstSync"), true);
      return;
    }
    if (result) {
      previewResult.textContent = tr("syncCompleted", { uploaded: result.mutations || 0, checked: result.records?.length || 0 });
      if (result.conflictCount || result.pendingCount) {
        setStatus(tr("syncIncomplete", { pending: result.pendingCount || 0, conflicts: result.conflictCount || 0 }), true);
        notifySyncApplied();
      } else {
        notifySyncApplied({ closeModal: true });
      }
    }
  });
  byId("sync-conflicts").addEventListener("click", async (event) => {
    await action(event.currentTarget, refreshConflicts, tr("syncConflictsRefreshed"));
  });
  keepAllRemote.addEventListener("click", () => { void resolveAllConflicts("keep_remote"); });
  keepAllLocal.addEventListener("click", () => { void resolveAllConflicts("keep_local"); });
  byId("sync-backup-restore").addEventListener("click", async (event) => {
    const backupId = byId("sync-backup-id").value.trim();
    if (!backupId) return setStatus(tr("syncEnterBackupId"), true);
    const result = await action(event.currentTarget, () => runProfileExclusive(() => controller.restoreBackup(backupId)), tr("syncBackupRestored"));
    if (result) notifySyncApplied();
  });
  byId("sync-takeover").addEventListener("click", async (event) => {
    const result = await action(event.currentTarget, () => controller.takeOverAndContinue(), tr("syncTakenOver"));
    if (result?.timer) {
      const local = await controller.status();
      timerLease.adopt(result.timer, local.scopeKey);
      window.dispatchEvent(new CustomEvent("deepstudy:timer-takeover", { detail: { timer: result.timer } }));
      timerSection.hidden = true;
    }
  });
  window.addEventListener("deepstudy:timer-publish", (event) => { void timerLease.publish(event.detail?.action, event.detail?.timer); });
  const syncedStorageKeys = new Set(Object.values(window.DeepStudyLegacySync.LEGACY_STORAGE_KEYS));
  window.addEventListener("deepstudy:local-data-changed", (event) => {
    if (!profileTransitioning && syncedStorageKeys.has(event.detail?.key)) continuousSync.notifyLocalChange();
  });
  window.electronAPI.onLongTasksChanged?.(() => {
    if (!profileTransitioning) continuousSync.notifyLocalChange();
  });
  window.addEventListener("online", () => { if (!profileTransitioning) continuousSync.wake(); });
  let lastFocusSync = 0;
  window.addEventListener("focus", () => {
    if (!profileTransitioning && Date.now() - lastFocusSync >= 5000) {
      lastFocusSync = Date.now();
      continuousSync.wake();
    }
  });
  // Everything else in the panel is written again when it is opened.
  function refreshLanguage() {
    updatePasswordGuidance();
    if (!gatewayConfigRequest) setTurnstileStatus(tr("syncReadingConfig"));
    showSessionBadge();
    showAutomaticStatus();
    renderConflictCount(byId("sync-conflict-count").textContent);
    if (shownPreview) renderPreview(shownPreview);
    else confirmImport.textContent = tr("syncConfirmImport");
  }
  window.addEventListener("deepstudy:language-changed", refreshLanguage);
  refreshLanguage();
  void controller.status().then(async (state) => {
    renderCredentialState(state);
    if (state.signedIn && state.enrollmentComplete) {
      continuousSync.start();
      await refreshStatus();
    }
  }).catch((error) => setStatus(errorText(error), true));
})();
