const fs = require("fs");
const path = require("path");

/**
 * Stores imported white noise: one audio file per item plus noise/index.json.
 * @param {{ userDataPath: string }} options
 */
function createNoiseRepository({ userDataPath }) {
  function noiseDir() {
    return path.join(userDataPath, "noise");
  }

  function noiseIndexPath() {
    return path.join(noiseDir(), "index.json");
  }

  /** @returns {object[]} stored items, or an empty list when the index is missing or damaged */
  function readIndex() {
    try {
      const data = JSON.parse(fs.readFileSync(noiseIndexPath(), "utf8"));
      return Array.isArray(data.items) ? data.items : [];
    } catch {
      return [];
    }
  }

  /** Replaces the whole index and returns the given items. */
  function writeIndex(items) {
    fs.mkdirSync(noiseDir(), { recursive: true });
    fs.writeFileSync(noiseIndexPath(), JSON.stringify({ version: 1, items }, null, 2), "utf8");
    return items;
  }

  function saveAudio(fileName, buffer) {
    fs.mkdirSync(noiseDir(), { recursive: true });
    fs.writeFileSync(path.join(noiseDir(), fileName), buffer);
  }

  /** @throws when the audio file is missing */
  function readAudio(fileName) {
    return fs.readFileSync(path.join(noiseDir(), fileName));
  }

  function deleteAudio(fileName) {
    fs.rmSync(path.join(noiseDir(), fileName), { force: true });
  }

  return { readIndex, writeIndex, saveAudio, readAudio, deleteAudio };
}

module.exports = { createNoiseRepository };
