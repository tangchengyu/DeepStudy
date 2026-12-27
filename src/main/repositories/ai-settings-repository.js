const fs = require("fs");
const path = require("path");

/**
 * Stores AI settings for the "planner" and "long-tasks" scopes, one JSON file each.
 * API keys arrive here already encrypted.
 * @param {{ userDataPath: string }} options
 */
function createAiSettingsRepository({ userDataPath }) {
  function settingsPath(scope = "planner") {
    return path.join(userDataPath, scope === "long-tasks" ? "long-task-ai-settings.json" : "planner-settings.json");
  }

  /** @returns {object} stored settings. "long-tasks" uses the planner file until it has its own. */
  function read(scope = "planner") {
    try {
      return JSON.parse(fs.readFileSync(settingsPath(scope), "utf8"));
    } catch {
      if (scope === "long-tasks") {
        try { return JSON.parse(fs.readFileSync(settingsPath(), "utf8")); }
        catch { return {}; }
      }
      return {};
    }
  }

  function write(scope, stored) {
    fs.writeFileSync(settingsPath(scope), JSON.stringify(stored, null, 2), "utf8");
  }

  return { read, write };
}

module.exports = { createAiSettingsRepository };
