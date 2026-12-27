const { normalizeTask } = require("../../../renderer/long-task-utils");
const { cleanString } = require("../clean-string");
const { bufferFromIpc } = require("../ipc-buffer");
const { imageExtension } = require("../repositories/long-task-image-repository");

function longTaskImageIds(notes = "") {
  return [...String(notes).matchAll(/deepstudy-image:\/\/([^\s)]+)/g)]
    .map((match) => cleanString(match[1]))
    .filter(Boolean);
}

/**
 * Rules for long-term tasks and the images in their notes.
 *
 * onChanged runs right after every write and before the method returns. The long-task page
 * relies on that: its own save must be broadcast before the save call resolves.
 * @param {{
 *   repository: object, images: object,
 *   onChanged: (tasks: object[]) => void,
 *   onCompleted: (task: object) => void,
 *   onCompletionUndone: (task: object) => void,
 * }} options
 */
function createLongTaskService({ repository, images, onChanged, onCompleted, onCompletionUndone }) {
  /** Writes the whole list, announces it and returns it. */
  function saveAll(tasks) {
    repository.writeAll(tasks);
    onChanged(tasks);
    return tasks;
  }

  /**
   * Creates the task, or updates the one with the same id.
   * @returns {object} the normalised input
   * @throws {Error} when the title is empty
   */
  function save(input) {
    const tasks = repository.readAll();
    const normalized = normalizeTask(input);
    const index = tasks.findIndex((task) => task.id === normalized.id);
    if (index >= 0) tasks[index] = { ...tasks[index], ...normalized, createdAt: tasks[index].createdAt };
    else {
      const maxOrder = tasks.reduce((max, task) => Math.max(max, Number(task.order) || 0), -1);
      normalized.order = maxOrder + 1;
      tasks.push(normalized);
    }
    saveAll(tasks);
    return normalized;
  }

  /** Deletes a task together with the images that no other task uses. @returns {true} */
  function remove(id) {
    const taskId = cleanString(id);
    const existing = repository.readAll();
    const removed = existing.filter((task) => task.id === taskId);
    const tasks = existing.filter((task) => task.id !== taskId);
    saveAll(tasks);
    removeUnreferencedLongTaskImages(removed, tasks);
    return true;
  }

  /** @throws {Error} when the task does not exist or is not active */
  function complete(id) {
    const tasks = repository.readAll();
    const task = tasks.find((item) => item.id === cleanString(id) && item.status === "active");
    if (!task) throw new Error("长期任务不存在或已完成。");
    task.status = "completed";
    task.completedAt = Date.now();
    task.updatedAt = Date.now();
    task.reminder.enabled = false;
    saveAll(tasks);
    onCompleted(task);
    return { completed: true, task };
  }

  /** Reopens a completed task, applying any given fields. @throws {Error} when it does not exist */
  function undoComplete(input = {}) {
    const id = cleanString(input.id);
    const tasks = repository.readAll();
    const index = tasks.findIndex((item) => item.id === id);
    if (index < 0) throw new Error("长期任务不存在。");
    const restored = normalizeTask({
      ...tasks[index],
      ...input,
      id,
      status: "active",
      completedAt: null,
    });
    restored.createdAt = tasks[index].createdAt;
    tasks[index] = restored;
    saveAll(tasks);
    onCompletionUndone(restored);
    return restored;
  }

  /** Merges order or quadrant changes. @returns {object[]} all tasks */
  function reorder(updates) {
    const tasks = repository.readAll();
    for (const update of Array.isArray(updates) ? updates : []) {
      const index = tasks.findIndex((task) => task.id === update.id);
      if (index >= 0) tasks[index] = { ...tasks[index], ...update, updatedAt: Date.now() };
    }
    return saveAll(tasks);
  }

  /** Applies changes that the user confirmed in the AI preview. @returns {object[]} all tasks */
  function applyOperations(operations) {
    let tasks = repository.readAll();
    let nextOrder = tasks.reduce((max, task) => Math.max(max, Number(task.order) || 0), -1) + 1;
    for (const operation of Array.isArray(operations) ? operations : []) {
      if (operation.action === "delete") tasks = tasks.filter((task) => task.id !== operation.id);
      else if (operation.action === "create") {
        const created = normalizeTask(operation.task);
        created.order = nextOrder++;
        tasks.push(created);
      }
      else {
        const index = tasks.findIndex((task) => task.id === operation.id);
        if (index < 0) continue;
        const updated = normalizeTask({ ...tasks[index], ...operation.task, id: operation.id, status: operation.action === "restore" ? "active" : operation.task.status });
        updated.createdAt = tasks[index].createdAt;
        if (operation.action === "restore") { updated.completedAt = null; updated.reminder.enabled = false; }
        tasks[index] = updated;
      }
    }
    return saveAll(tasks);
  }

  /** Marks a task as planned, so it leaves the board. @throws {Error} when it is not active */
  function moveToDailyPlan(id) {
    const tasks = repository.readAll();
    const task = tasks.find((item) => item.id === cleanString(id) && item.status === "active");
    if (!task) throw new Error("长期任务不存在或已移入今日计划。");
    task.status = "planned";
    task.plannedAt = Date.now();
    task.updatedAt = Date.now();
    if (task.reminder) task.reminder.enabled = false;
    saveAll(tasks);
    return { moved: true, task };
  }

  /** @throws {Error} when the image is unusable or larger than 16 MB */
  function saveImage(payload = {}) {
    const buffer = bufferFromIpc(payload.buffer);
    const extension = imageExtension(payload.name, payload.type);
    if (!buffer || !buffer.length || !extension) throw new Error("请选择有效的本地图片。");
    if (buffer.length > 16 * 1024 * 1024) throw new Error("图片不能超过 16 MB。");
    return images.save(buffer, extension);
  }

  /**
   * Deletes an image unless a stored task still uses it.
   * @returns {boolean} whether it was deleted
   * @throws {Error} when the id is invalid
   */
  function discardImage(id) {
    const fileName = images.fileNameOf(id);
    const referenced = repository.readAll().some((task) => longTaskImageIds(task.notes).includes(fileName));
    if (referenced) return false;
    images.remove(id);
    return true;
  }

  function removeUnreferencedLongTaskImages(removedTasks, remainingTasks) {
    const referenced = new Set(remainingTasks.flatMap((task) => longTaskImageIds(task.notes)));
    for (const id of new Set(removedTasks.flatMap((task) => longTaskImageIds(task.notes)))) {
      if (referenced.has(id)) continue;
      try {
        images.remove(id);
      } catch {
        // A missing or malformed attachment must not prevent task deletion.
      }
    }
  }

  return {
    list: repository.readAll,
    saveAll,
    save,
    remove,
    complete,
    undoComplete,
    reorder,
    applyOperations,
    moveToDailyPlan,
    saveImage,
    importImage: images.importFile,
    readImage: images.read,
    discardImage,
  };
}

module.exports = { createLongTaskService };
