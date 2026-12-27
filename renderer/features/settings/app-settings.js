// The settings window: language, API profiles, AI preferences and updates.

/**
 * Connects the settings window and loads the saved configuration.
 * @param {object} deps
 * @param {object} deps.PlannerBridge Result of ElectronBridge.createElectronBridge(); its calls reject with a readable message.
 * @returns {{ open(section?: string): Promise<void>, close(): void, refreshSummary(): Promise<object>, refreshLanguage(): void }}
 */
function createAppSettings({ PlannerBridge }) {
  const modal = $("#planner-settings-modal");
  const status = $("#planner-settings-status");
  let apiProfiles = [];
  let dailyConfig = null;
  let longConfig = null;
  let preferences = { language: "zh-CN" };
  let latestUpdate = null;
  const defaultPrompts = {
    "zh-CN": {
      daily: "请根据我的表达习惯，把目标拆成清晰、短小、可执行的今日任务。如果我没有明确给出足够的高优先级任务，可以按我的默认偏好补充：[PRIORITY] 读书、[PRIORITY] 运动；我可以在设置里改掉这两个默认偏好。",
      long: "请帮我维护长期任务，任务名称和备注保持简洁，优先尊重我明确给出的信息。",
    },
    "en-US": {
      daily: "Turn my goals into clear, short, actionable tasks for today, while matching my working style. If I did not give enough priority tasks, you may use my default preferences: [PRIORITY] Reading and [PRIORITY] Exercise. I can change these defaults in Settings.",
      long: "Help me maintain long-term tasks with concise titles and notes, and prioritize information I explicitly provide.",
    },
  };

  function populateApiPresets() {
    const select = $("#api-model-preset");
    select.replaceChildren(new Option(tr("customModel"), "custom"));
    PlannerUtils.API_MODEL_PRESET_GROUPS.forEach((groupConfig) => {
      const group = document.createElement("optgroup");
      group.label = localizeMessage(groupConfig.label);
      groupConfig.presets.forEach((preset) => group.append(new Option(preset.label, preset.id)));
      select.append(group);
    });
  }
  function sectionTitle(section) {
    return tr(({
      general: "navGeneral",
      api: "navApi",
      "daily-ai": "navDailyAi",
      "long-ai": "navLongAi",
      soul: "navSoul",
      updates: "navUpdates",
      help: "navHelp",
    })[section] || "navGeneral");
  }
  function selectSection(section = "general") {
    const target = $(".settings-section[data-section=\"" + section + "\"]") ? section : "general";
    $$(".settings-nav-item").forEach((button) => button.classList.toggle("active", button.dataset.settingsSection === target));
    $$(".settings-section").forEach((panel) => panel.classList.toggle("active", panel.dataset.section === target));
    status.textContent = "";
    $("#planner-settings-title").textContent = sectionTitle(target);
  }
  function selectMatchingApiPreset() {
    const preset = PlannerUtils.matchApiModelPreset(
      $("#api-model").value.trim(),
      $("#api-base-url").value.trim(),
    );
    $("#api-model-preset").value = preset?.id || "custom";
  }
  function renderCredentialState(showKeyInput = false) {
    const hasSavedProfile = Boolean($("#api-profile-select").value);
    $("#api-saved-credential").hidden = !hasSavedProfile || showKeyInput;
    $("#api-key-entry").hidden = hasSavedProfile && !showKeyInput;
    if (!showKeyInput) $("#api-key").value = "";
  }
  function populateProfileSelect(select, activeId = "", firstLabel = tr("selectSavedApi")) {
    select.replaceChildren(new Option(firstLabel, ""));
    apiProfiles.forEach((profile) =>
      select.append(new Option(profile.label, profile.id)),
    );
    select.value = activeId || "";
  }
  function populateSavedProfiles() {
    const merged = new Map();
    [...(dailyConfig?.apiProfiles || []), ...(longConfig?.apiProfiles || [])].forEach((profile) => merged.set(profile.id, profile));
    apiProfiles = [...merged.values()];
    populateProfileSelect($("#api-profile-select"), dailyConfig?.activeApiProfileId || "", tr("navApi"));
    populateProfileSelect($("#daily-ai-profile-select"), dailyConfig?.activeApiProfileId || "");
    populateProfileSelect($("#long-ai-profile-select-main"), longConfig?.activeApiProfileId || "");
    $("#api-profile-delete").disabled = !$("#api-profile-select").value;
  }
  function profileById(id) {
    return apiProfiles.find((item) => item.id === id);
  }
  function startNewApiProfile() {
    $("#api-profile-select").value = "";
    $("#api-profile-name").value = "";
    $("#api-model-preset").value = "custom";
    $("#api-base-url").value = "";
    $("#api-model").value = "";
    $("#api-key").value = "";
    $("#api-profile-delete").disabled = true;
    renderCredentialState(true);
    setStatus(tr("newApiStatus"));
    $("#api-profile-name").focus();
  }
  function applySavedProfile() {
    const profile = profileById($("#api-profile-select").value);
    if (!profile) {
      $("#api-profile-name").value = "";
      $("#api-model-preset").value = "custom";
      $("#api-base-url").value = "";
      $("#api-model").value = "";
      renderCredentialState(true);
      $("#api-profile-delete").disabled = true;
      return;
    }
    $("#api-profile-name").value = profile.label;
    $("#api-base-url").value = profile.baseUrl;
    $("#api-model").value = profile.model;
    selectMatchingApiPreset();
    renderCredentialState(false);
    $("#api-profile-delete").disabled = false;
    setStatus(tr("selectedProfile", { name: profile.label }), "success");
  }
  function detachSavedProfileIfChanged() {
    if (!$("#api-profile-select").value) return;
    const profile = profileById($("#api-profile-select").value);
    if (
      profile &&
      (profile.baseUrl !== $("#api-base-url").value.trim().replace(/\/+$/, "") ||
        profile.model !== $("#api-model").value.trim())
    ) {
      $("#api-profile-select").value = "";
      $("#api-profile-name").value = "";
      renderCredentialState(true);
      setStatus(tr("modelChanged"));
    }
  }
  function applyApiPreset() {
    const preset = PlannerUtils.getApiModelPreset(
      $("#api-model-preset").value,
    );
    if (!preset) {
      $("#api-model").focus();
      return;
    }
    $("#api-base-url").value = preset.baseUrl;
    $("#api-model").value = preset.model || "";
    detachSavedProfileIfChanged();
    setStatus(
      preset.model
        ? tr("presetSelected", { provider: preset.provider, label: preset.label })
        : tr("presetUrlFilled", { provider: preset.provider }),
      "success",
    );
  }

  function setStatus(message = "", kind = "") {
    status.textContent = message;
    status.className = `settings-status${kind ? ` ${kind}` : ""}`;
  }
  function renderUpdateResult(update) {
    latestUpdate = update || null;
    const result = $("#app-update-result");
    const installButton = $("#app-update-install");
    if (!update) {
      result.textContent = tr("updateHint");
      installButton.hidden = true;
      return;
    }
    if (update.available) {
      result.textContent = tr("updateFound", { version: update.latestVersion, asset: update.assetName || tr("installerName") });
      installButton.hidden = false;
      return;
    }
    result.textContent = localizeMessage(update.message) || tr("upToDate");
    installButton.hidden = true;
  }
  async function refreshCurrentVersion() {
    try {
      $("#app-update-current-version").textContent = await PlannerBridge.getCurrentVersion();
    } catch {
      $("#app-update-current-version").textContent = tr("versionUnreadable");
    }
  }
  function renderSummary(config) {
    $("#planner-config").textContent = `${config.api.model || tr("notConfigured")} · ${tr("apiReady")}`;
  }
  async function refreshSummary() {
    const config = await PlannerBridge.getPlannerConfig();
    renderSummary(config);
    return config;
  }
  async function refreshAll() {
    preferences = await PlannerBridge.getAppPreferences();
    dailyConfig = await PlannerBridge.getPlannerConfig();
    longConfig = await PlannerBridge.getLongTaskAiConfig();
    await refreshCurrentVersion();
    renderSummary(dailyConfig);
    populateSavedProfiles();
    $("#app-language-select").value = preferences.language || "zh-CN";
    $("#planner-system-prompt").value = dailyConfig.systemPrompt || "";
    $("#long-system-prompt-main").value = longConfig.systemPrompt || "";
    if (dailyConfig.activeApiProfileId) {
      $("#api-profile-select").value = dailyConfig.activeApiProfileId;
      applySavedProfile();
    } else {
      $("#api-base-url").value = dailyConfig.api.baseUrl;
      $("#api-model").value = dailyConfig.api.model;
      selectMatchingApiPreset();
      renderCredentialState(true);
    }
    return dailyConfig;
  }
  async function open(section = "general") {
    modal.hidden = false;
    setStatus(tr("readingConfig"));
    try {
      await refreshAll();
      setStatus("");
      selectSection(section);
      $(".settings-nav-item.active")?.focus();
    } catch (error) {
      setStatus(error.message, "error");
    }
  }
  function close() {
    modal.hidden = true;
    requestAnimationFrame(() => {
      const plannerInput = $("#planner-chat").hidden ? null : $("#planner-input");
      (plannerInput || $("#app-settings-open")).focus();
    });
  }
  function configForSelectedProfile(profileId, fallbackConfig) {
    const profile = profileById(profileId) || profileById(fallbackConfig?.activeApiProfileId);
    return {
      profileId: profile?.id || "",
      label: profile?.label || fallbackConfig?.api?.model || "",
      baseUrl: profile?.baseUrl || fallbackConfig?.api?.baseUrl || "",
      model: profile?.model || fallbackConfig?.api?.model || "",
      apiKey: "",
      forceNewProfile: false,
    };
  }
  async function saveApiConfig() {
    const button = $("#planner-settings-save");
    button.disabled = true;
    setStatus(tr("saving"));
    try {
      const config = await PlannerBridge.savePlannerConfig({
        mode: "api",
        api: {
          profileId: $("#api-profile-select").value,
          label: $("#api-profile-name").value,
          baseUrl: $("#api-base-url").value,
          model: $("#api-model").value,
          apiKey: $("#api-key").value,
          forceNewProfile: !$("#api-profile-select").value,
        },
        systemPrompt: dailyConfig?.systemPrompt || "",
      });
      dailyConfig = config;
      longConfig = await PlannerBridge.getLongTaskAiConfig();
      renderSummary(config);
      populateSavedProfiles();
      setStatus(tr("savedApiStatus"), "success");
    } catch (error) {
      setStatus(error.message, "error");
    } finally {
      button.disabled = false;
    }
  }
  async function saveDailyAiConfig() {
    $("#daily-ai-save").disabled = true;
    setStatus(tr("savingDailyAi"));
    try {
      dailyConfig = await PlannerBridge.savePlannerConfig({
        mode: "api",
        api: configForSelectedProfile($("#daily-ai-profile-select").value, dailyConfig),
        systemPrompt: $("#planner-system-prompt").value,
      });
      renderSummary(dailyConfig);
      populateSavedProfiles();
      setStatus(tr("savedDailyAi"), "success");
    } catch (error) {
      setStatus(error.message, "error");
    } finally {
      $("#daily-ai-save").disabled = false;
    }
  }
  async function saveLongAiConfig() {
    $("#long-ai-save-main").disabled = true;
    setStatus(tr("savingLongAi"));
    try {
      longConfig = await PlannerBridge.saveLongTaskAiConfig({
        mode: "api",
        api: configForSelectedProfile($("#long-ai-profile-select-main").value, longConfig),
        systemPrompt: $("#long-system-prompt-main").value,
      });
      populateSavedProfiles();
      setStatus(tr("savedLongAi"), "success");
    } catch (error) {
      setStatus(error.message, "error");
    } finally {
      $("#long-ai-save-main").disabled = false;
    }
  }
  function showAppAlert(title, message) {
    $("#app-alert-title").textContent = title;
    $("#app-alert-message").textContent = message;
    $("#app-alert-modal").hidden = false;
    $("#app-alert-ok").focus();
  }
  async function testApi() {
    $("#api-test").disabled = true;
    setStatus(tr("testingApi"));
    try {
      const result = await PlannerBridge.testApiConfig({
        profileId: $("#api-profile-select").value,
        baseUrl: $("#api-base-url").value,
        model: $("#api-model").value,
        apiKey: $("#api-key").value,
      });
      const message = localizeMessage(result.message);
      setStatus(message, "success");
      showAppAlert(tr("testSuccess"), message);
    } catch (error) {
      setStatus(error.message, "error");
      showAppAlert(tr("testFailed"), error.message);
    } finally {
      $("#api-test").disabled = false;
    }
  }
  async function checkForUpdates() {
    $("#app-update-check").disabled = true;
    $("#app-update-install").hidden = true;
    $("#app-update-result").textContent = tr("checkingRelease");
    setStatus(tr("checkingUpdates"));
    try {
      const update = await PlannerBridge.checkForUpdates();
      renderUpdateResult(update);
      setStatus(update.available ? tr("updateFoundStatus", { version: update.latestVersion }) : tr("upToDate"), update.available ? "success" : "");
    } catch (error) {
      latestUpdate = null;
      $("#app-update-result").textContent = error.message || String(error);
      setStatus(error.message || String(error), "error");
    } finally {
      $("#app-update-check").disabled = false;
    }
  }
  async function installUpdate() {
    if (!latestUpdate?.available) return;
    $("#app-update-install").disabled = true;
    $("#app-update-result").textContent = tr("downloadingUpdate");
    setStatus(tr("openingUpdate"));
    try {
      const result = await PlannerBridge.installUpdate();
      renderUpdateResult(result);
      $("#app-update-result").textContent = result.opened
        ? tr("installerOpened")
        : tr("upToDate");
      setStatus(tr("installerOpenedStatus"), "success");
    } catch (error) {
      $("#app-update-result").textContent = error.message || String(error);
      setStatus(error.message || String(error), "error");
    } finally {
      $("#app-update-install").disabled = false;
    }
  }
  async function deleteSelectedProfile() {
    const select = $("#api-profile-select");
    const profileId = select.value;
    const profile = profileById(profileId);
    if (!profile) return;
    if (!confirm(tr("deleteApiConfirm", { name: profile.label }))) return;
    $("#api-profile-delete").disabled = true;
    setStatus(tr("deletingApi"));
    try {
      const config = await PlannerBridge.deletePlannerApiProfile(profileId);
      dailyConfig = config;
      longConfig = await PlannerBridge.getLongTaskAiConfig();
      populateSavedProfiles();
      if (dailyConfig.activeApiProfileId) applySavedProfile();
      else {
        $("#api-profile-name").value = "";
        $("#api-base-url").value = config.api.baseUrl;
        $("#api-model").value = config.api.model;
        selectMatchingApiPreset();
        renderCredentialState(true);
      }
      renderSummary(dailyConfig);
      setStatus(tr("deletedApi"), "success");
    } catch (error) {
      setStatus(error.message, "error");
    } finally {
      $("#api-profile-delete").disabled = !select.value;
    }
  }

  $("#app-settings-open").addEventListener("click", () => open("general"));
  $("#planner-settings-open").addEventListener("click", () => open("daily-ai"));
  $("#planner-settings-close").addEventListener("click", close);
  $("#planner-settings-cancel")?.addEventListener("click", close);
  $("#planner-settings-save").addEventListener("click", saveApiConfig);
  $("#daily-ai-save").addEventListener("click", saveDailyAiConfig);
  $("#long-ai-save-main").addEventListener("click", saveLongAiConfig);
  $("#api-test").addEventListener("click", testApi);
  $("#app-update-check").addEventListener("click", checkForUpdates);
  $("#app-update-install").addEventListener("click", installUpdate);
  $("#api-profile-select").addEventListener("change", applySavedProfile);
  $("#api-profile-new").addEventListener("click", () => startNewApiProfile());
  $("#api-profile-delete").addEventListener("click", deleteSelectedProfile);
  $("#api-key-change").addEventListener("click", () => {
    renderCredentialState(true);
    $("#api-key").focus();
  });
  $("#free-api-tutorial").addEventListener("click", () => PlannerBridge.openFreeApiTutorial());
  $("#api-model-preset").addEventListener("change", applyApiPreset);
  $("#api-base-url").addEventListener("input", () => {
    selectMatchingApiPreset();
    detachSavedProfileIfChanged();
  });
  $("#api-model").addEventListener("input", () => {
    selectMatchingApiPreset();
    detachSavedProfileIfChanged();
  });
  $("#app-language-select").addEventListener("change", async () => {
    try {
      const previousLanguage = preferences.language || "zh-CN";
      const previousDefaults = defaultPrompts[previousLanguage] || defaultPrompts["zh-CN"];
      preferences = await PlannerBridge.saveAppPreferences({ language: $("#app-language-select").value });
      window.DeepStudyI18n?.setLanguage(preferences.language);
      const nextDefaults = defaultPrompts[preferences.language] || defaultPrompts["zh-CN"];
      if (!$("#planner-system-prompt").value.trim() || $("#planner-system-prompt").value.trim() === previousDefaults.daily) {
        $("#planner-system-prompt").value = nextDefaults.daily;
      }
      if (!$("#long-system-prompt-main").value.trim() || $("#long-system-prompt-main").value.trim() === previousDefaults.long) {
        $("#long-system-prompt-main").value = nextDefaults.long;
      }
      setStatus(tr("languageSaved"), "success");
    } catch (error) {
      setStatus(error.message, "error");
    }
  });
  $("#settings-open-tutorial").addEventListener("click", () => {
    close();
    window.DeepStudyTutorial?.start();
  });
  $("#app-alert-ok").addEventListener("click", () => $("#app-alert-modal").hidden = true);
  $("#app-alert-modal").addEventListener("click", (event) => {
    if (event.target.id === "app-alert-modal") $("#app-alert-modal").hidden = true;
  });
  $$(".settings-nav-item").forEach((button) => button.addEventListener("click", () => selectSection(button.dataset.settingsSection)));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !modal.hidden) close();
  });
  /** Shows the texts set by this file in the current language. */
  function refreshLanguage() {
    if (dailyConfig) renderSummary(dailyConfig);
    $("#planner-settings-title").textContent = sectionTitle($(".settings-nav-item.active")?.dataset.settingsSection);
    renderUpdateResult(latestUpdate);
  }
  populateApiPresets();
  $("#planner-config").textContent = tr("chatConfigLoading");
  renderUpdateResult(null);
  window.electronAPI?.onOpenAppSettings((section) => open(section));
  window.electronAPI?.onAppPreferencesChanged((next) => {
    preferences = next || preferences;
    window.DeepStudyI18n?.setLanguage(preferences.language);
  });
  refreshAll().catch((error) => {
    $("#planner-config").textContent = error.message;
    $("#planner-config").classList.add("bridge-warning");
    $("#planner-send").disabled = true;
    $("#planner-settings-save").disabled = true;
  });
  return { open, close, refreshSummary, refreshLanguage };
}
