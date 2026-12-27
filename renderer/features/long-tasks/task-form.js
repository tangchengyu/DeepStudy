// The window for a new long task: title, quadrant and reminder.

/**
 * Connects the buttons that open the window, and the form.
 * @param {object} deps
 * @param {object} deps.api window.electronAPI.
 * @param {() => { quadrant?: string }} deps.newTaskDefaults What the window starts with.
 * @param {() => Promise<void>} deps.reload Called after a task was saved.
 * @returns {{ hideForm(): void }}
 */
function createTaskForm({ api, newTaskDefaults, reload }) {
  function showForm(task = {}) {
    $("#long-task-form-title").textContent = task.id ? tr("editLongTask") : tr("addLongTask");
    $("#long-task-id").value = task.id || ""; $("#long-task-title").value = task.title || ""; setFormQuadrant(task.quadrant || "important-not-urgent");
    const reminder = task.reminder || { kind: "none", time: "09:00", weekdays: [] }; $("#long-reminder-kind").value = reminder.kind || "none"; $("#long-reminder-at").value = reminder.at ? new Date(new Date(reminder.at).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ""; $("#long-reminder-clock").value = reminder.time || "09:00";
    $$("#long-reminder-weekdays input").forEach((input) => input.checked = (reminder.weekdays || []).includes(Number(input.value)));
    renderReminderFields(); $("#long-task-modal").hidden = false; $("#long-task-title").focus();
  }
  function hideForm() { $("#long-task-modal").hidden = true; }
  function renderReminderFields() { const kind = $("#long-reminder-kind").value; $("#long-reminder-once").hidden = kind !== "once"; $("#long-reminder-time").hidden = !["daily", "weekly"].includes(kind); $("#long-reminder-weekdays").hidden = kind !== "weekly"; }
  function selectedFormQuadrant() {
    const importance = document.querySelector('input[name="long-task-importance"]:checked')?.value || "important";
    const urgency = document.querySelector('input[name="long-task-urgency"]:checked')?.value || "not-urgent";
    if (importance === "important" && urgency === "urgent") return "important-urgent";
    if (importance === "important") return "important-not-urgent";
    if (urgency === "urgent") return "urgent-not-important";
    return "not-important-not-urgent";
  }
  function setFormQuadrant(quadrant) {
    const normalized = LongTaskUtils.QUADRANTS.includes(quadrant) ? quadrant : "important-not-urgent";
    const important = normalized === "important-urgent" || normalized === "important-not-urgent";
    const urgent = normalized === "important-urgent" || normalized === "urgent-not-important";
    const importanceInput = document.querySelector(`input[name="long-task-importance"][value="${important ? "important" : "not-important"}"]`);
    const urgencyInput = document.querySelector(`input[name="long-task-urgency"][value="${urgent ? "urgent" : "not-urgent"}"]`);
    if (importanceInput) importanceInput.checked = true;
    if (urgencyInput) urgencyInput.checked = true;
  }
  $("#long-add").addEventListener("click", () => showForm(newTaskDefaults()));
  $("#quadrant-add").addEventListener("click", () => showForm(newTaskDefaults()));
  $("#long-task-close").addEventListener("click", hideForm); $("#long-task-cancel").addEventListener("click", hideForm); $("#long-reminder-kind").addEventListener("change", renderReminderFields);
  $("#long-task-form").addEventListener("submit", async (event) => { event.preventDefault(); const kind = $("#long-reminder-kind").value; const weekdays = $$("#long-reminder-weekdays input:checked").map((input) => Number(input.value)); if (kind === "once" && !$("#long-reminder-at").value) return alert(tr("onceTimeRequired")); if (kind === "once" && Date.parse($("#long-reminder-at").value) <= Date.now()) return alert(tr("onceTimePast")); if (kind === "weekly" && !weekdays.length) return alert(tr("weekdayRequired")); const task = { id: $("#long-task-id").value, title: $("#long-task-title").value, notes: "", quadrant: selectedFormQuadrant(), reminder: { kind, at: $("#long-reminder-at").value ? new Date($("#long-reminder-at").value).toISOString() : null, time: $("#long-reminder-clock").value, weekdays } }; await api.saveLongTask(task); hideForm(); await reload(); });
  return { hideForm };
}
