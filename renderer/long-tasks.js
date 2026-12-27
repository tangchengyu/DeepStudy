// The long task page. Owns the tasks and the open view, creates the parts of the page, and keeps the
// task details together with their save queue: both depend on the exact order of drafts, saves and updates.
const api = window.electronAPI;
let tasks = [];
let viewState = { mode: "board", quadrant: null, taskId: null };
let detailEditorSnapshot = null;
const detailDrafts = new Map();
const SAVE_RETRY_MS = 5000;

// The parts of the page.
const { showLongUndo, refreshLanguage: refreshUndoLanguage } = createCompletionUndo({ api });
const NoteImages = createNoteImages({ api });
const { renderNotesEditor, notesEditorValue } = createNotesEditor({ api, NoteImages, getViewState: () => viewState, saveDetailEdits });
const { renderBoard, renderQuadrantList, showTaskMenu, hideTaskMenu, isTaskMenuOpen } = createTaskBoard({
  api,
  getTasks: () => tasks,
  setTasks: (next) => { tasks = next; },
  getViewState: () => viewState,
  showView,
  render,
  showLongUndo,
});
const { hideForm } = createTaskForm({ api, newTaskDefaults, reload });
setupAiChat({ api, getTasks: () => tasks });
const LongAiSettings = createAiSettings({ api });

/** Opens another view and draws it. */
function showView(next) {
  viewState = next;
  render();
}

function navigateBack() {
  if (viewState.mode === "detail") viewState = LongTaskUtils.detailReturnView(viewState);
  else if (viewState.mode === "quadrant") viewState = { mode: "board", quadrant: null, taskId: null };
  else return;
  render();
}

function currentDetailTask() {
  return tasks.find((item) => item.id === viewState.taskId && item.status === "active");
}
function isDetailEditorFocused() {
  return [$("#task-detail-title"), $("#task-detail-notes")].includes(document.activeElement)
    || Boolean(document.activeElement.closest?.("#task-detail-notes, #task-detail-reminder"));
}
function setVisibleView(mode) {
  $("#quadrant-board-view").hidden = mode !== "board";
  $("#quadrant-list-view").hidden = mode !== "quadrant";
  $("#task-detail-view").hidden = mode !== "detail";
  document.body.classList.toggle("detail-q1", mode === "detail" && viewState.quadrant === "important-urgent");
  document.body.classList.toggle("detail-q2", mode === "detail" && viewState.quadrant === "important-not-urgent");
  document.body.classList.toggle("detail-q3", mode === "detail" && viewState.quadrant === "urgent-not-important");
  document.body.classList.toggle("detail-q4", mode === "detail" && viewState.quadrant === "not-important-not-urgent");
  $("#quadrant-list-view").className = `long-task-view drilldown-view ${QUADRANT_META[viewState.quadrant]?.className || ""}`;
}

function detailReminderSummary(reminder) {
  return reminderLabel(reminder) || tr("noReminder");
}

// The field for the time has no seconds. While it is unchanged, the reminder keeps its exact time.
let shownReminderAt = { field: "", at: null };

function populateDetailReminder(reminder = {}) {
  const value = reminder || {};
  $("#task-detail-reminder-kind").value = value.kind || "none";
  $("#task-detail-reminder-at").value = value.at
    ? new Date(new Date(value.at).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16)
    : "";
  shownReminderAt = { field: $("#task-detail-reminder-at").value, at: value.at || null };
  $("#task-detail-reminder-clock").value = value.time || "09:00";
  $$("#task-detail-reminder-weekdays input").forEach((input) => {
    input.checked = (value.weekdays || []).includes(Number(input.value));
  });
  $("#task-detail-reminder-error").textContent = "";
  renderDetailReminderFields();
}

function readDetailReminder() {
  const kind = $("#task-detail-reminder-kind").value;
  const field = $("#task-detail-reminder-at").value;
  const changedAt = field ? new Date(field).toISOString() : null;
  return {
    kind,
    at: field === shownReminderAt.field ? shownReminderAt.at : changedAt,
    time: $("#task-detail-reminder-clock").value || "09:00",
    weekdays: $$("#task-detail-reminder-weekdays input:checked").map((input) => Number(input.value)),
    enabled: kind !== "none",
    lastTriggeredAt: null,
  };
}

function validateDetailReminder(reminder, task = currentDetailTask()) {
  if (reminder.kind === "once") {
    const at = Date.parse(reminder.at);
    const unchanged = reminder.at && reminder.at === task?.reminder?.at;
    if (!Number.isFinite(at) || (at <= Date.now() && !unchanged)) return tr("reminderPastTime");
  }
  if (reminder.kind === "weekly" && !reminder.weekdays.length) return tr("reminderWeekdayRequired");
  return "";
}

function renderDetailReminderFields() {
  const kind = $("#task-detail-reminder-kind").value;
  $("#task-detail-reminder-once").hidden = kind !== "once";
  $("#task-detail-reminder-time").hidden = !["daily", "weekly"].includes(kind);
  $("#task-detail-reminder-weekdays").hidden = kind !== "weekly";
  $("#task-detail-reminder-summary").textContent = detailReminderSummary(readDetailReminder());
}

function renderTaskDetail(task) {
  detailEditorSnapshot = null;
  renderDetailLabels(task);
  $("#task-detail-title").value = task.title;
  renderNotesEditor(task.notes || "");
  populateDetailReminder(task.reminder);
  $("#task-detail-check").checked = false;
  $("#task-detail-check").disabled = false;
  $("#task-detail-save-status").textContent = "";
  detailEditorSnapshot = { taskId: task.id, fields: readDetailFields() };
}

function renderDetailLabels(task) {
  $("#task-detail-quadrant").textContent = quadrantLabel(task.quadrant);
  const meta = [];
  if (task.createdAt) meta.push(`${currentLocale() === "en-US" ? "Created" : "创建于"} ${new Intl.DateTimeFormat(currentLocale(), { year: "numeric", month: "long", day: "numeric" }).format(new Date(task.createdAt))}`);
  $("#task-detail-meta").replaceChildren(...meta.map((text) => Object.assign(document.createElement("span"), { textContent: text })));
}

function readDetailFields() {
  return {
    title: $("#task-detail-title").value.trim(),
    notes: notesEditorValue(),
    reminder: readDetailReminder(),
  };
}

function detailFieldEqual(field, left, right) {
  if (field !== "reminder") return left === right;
  // Whether the reminder is on follows from its kind here. One switched off elsewhere stays off.
  const editable = (value = {}) => [value.kind, value.at, value.time, value.weekdays];
  return JSON.stringify(editable(left)) === JSON.stringify(editable(right));
}

function detailFieldsMatchTask(task) {
  if (detailEditorSnapshot?.taskId !== task.id) return false;
  const fields = readDetailFields();
  return Object.keys(fields).every((field) => detailFieldEqual(field, fields[field], task[field]));
}

function hasUncapturedDetailEdits() {
  return viewState.mode === "detail"
    && detailEditorSnapshot?.taskId === viewState.taskId
    && Object.entries(readDetailFields()).some(([field, value]) => (
      !detailFieldEqual(field, value, detailEditorSnapshot.fields[field])
    ));
}

async function flushDetailSave(taskId) {
  const draft = detailDrafts.get(taskId);
  if (!draft) return;
  clearTimeout(draft.timer);
  draft.timer = null;
  if (draft.saving) return;
  const task = tasks.find((item) => item.id === taskId && item.status === "active");
  if (!task) { detailDrafts.delete(taskId); return; }
  draft.saving = { ...draft.changes };
  draft.changes = {};
  let saved = false;
  try {
    await api.saveLongTask({ ...task, ...draft.saving });
    saved = true;
  } catch (error) {
    draft.changes = { ...draft.saving, ...draft.changes };
    if (!draft.timer) draft.timer = setTimeout(() => flushDetailSave(taskId), SAVE_RETRY_MS);
    if (viewState.taskId === taskId) $("#task-detail-save-status").textContent = error.message;
  } finally {
    draft.saving = null;
  }
  if (!saved) return;
  if (Object.keys(draft.changes).length) {
    if (!draft.timer) draft.timer = setTimeout(() => flushDetailSave(taskId), 500);
    return;
  }
  detailDrafts.delete(taskId);
  if (viewState.mode === "detail" && viewState.taskId === taskId) {
    if (hasUncapturedDetailEdits()) return;
    const current = currentDetailTask();
    if (current && !detailFieldsMatchTask(current)) renderTaskDetail(current);
    $("#task-detail-save-status").textContent = tr("autoSaved");
  }
}

/** Sends every unsaved draft at once, without waiting for a save that is still running. */
function sendDraftsBeforeClose() {
  for (const [taskId, draft] of detailDrafts) {
    const task = tasks.find((item) => item.id === taskId && item.status === "active");
    if (!task || !Object.keys(draft.changes).length) continue;
    api.saveLongTask({ ...task, ...draft.saving, ...draft.changes }).catch(() => {});
  }
}

function saveDetailEdits() {
  const task = currentDetailTask();
  if (!task || detailEditorSnapshot?.taskId !== task.id) return;
  const fields = readDetailFields();
  if (!fields.title) {
    $("#task-detail-save-status").textContent = tr("taskNameRequired");
    return;
  }
  const reminderError = validateDetailReminder(fields.reminder, task);
  $("#task-detail-reminder-error").textContent = reminderError;
  if (reminderError) return;
  const changes = Object.fromEntries(Object.entries(fields).filter(([field, value]) => (
    !detailFieldEqual(field, value, detailEditorSnapshot.fields[field])
  )));
  if (!Object.keys(changes).length) return;
  detailEditorSnapshot = { taskId: task.id, fields };
  const draft = detailDrafts.get(task.id) || { changes: {}, saving: null, timer: null };
  Object.assign(draft.changes, changes);
  detailDrafts.set(task.id, draft);
  const { title, notes, reminder } = { ...task, ...draft.saving, ...draft.changes };
  Object.assign(task, { title, notes, reminder, updatedAt: Date.now() });
  $("#task-detail-reminder-summary").textContent = detailReminderSummary(reminder);
  $("#task-detail-save-status").textContent = tr("autoSaving");
  clearTimeout(draft.timer);
  draft.timer = setTimeout(() => flushDetailSave(task.id), 500);
}

function render() {
  const resolved = LongTaskUtils.resolveLongTaskView(viewState, tasks);
  viewState = resolved.mode === "detail"
    ? { mode: resolved.mode, quadrant: resolved.quadrant, taskId: resolved.taskId, returnMode: resolved.returnMode }
    : { mode: resolved.mode, quadrant: resolved.quadrant, taskId: resolved.taskId };
  setVisibleView(viewState.mode);
  if (viewState.mode === "board") renderBoard();
  else if (viewState.mode === "quadrant") renderQuadrantList();
  else renderTaskDetail(resolved.task);
}

/** Shows the open view in the new language. Fields of an open task stay as they are, also when unsaved. */
function refreshLanguage() {
  refreshUndoLanguage();
  hideTaskMenu();
  renderDetailReminderFields();
  const task = viewState.mode === "detail" ? currentDetailTask() : null;
  if (!task) return render();
  renderDetailLabels(task);
  // A draft that is waiting or being saved writes its own status when it is done.
  if (hasUncapturedDetailEdits()) saveDetailEdits();
  else if ($("#task-detail-save-status").textContent && !detailDrafts.has(task.id)) $("#task-detail-save-status").textContent = tr("autoSaved");
}
window.addEventListener("deepstudy:language-changed", refreshLanguage);

async function reload() {
  try {
    const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error("加载超时")), 5000));
    tasks = await Promise.race([api.listLongTasks(), timeout]);
    if (!Array.isArray(tasks)) tasks = [];
  } catch (error) {
    console.error("长期任务加载失败:", error);
    tasks = [];
  }
  render();
}

$("#quadrant-back").addEventListener("click", navigateBack);
$("#task-detail-back").addEventListener("click", navigateBack);
function newTaskDefaults() {
  return LongTaskUtils.newTaskDefaultsForView(viewState);
}
$("#task-detail-title").addEventListener("input", saveDetailEdits);
$("#task-detail-reminder-kind").addEventListener("change", () => { renderDetailReminderFields(); saveDetailEdits(); });
$("#task-detail-reminder-at").addEventListener("change", () => { renderDetailReminderFields(); saveDetailEdits(); });
$("#task-detail-reminder-clock").addEventListener("change", () => { renderDetailReminderFields(); saveDetailEdits(); });
$("#task-detail-reminder-weekdays").addEventListener("change", () => { renderDetailReminderFields(); saveDetailEdits(); });
$("#task-detail-menu").addEventListener("click", (event) => {
  event.stopPropagation();
  const task = tasks.find((item) => item.id === viewState.taskId);
  if (!task) return;
  const rect = event.currentTarget.getBoundingClientRect();
  showTaskMenu(task, rect.right - 160, rect.bottom + 6);
});
$("#task-detail-check").addEventListener("change", async (event) => {
  // The event forgets its element while the completion is being saved.
  const check = event.currentTarget;
  check.disabled = true;
  const task = currentDetailTask();
  try {
    await api.completeLongTask(viewState.taskId);
    if (task) showLongUndo(task);
  }
  catch (error) { check.checked = false; check.disabled = false; alert(error.message); }
});

window.addEventListener("beforeunload", sendDraftsBeforeClose);

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" && !(event.altKey && event.key === "ArrowLeft")) return;
  if (isTaskMenuOpen()) { event.preventDefault(); hideTaskMenu(); return; }
  if (!$("#long-task-modal").hidden) { event.preventDefault(); hideForm(); return; }
  if (!$("#long-ai-settings-modal").hidden) { event.preventDefault(); LongAiSettings.close(); return; }
  if (!$("#long-ai-panel").hidden) { event.preventDefault(); $("#long-ai-panel").hidden = true; return; }
  if (viewState.mode !== "board") { event.preventDefault(); navigateBack(); }
});

api.onLongTasksChanged((next) => {
  // Validation can temporarily prevent an input from entering the save queue.
  // Keep that input just as we keep a queued draft when another device updates.
  const uncapturedEdits = hasUncapturedDetailEdits();
  tasks = next.map((task) => {
    const draft = detailDrafts.get(task.id);
    return draft ? { ...task, ...draft.saving, ...draft.changes } : task;
  });
  if (viewState.mode === "detail" && currentDetailTask()) {
    if (uncapturedEdits || detailDrafts.has(viewState.taskId)) return;
    if (isDetailEditorFocused() && detailFieldsMatchTask(currentDetailTask())) return;
  }
  render();
}); api.acknowledgeReminders(); reload();
