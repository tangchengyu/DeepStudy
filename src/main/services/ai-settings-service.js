const { upsertApiProfile } = require("../../../renderer/planner-utils");
const { cleanString } = require("../clean-string");
const { normalizeBaseUrl } = require("./ai-base-url");

const DEFAULT_PLANNER_SETTINGS = {
  mode: "api",
  api: { baseUrl: "https://openrouter.ai/api/v1", model: "nvidia/nemotron-3-super-120b-a12b:free" },
};

/**
 * AI connection settings for the "planner" and "long-tasks" scopes. Both scopes share their
 * API profiles, but each keeps its own prompt and active profile.
 * @param {{ repository: object, prompts: object, safeStorage: Electron.SafeStorage }} options
 */
function createAiSettingsService({ repository, prompts, safeStorage }) {
  const { defaultUserPrompt, storedUserPromptOrDefault, stripHiddenPromptRules } = prompts;

  function decryptApiKey(value) {
    if (!value || !safeStorage.isEncryptionAvailable()) return "";
    try {
      return safeStorage.decryptString(Buffer.from(value, "base64"));
    } catch {
      return "";
    }
  }

  function createConfigId() {
    return `api-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  }

  /**
   * Settings including decrypted API keys. For the main process only, never send them to a window.
   * @param {"planner" | "long-tasks"} [scope]
   * @param {(encrypted: string) => unknown} [readKey]
   */
  function read(scope = "planner", readKey = decryptApiKey) {
    const stored = repository.read(scope);
    const otherScope = scope === "long-tasks" ? "planner" : "long-tasks";
    const otherStored = repository.read(otherScope);
    const otherProfiles = (Array.isArray(otherStored.apiProfiles) ? otherStored.apiProfiles : [])
      .map((profile) => ({
        id: cleanString(profile.id),
        label: cleanString(profile.label, cleanString(profile.model, "API 配置")),
        baseUrl: cleanString(profile.baseUrl),
        model: cleanString(profile.model),
        apiKey: readKey(profile.apiKeyEncrypted),
      }))
      .filter((profile) => profile.id && profile.baseUrl && profile.model);
    let apiProfiles = (Array.isArray(stored.apiProfiles)
      ? stored.apiProfiles
      : []
    )
      .map((profile) => ({
        id: cleanString(profile.id),
        label: cleanString(profile.label, cleanString(profile.model, "API 配置")),
        baseUrl: cleanString(profile.baseUrl),
        model: cleanString(profile.model),
        apiKey: readKey(profile.apiKeyEncrypted),
      }))
      .filter((profile) => profile.id && profile.baseUrl && profile.model);
    if (!apiProfiles.length && stored.api?.model && stored.apiKeyEncrypted) {
      apiProfiles = [
        {
          id: "legacy-api",
          label: cleanString(stored.api.model),
          baseUrl: cleanString(
            stored.api.baseUrl,
            DEFAULT_PLANNER_SETTINGS.api.baseUrl,
          ),
          model: cleanString(stored.api.model),
          apiKey: readKey(stored.apiKeyEncrypted),
        },
      ];
    }
    const mergedById = new Map();
    otherProfiles.forEach((profile) => mergedById.set(profile.id, profile));
    apiProfiles.forEach((profile) => mergedById.set(profile.id, profile));
    apiProfiles = [...mergedById.values()];
    const activeApiProfileId = cleanString(
      stored.activeApiProfileId,
      apiProfiles[0]?.id || "",
    );
    const activeProfile = apiProfiles.find(
      (profile) => profile.id === activeApiProfileId,
    );
    return {
      mode: "api",
      systemPrompt: stripHiddenPromptRules(storedUserPromptOrDefault(stored.systemPrompt, scope), scope),
      api: {
        baseUrl: activeProfile?.baseUrl || cleanString(
            stored.api?.baseUrl,
            DEFAULT_PLANNER_SETTINGS.api.baseUrl,
          ),
        model: activeProfile?.model || cleanString(stored.api?.model),
        apiKey: activeProfile?.apiKey || readKey(stored.apiKeyEncrypted),
      },
      apiProfiles,
      activeApiProfileId: activeProfile?.id || "",
    };
  }

  /** Settings for a window: says whether a key exists, without decrypting it. */
  function getPublic(scope) {
    // The renderer only needs hasApiKey when loading preferences.
    return withoutKeys(read(scope, Boolean));
  }

  function withoutKeys(settings) {
    return {
      mode: settings.mode,
      systemPrompt: settings.systemPrompt,
      api: {
        baseUrl: settings.api.baseUrl,
        model: settings.api.model,
        hasApiKey: Boolean(settings.api.apiKey),
      },
      apiProfiles: settings.apiProfiles.map((profile) => ({
        id: profile.id,
        label: profile.label,
        baseUrl: profile.baseUrl,
        model: profile.model,
      })),
      activeApiProfileId: settings.activeApiProfileId,
    };
  }

  /**
   * Checks, encrypts and stores settings, then shares the profiles with the other scope.
   * @returns the stored settings without API keys
   * @throws {Error} when the URL, model or key is missing or invalid, or encryption is unavailable
   */
  function save(input = {}, scope = "planner") {
    const current = read(scope);
    const mode = "api";
    const selectedProfile = current.apiProfiles.find(
      (profile) => profile.id === cleanString(input.api?.profileId),
    );
    const apiKey = cleanString(input.api?.apiKey) || selectedProfile?.apiKey || "";
    if (apiKey && !safeStorage.isEncryptionAvailable()) {
      throw new Error("当前系统无法安全保存 API Key。");
    }
    const settings = {
      mode,
      systemPrompt: stripHiddenPromptRules(cleanString(input.systemPrompt, current.systemPrompt), scope),
      api: {
        baseUrl: normalizeBaseUrl(input.api?.baseUrl, current.api.baseUrl),
        model: cleanString(input.api?.model, current.api.model),
        apiKey,
      },
      apiProfiles: current.apiProfiles.map((profile) => ({ ...profile })),
      activeApiProfileId: current.activeApiProfileId,
    };
    if (mode === "api" && (!settings.api.model || !settings.api.apiKey)) {
      throw new Error("API 模式需要模型名称和 API Key。");
    }
    if (mode === "api") {
      const updated = upsertApiProfile(
        settings.apiProfiles,
        {
          id: selectedProfile?.id,
          label: cleanString(input.api?.label, settings.api.model),
          baseUrl: settings.api.baseUrl,
          model: settings.api.model,
          apiKey: settings.api.apiKey,
          forceNew: Boolean(input.api?.forceNewProfile),
        },
        createConfigId,
      );
      settings.apiProfiles = updated.profiles;
      settings.activeApiProfileId = updated.activeProfileId;
    }
    const stored = {
      mode: settings.mode,
      systemPrompt: settings.systemPrompt,
      api: { baseUrl: settings.api.baseUrl, model: settings.api.model },
      activeApiProfileId: settings.activeApiProfileId,
      apiProfiles: settings.apiProfiles.map((profile) => ({
        id: profile.id,
        label: profile.label,
        baseUrl: profile.baseUrl,
        model: profile.model,
        apiKeyEncrypted: profile.apiKey
          ? safeStorage.encryptString(profile.apiKey).toString("base64")
          : "",
      })),
    };
    repository.write(scope, stored);
    syncApiProfilesToOtherScope(scope, stored.apiProfiles);
    return withoutKeys(settings);
  }

  function syncApiProfilesToOtherScope(sourceScope, sourceProfilesEncrypted) {
    const otherScope = sourceScope === "long-tasks" ? "planner" : "long-tasks";
    const otherStored = repository.read(otherScope);
    const otherProfiles = (Array.isArray(otherStored.apiProfiles) ? otherStored.apiProfiles : [])
      .map((profile) => ({ ...profile }))
      .filter((profile) => profile.id && profile.baseUrl && profile.model);
    const otherById = new Map(otherProfiles.map((profile) => [profile.id, profile]));
    (sourceProfilesEncrypted || []).forEach((profile) => otherById.set(profile.id, profile));
    const mergedOtherProfiles = [...otherById.values()];
    const otherActiveId = cleanString(otherStored.activeApiProfileId);
    const updatedActive = mergedOtherProfiles.find((profile) => profile.id === otherActiveId);
    let otherApi = otherStored.api || DEFAULT_PLANNER_SETTINGS.api;
    if (updatedActive) otherApi = { baseUrl: updatedActive.baseUrl, model: updatedActive.model };
    const otherStoredUpdated = {
      mode: otherStored.mode || "api",
      systemPrompt: stripHiddenPromptRules(otherStored.systemPrompt || defaultUserPrompt(otherScope), otherScope),
      api: otherApi,
      activeApiProfileId: typeof otherStored.activeApiProfileId === "string" ? otherStored.activeApiProfileId : (mergedOtherProfiles[0]?.id || ""),
      apiProfiles: mergedOtherProfiles,
    };
    repository.write(otherScope, otherStoredUpdated);
  }

  /**
   * Removes a profile from both scopes.
   * @returns the remaining settings without API keys
   * @throws {Error} when the profile is not given or does not exist
   */
  function deleteProfile(profileId, scope = "planner") {
    const targetId = cleanString(profileId);
    if (!targetId) throw new Error("请选择要删除的 API 配置。");
    const current = read(scope);
    const nextProfiles = current.apiProfiles.filter((profile) => profile.id !== targetId);
    if (nextProfiles.length === current.apiProfiles.length) {
      throw new Error("未找到要删除的 API 配置。");
    }
    const activeProfile = nextProfiles.find((profile) => profile.id === current.activeApiProfileId) || nextProfiles[0];
    const settings = {
      mode: "api",
      systemPrompt: current.systemPrompt,
      api: {
        baseUrl: activeProfile?.baseUrl || DEFAULT_PLANNER_SETTINGS.api.baseUrl,
        model: activeProfile?.model || DEFAULT_PLANNER_SETTINGS.api.model,
        apiKey: activeProfile?.apiKey || "",
      },
      apiProfiles: nextProfiles,
      activeApiProfileId: activeProfile?.id || "",
    };
    const stored = {
      mode: settings.mode,
      systemPrompt: settings.systemPrompt,
      api: { baseUrl: settings.api.baseUrl, model: settings.api.model },
      activeApiProfileId: settings.activeApiProfileId,
      apiProfiles: settings.apiProfiles.map((profile) => ({
        id: profile.id,
        label: profile.label,
        baseUrl: profile.baseUrl,
        model: profile.model,
        apiKeyEncrypted: profile.apiKey
          ? safeStorage.encryptString(profile.apiKey).toString("base64")
          : "",
      })),
    };
    repository.write(scope, stored);
    deleteApiProfileFromOtherScope(targetId, scope);
    return withoutKeys(settings);
  }

  function deleteApiProfileFromOtherScope(deletedProfileId, sourceScope) {
    const otherScope = sourceScope === "long-tasks" ? "planner" : "long-tasks";
    const otherStored = repository.read(otherScope);
    const otherProfiles = (Array.isArray(otherStored.apiProfiles) ? otherStored.apiProfiles : [])
      .map((profile) => ({ ...profile }))
      .filter((profile) => profile.id && profile.baseUrl && profile.model);
    const nextOtherProfiles = otherProfiles.filter((profile) => cleanString(profile.id) !== deletedProfileId);
    if (nextOtherProfiles.length === otherProfiles.length) return;
    const otherActiveId = cleanString(otherStored.activeApiProfileId);
    const otherActive = nextOtherProfiles.find((profile) => profile.id === otherActiveId) || nextOtherProfiles[0];
    const otherStoredUpdated = {
      mode: otherStored.mode || "api",
      systemPrompt: stripHiddenPromptRules(otherStored.systemPrompt || defaultUserPrompt(otherScope), otherScope),
      api: otherActive
        ? { baseUrl: otherActive.baseUrl, model: otherActive.model }
        : (otherStored.api || DEFAULT_PLANNER_SETTINGS.api),
      activeApiProfileId: otherActive?.id || "",
      apiProfiles: nextOtherProfiles,
    };
    repository.write(otherScope, otherStoredUpdated);
  }

  /** Combines unsaved form values with stored settings, for testing a connection. */
  function resolveInput(input = {}, scope = "planner") {
    const current = read(scope);
    const selectedProfile = current.apiProfiles.find(
      (profile) => profile.id === cleanString(input.profileId),
    );
    const api = {
      baseUrl: normalizeBaseUrl(input.baseUrl, selectedProfile?.baseUrl || current.api.baseUrl),
      model: cleanString(input.model, selectedProfile?.model || current.api.model),
      apiKey: cleanString(input.apiKey) || selectedProfile?.apiKey || "",
    };
    return { ...current, api };
  }

  return { read, getPublic, save, deleteProfile, resolveInput };
}

module.exports = { createAiSettingsService };
