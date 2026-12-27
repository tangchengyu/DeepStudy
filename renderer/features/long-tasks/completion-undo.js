// The button that takes back the completion of a long task.

/**
 * Adds the hidden button to the page.
 * @param {object} deps
 * @param {object} deps.api window.electronAPI.
 * @returns {{ showLongUndo(task: object): void, refreshLanguage(): void }} showLongUndo() offers the undo for ten seconds. A failed undo is shown in an alert.
 */
function createCompletionUndo({ api }) {
  let undoTimer = null;
  let pendingUndoTask = null;
  const undoButton = document.createElement("button");
  undoButton.type = "button";
  undoButton.className = "long-undo-button";
  undoButton.hidden = true;
  function refreshLanguage() {
    undoButton.textContent = pendingUndoTask ? `${tr("undoCompletion")}：${pendingUndoTask.title}` : tr("undoCompletion");
  }
  refreshLanguage();
  document.body.append(undoButton);
  function showLongUndo(task) {
    pendingUndoTask = { ...task, status: "active", completedAt: null };
    undoButton.hidden = false;
    refreshLanguage();
    clearTimeout(undoTimer);
    undoTimer = setTimeout(() => {
      undoButton.hidden = true;
      pendingUndoTask = null;
    }, 10000);
  }
  undoButton.addEventListener("click", async () => {
    if (!pendingUndoTask) return;
    const task = pendingUndoTask;
    undoButton.hidden = true;
    pendingUndoTask = null;
    clearTimeout(undoTimer);
    try {
      if (typeof api.undoLongTaskCompletion === "function") await api.undoLongTaskCompletion(task);
      else await api.saveLongTask(task);
    } catch (error) {
      alert(error.message);
    }
  });
  return { showLongUndo, refreshLanguage };
}
