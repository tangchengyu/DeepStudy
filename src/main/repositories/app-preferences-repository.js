const fs = require("fs");
const path = require("path");

/**
 * Reads and writes app-preferences.json.
 * @param {{ userDataPath: string }} options
 */
function createAppPreferencesRepository({ userDataPath }) {
  const filePath = path.join(userDataPath, "app-preferences.json");

  /** @returns {unknown} the stored value, or null when the file is missing or damaged */
  function read() {
    try {
      return JSON.parse(fs.readFileSync(filePath, "utf8"));
    } catch {
      return null;
    }
  }

  function write(preferences) {
    fs.writeFileSync(filePath, JSON.stringify(preferences, null, 2), "utf8");
  }

  return { read, write };
}

module.exports = { createAppPreferencesRepository };
