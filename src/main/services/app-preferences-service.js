const APP_PREFERENCES_DEFAULT = { language: "zh-CN" };

/**
 * App-wide preferences. An unknown language always becomes the default one.
 * @param {{ repository: object, onChanged: (preferences: { language: string }) => void }} options
 *   onChanged runs after each successful save.
 */
function createAppPreferencesService({ repository, onChanged }) {
  function withKnownLanguage(input) {
    return {
      language: ["zh-CN", "en-US"].includes(input.language) ? input.language : APP_PREFERENCES_DEFAULT.language,
    };
  }

  /** @returns {{ language: "zh-CN" | "en-US" }} */
  function get() {
    return withKnownLanguage(repository.read() ?? {});
  }

  /** Saves, notifies and returns the preferences that were stored. */
  function save(input = {}) {
    const preferences = withKnownLanguage(input);
    repository.write(preferences);
    onChanged(preferences);
    return preferences;
  }

  return { get, save };
}

module.exports = { createAppPreferencesService };
