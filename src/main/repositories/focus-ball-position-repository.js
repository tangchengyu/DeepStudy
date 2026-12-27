const fs = require("fs");
const path = require("path");

/**
 * Remembers where the user left the focus ball, in focus-ball.json.
 * @param {{ userDataPath: string }} options
 */
function createFocusBallPositionRepository({ userDataPath }) {
  const filePath = path.join(userDataPath, "focus-ball.json");

  /** @returns {{ x: number, y: number }|null} null when the file is missing or damaged */
  function read() {
    try {
      return JSON.parse(fs.readFileSync(filePath, "utf8"));
    } catch {
      return null;
    }
  }

  /** A failed write only logs a warning. */
  function write(position) {
    try {
      fs.writeFileSync(filePath, JSON.stringify(position), "utf8");
    } catch (error) {
      console.warn("Unable to remember the focus ball position:", error);
    }
  }

  return { read, write };
}

module.exports = { createFocusBallPositionRepository };
