const { dueTasks } = require("../../../renderer/long-task-utils");

/**
 * Finds due long-task reminders and remembers which ones the user has not seen yet.
 * @param {{ longTasks: object, onDue: (tasks: object[]) => void, onAcknowledged: () => void }} options
 */
function createReminderService({ longTasks, onDue, onAcknowledged }) {
  const pendingReminderIds = new Set();

  /** Records and announces every reminder that is due now. Does nothing when there is none. */
  function check() {
    const tasks = longTasks.list();
    const now = Date.now();
    const due = dueTasks(tasks, now, 70000);
    if (!due.length) return;
    due.forEach((task) => { task.reminder.lastTriggeredAt = now; pendingReminderIds.add(task.id); });
    longTasks.saveAll(tasks);
    onDue(due);
  }

  /** Marks all announced reminders as seen. Does nothing when there is none. */
  function acknowledge() {
    if (!pendingReminderIds.size) return;
    pendingReminderIds.clear();
    onAcknowledged();
  }

  return { check, acknowledge };
}

module.exports = { createReminderService };
