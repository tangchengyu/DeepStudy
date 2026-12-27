// The settings window of the long task assistant. The settings button opens the shared settings of
// the main window when they are available, and this window otherwise.

/**
 * Fills the list of models, reads the settings and connects the window.
 * @param {object} deps
 * @param {object} deps.api window.electronAPI.
 * @returns {{ refresh(): Promise<object>, close(): void }} refresh() reads the settings and shows the model
 *   in the panel; it rejects when they cannot be read. Other errors are shown in the window.
 */
function createAiSettings({ api }) {
  const modal = $("#long-ai-settings-modal");
  let profiles = [];
  let applyingProfile = false;
  const setStatus = (message = "", kind = "") => {
    const status = $("#long-ai-settings-status");
    status.textContent = message;
    status.className = `settings-status${kind ? ` ${kind}` : ""}`;
  };
  function populatePresets() {
    const select = $("#long-api-model-preset");
    select.replaceChildren(new Option(tr("customModel"), "custom"));
    PlannerUtils.API_MODEL_PRESET_GROUPS.forEach((groupConfig) => {
      const group = document.createElement("optgroup");
      group.label = localizeMessage(groupConfig.label);
      groupConfig.presets.forEach((preset) => group.append(new Option(preset.label, preset.id)));
      select.append(group);
    });
  }
  function selectMatchingPreset() {
    const preset = PlannerUtils.matchApiModelPreset($("#long-api-model").value.trim(), $("#long-api-base-url").value.trim());
    $("#long-api-model-preset").value = preset?.id || "custom";
  }
  function applyPreset() {
    const preset = PlannerUtils.getApiModelPreset($("#long-api-model-preset").value);
    if (!preset) return $("#long-api-model").focus();
    $("#long-api-base-url").value = preset.baseUrl;
    $("#long-api-model").value = preset.model || "";
    detachProfileIfChanged();
    setStatus(
      preset.model
        ? tr("presetSelected", { provider: preset.provider, label: preset.label })
        : tr("presetUrlFilled", { provider: preset.provider }),
      "success",
    );
  }
  function detachProfileIfChanged() {
    if (applyingProfile || !$("#long-api-profile").value) return;
    const profile = profiles.find((item) => item.id === $("#long-api-profile").value);
    if (profile && (profile.baseUrl !== $("#long-api-base-url").value.trim().replace(/\/+$/, "") || profile.model !== $("#long-api-model").value.trim())) {
      $("#long-api-profile").value = "";
      $("#long-api-label").value = "";
      $("#long-api-key-row").hidden = false;
      $("#long-api-saved-hint").hidden = true;
      $("#long-api-delete").disabled = true;
      setStatus(tr("modelChanged"));
    }
  }
  function renderSummary(config) {
    $("#long-ai-config-summary").textContent = `${config.api.model || tr("notConfigured")} · API`;
  }
  function populateProfiles(config) {
    profiles = config.apiProfiles || [];
    const select = $("#long-api-profile");
    select.replaceChildren(new Option(tr("newApiProfile"), ""));
    profiles.forEach((profile) => select.append(new Option(profile.label, profile.id)));
    select.value = config.activeApiProfileId || "";
    $("#long-api-delete").disabled = !select.value;
  }
  function startNewProfile() {
    $("#long-api-profile").value = "";
    $("#long-api-label").value = "";
    $("#long-api-model-preset").value = "custom";
    $("#long-api-base-url").value = "";
    $("#long-api-model").value = "";
    $("#long-api-key").value = "";
    $("#long-api-key-row").hidden = false;
    $("#long-api-saved-hint").hidden = true;
    $("#long-api-delete").disabled = true;
    setStatus(tr("creatingProfile"));
    $("#long-api-label").focus();
  }
  function applyProfile() {
    const profile = profiles.find((item) => item.id === $("#long-api-profile").value);
    if (!profile) {
      $("#long-api-label").value = "";
      $("#long-api-model-preset").value = "custom";
      $("#long-api-base-url").value = "";
      $("#long-api-model").value = "";
      $("#long-api-key").value = "";
    } else {
      applyingProfile = true;
      $("#long-api-label").value = profile.label;
      $("#long-api-base-url").value = profile.baseUrl;
      $("#long-api-model").value = profile.model;
      $("#long-api-key").value = "";
      selectMatchingPreset();
      applyingProfile = false;
    }
    $("#long-api-key-row").hidden = Boolean(profile);
    $("#long-api-saved-hint").hidden = !profile;
    $("#long-api-delete").disabled = !profile;
  }
  async function refresh() {
    const config = await api.getLongTaskAiConfig();
    renderSummary(config);
    return config;
  }
  async function open() {
    modal.hidden = false;
    populatePresets();
    setStatus(tr("settingsReading"));
    try {
      const config = await refresh();
      populateProfiles(config);
      if (config.activeApiProfileId) applyProfile();
      else {
        $("#long-api-base-url").value = config.api.baseUrl;
        $("#long-api-model").value = config.api.model;
        selectMatchingPreset();
        $("#long-api-key-row").hidden = false;
        $("#long-api-saved-hint").hidden = true;
        $("#long-api-delete").disabled = true;
      }
      $("#long-system-prompt").value = config.systemPrompt || "";
      setStatus("");
    } catch (error) { setStatus(error.message, "error"); }
  }
  function close() {
    modal.hidden = true;
    requestAnimationFrame(() => {
      const chatInput = $("#long-ai-panel").hidden ? null : $("#long-ai-input");
      (chatInput || $("#long-ai-settings")).focus();
    });
  }
  async function save() {
    const button = $("#long-ai-settings-save");
    button.disabled = true;
    setStatus(tr("settingsSaving"));
    try {
      const config = await api.saveLongTaskAiConfig({
        mode: "api",
        api: {
          profileId: $("#long-api-profile").value,
          label: $("#long-api-label").value,
          baseUrl: $("#long-api-base-url").value,
          model: $("#long-api-model").value,
          apiKey: $("#long-api-key").value,
          forceNewProfile: !$("#long-api-profile").value,
        },
        systemPrompt: $("#long-system-prompt").value,
      });
      renderSummary(config);
      setStatus(tr("longSettingsSaved"), "success");
      setTimeout(close, 400);
    } catch (error) { setStatus(error.message, "error"); }
    finally { button.disabled = false; }
  }
  async function deleteProfile() {
    const profileId = $("#long-api-profile").value;
    const profile = profiles.find((item) => item.id === profileId);
    if (!profile) return;
    if (!confirm(tr("deleteProfileConfirm", { name: profile.label }))) return;
    $("#long-api-delete").disabled = true;
    setStatus(tr("deletingProfile"));
    try {
      const config = await api.deleteLongTaskApiProfile(profileId);
      populateProfiles(config);
      if (config.activeApiProfileId) applyProfile();
      else {
        $("#long-api-label").value = "";
        $("#long-api-base-url").value = config.api.baseUrl;
        $("#long-api-model").value = config.api.model;
        selectMatchingPreset();
        $("#long-api-key-row").hidden = false;
        $("#long-api-saved-hint").hidden = true;
      }
      renderSummary(config);
      setStatus(tr("profileDeleted"), "success");
    } catch (error) { setStatus(error.message, "error"); }
    finally { $("#long-api-delete").disabled = !$("#long-api-profile").value; }
  }
  $("#long-ai-settings").addEventListener("click", () => {
    if (typeof api.openAppSettings === "function") api.openAppSettings("long-ai");
    else open();
  });
  $("#long-ai-settings-close").addEventListener("click", close);
  $("#long-ai-settings-cancel").addEventListener("click", close);
  $("#long-ai-settings-save").addEventListener("click", save);
  $("#long-api-profile").addEventListener("change", applyProfile);
  $("#long-api-new").addEventListener("click", startNewProfile);
  $("#long-api-delete").addEventListener("click", deleteProfile);
  $("#long-free-api-tutorial").addEventListener("click", () => api.openFreeApiTutorial());
  $("#long-api-model-preset").addEventListener("change", applyPreset);
  $("#long-api-base-url").addEventListener("input", () => { selectMatchingPreset(); detachProfileIfChanged(); });
  $("#long-api-model").addEventListener("input", () => { selectMatchingPreset(); detachProfileIfChanged(); });
  refresh().catch((error) => { $("#long-ai-config-summary").textContent = error.message; });
  return { refresh, close };
}
