const fs = require("fs");
const path = require("path");

/**
 * Reads and writes long-tasks.json.
 * @param {{ userDataPath: string }} options
 */
function createLongTaskRepository({ userDataPath }) {
  const filePath = path.join(userDataPath, "long-tasks.json");

  /** @returns {object[]} all tasks, each with a numeric order. Empty when the file is missing or damaged. */
  function readAll() {
    try {
      const data = JSON.parse(fs.readFileSync(filePath, "utf8"));
      const tasks = Array.isArray(data.tasks) ? data.tasks : [];
      const maxOrder = tasks.reduce((max, task) => Math.max(max, Number(task.order) || 0), -1);
      return tasks.map((task, index) => ({
        ...task,
        order: Number.isFinite(Number(task.order)) ? Number(task.order) : maxOrder + 1 + index,
      }));
    } catch {
      return [];
    }
  }

  /** Replaces the whole file through a temporary one. */
  function writeAll(tasks) {
    const target = filePath;
    const temporary = `${target}.tmp`;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(temporary, JSON.stringify({ version: 1, tasks }, null, 2), "utf8");
    fs.rmSync(target, { force: true });
    fs.renameSync(temporary, target);
  }

  return { readAll, writeAll };
}

module.exports = { createLongTaskRepository };
