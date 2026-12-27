/**
 * Trims text received over IPC or read from disk. Anything that is not a string becomes the fallback.
 * @param {unknown} value
 * @param {string} [fallback]
 * @returns {string}
 */
function cleanString(value, fallback = "") {
  return typeof value === "string" ? value.trim() : fallback;
}

module.exports = { cleanString };
