const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { mainModule, rendererModule, sliceBetween, wholeLongTaskPage, wholeMainPage } = require("./helpers/source");

const renderer = path.join(__dirname, "..", "renderer");
const html = fs.readFileSync(path.join(renderer, "long-tasks.html"), "utf8");
const css = fs.readFileSync(path.join(renderer, "long-tasks.css"), "utf8");
const longTasksJs = fs.readFileSync(path.join(renderer, "long-tasks.js"), "utf8");
const noteMarkdownJs = rendererModule("features", "long-tasks", "note-markdown.js");
const noteCaretJs = rendererModule("features", "long-tasks", "note-caret.js");
const noteImagesJs = rendererModule("features", "long-tasks", "note-images.js");
const notesEditorJs = rendererModule("features", "long-tasks", "notes-editor.js");
const taskBoardJs = rendererModule("features", "long-tasks", "task-board.js");
const taskFormJs = rendererModule("features", "long-tasks", "task-form.js");
const reflectionsJs = rendererModule("features", "reflections", "reflections.js");
const i18nJs = fs.readFileSync(path.join(renderer, "i18n.js"), "utf8");
const preloadJs = fs.readFileSync(path.join(__dirname, "..", "preload.js"), "utf8");
const longTasksIpcJs = mainModule("ipc", "long-tasks.js");
const tutorialJs = fs.readFileSync(path.join(renderer, "tutorial.js"), "utf8");

test("declares board, quadrant list, and task detail views", () => {
  for (const id of ["quadrant-board-view", "quadrant-list-view", "task-detail-view", "quadrant-view-list", "task-detail-notes"]) {
    assert.match(html, new RegExp(`id=["']${id}["']`));
  }
  assert.equal((html.match(/data-open-quadrant=/g) || []).length, 4);
});

test("keeps task notes safe and readable in the detail view", () => {
  assert.match(html, /id="task-detail-notes" class="task-detail-notes-editor"/);
  assert.doesNotMatch(html, /<textarea id="task-detail-notes"/);
  assert.doesNotMatch(html, /id="task-detail-markdown"/);
  assert.match(html, /支持 Markdown 格式渲染/);
  assert.match(css, /\.task-detail-notes-editor\s*\{[^}]*line-height:\s*1\.72/s);
  assert.match(css, /\.markdown-line\.editing\s*\{/);
  assert.match(notesEditorJs, /markdownLineToHTML/);
  assert.match(notesEditorJs, /startMarkdownLineEdit/);
});

test("stores pasted note images as local app files and hydrates them for display", () => {
  assert.match(html, /img-src 'self' data: blob:/);
  assert.match(preloadJs, /saveLongTaskImage/);
  assert.match(preloadJs, /readLongTaskImage/);
  assert.match(longTasksIpcJs, /long-tasks:save-image/);
  assert.match(longTasksIpcJs, /long-tasks:read-image/);
  assert.match(longTasksIpcJs, /long-tasks:import-image-path/);
  assert.match(preloadJs, /importLongTaskImage/);
  assert.match(notesEditorJs, /deepstudy-image:\/\//);
  assert.match(notesEditorJs, /hydrateMarkdownImages/);
  assert.match(notesEditorJs, /parseObsidianImagePath/);
  assert.match(notesEditorJs, /importObsidianImageLine/);
  assert.doesNotMatch(wholeLongTaskPage(), /readAsDataURL/);
});

test("abandons stale absolute-path image imports and discards their files", () => {
  const handler = sliceBetween(notesEditorJs, "async function importObsidianImageLine", "\n  }\n");
  assert.match(handler, /const taskId = getViewState\(\)\.taskId/);
  assert.match(handler, /getViewState\(\)\.mode !== "detail"/);
  assert.match(handler, /getViewState\(\)\.taskId !== taskId/);
  assert.match(handler, /!line\.isConnected/);
  assert.match(handler, /line\.classList\.contains\("editing"\)/);
  assert.match(handler, /cleanupSavedImages\(\[saved\]\)/);
});

test("captures image insertion state before persistence awaits", () => {
  const handler = sliceBetween(notesEditorJs, "async function insertImageFilesIntoNotes", "\n  }\n");
  const firstAwait = handler.indexOf("await ");
  assert.ok(firstAwait >= 0);
  for (const statement of ["const target =", "const text =", "const insertionOffset ="]) {
    assert.ok(handler.indexOf(statement) >= 0 && handler.indexOf(statement) < firstAwait, `${statement} must precede the first await`);
  }
});

test("freezes the editable image target before persistence begins", () => {
  const handler = sliceBetween(notesEditorJs, "async function insertImageFilesIntoNotes", "\n  }\n");
  const freeze = handler.indexOf("finishMarkdownLineEdit(target)");
  const firstAwait = handler.indexOf("await ");
  assert.ok(freeze >= 0, "the target line must be synchronously frozen");
  assert.ok(freeze < firstAwait, "the target line must be frozen before persistence awaits");
});

test("discards every completed image save when a batch cannot be inserted", () => {
  assert.match(preloadJs, /discardLongTaskImage: \(id\) => ipcRenderer\.invoke\("long-tasks:discard-image", id\)/);
  assert.match(longTasksIpcJs, /ipcMain\.handle\("long-tasks:discard-image"/);
  // test/main-long-tasks.test.js runs this against real files.
  const discardHandler = sliceBetween(mainModule("services", "long-task-service.js"), "function discardImage(id)", "\n  function ");
  assert.match(discardHandler, /images\.fileNameOf\(id\)/);
  assert.match(discardHandler, /repository\.readAll\(\)/);
  assert.match(discardHandler, /longTaskImageIds\(task\.notes\)/);
  assert.match(discardHandler, /if \(referenced\) return false/);
  assert.match(discardHandler, /images\.remove\(id\)/);
  const imageFiles = mainModule("repositories", "long-task-image-repository.js");
  assert.match(sliceBetween(imageFiles, "function fileNameOf(id)", "\n  }"), /safeLongTaskImagePath\(id\)/);
  assert.match(sliceBetween(imageFiles, "function remove(id)", "\n  }"), /fs\.rmSync\(safeLongTaskImagePath\(id\), \{ force: true \}\)/);

  const handler = sliceBetween(notesEditorJs, "async function insertImageFilesIntoNotes", "\n  }\n");
  assert.match(handler, /Promise\.allSettled\(imageFiles\.map/);
  assert.match(handler, /result\.status === "fulfilled"/);
  const cleanup = handler.indexOf("await cleanupSavedImages(savedImages)");
  const failure = handler.indexOf("throw failedSave.reason");
  assert.ok(cleanup >= 0 && cleanup < failure, "successful saves must be discarded before the batch rejects");

  const cleanupHandler = sliceBetween(noteImagesJs, "async function cleanupSavedImages", "\n  }\n");
  assert.match(cleanupHandler, /savedImages\.map/);
  assert.match(cleanupHandler, /api\.discardLongTaskImage\(saved\.id\)/);
  assert.match(cleanupHandler, /Promise\.allSettled/);
});

test("abandons delayed image inserts when the task or target line changes", () => {
  const handler = sliceBetween(notesEditorJs, "async function insertImageFilesIntoNotes", "\n  }\n");
  assert.match(handler, /const taskId = getViewState\(\)\.taskId/);
  assert.match(handler, /getViewState\(\)\.mode !== "detail"/);
  assert.match(handler, /getViewState\(\)\.taskId !== taskId/);
  assert.match(handler, /!target\.isConnected/);
  assert.match(handler, /target\.classList\.contains\("editing"\)/);
  assert.match(handler, /\(target\.dataset\.raw \|\| ""\) !== text/);
  const staleCheck = handler.indexOf('getViewState().mode !== "detail"');
  const mutation = handler.indexOf("target.dataset.raw =");
  assert.ok(staleCheck >= 0 && staleCheck < mutation, "stale imports must stop before mutating the editor");
});

test("rejects oversized image files before reading their bytes", () => {
  const handler = sliceBetween(notesEditorJs, "async function insertImageFilesIntoNotes", "\n  }\n");
  const sizeCheck = handler.indexOf("file.size > MAX_IMAGE_BYTES");
  const readBytes = handler.indexOf("file.arrayBuffer()");
  assert.ok(sizeCheck >= 0 && sizeCheck < readBytes, "file size must be checked before arrayBuffer");
});

test("imports supported clipboard and dropped image files into task notes", () => {
  assert.match(noteImagesJs, /function imageFilesFromTransfer\(transfer\)/);
  assert.match(noteImagesJs, /function isSupportedImageFile\(file\)/);
  assert.match(noteImagesJs, /image\/png/);
  assert.match(noteImagesJs, /image\/jpeg/);
  assert.match(noteImagesJs, /image\/gif/);
  assert.match(noteImagesJs, /image\/webp/);
  assert.match(noteImagesJs, /image\/(?:bmp|x-ms-bmp)/);
  assert.match(noteImagesJs, /png\|jpe\?g\|gif\|webp\|bmp/i);
  assert.match(noteImagesJs, /transfer\?\.files/);
  assert.match(noteImagesJs, /transfer\?\.items/);
  assert.match(noteImagesJs, /item\.kind === "file"/);
  assert.match(notesEditorJs, /async function insertImageFilesIntoNotes\(line, files, offset\)/);
  assert.match(notesEditorJs, /api\.saveLongTaskImage/);
  assert.match(notesEditorJs, /imageFilesFromTransfer\(event\.clipboardData\)/);
  assert.match(notesEditorJs, /imageFilesFromTransfer\(event\.dataTransfer\)/);
  assert.match(notesEditorJs, /insertImageFilesIntoNotes\(line, imageFiles, line \? caretOffset\(line\) : undefined\)/);
  assert.match(notesEditorJs, /event\.preventDefault\(\);\s*\n\s*insertImageFilesIntoNotes\(line, imageFiles/s);
});

test("shows and clears a quadrant-colored image drop state", () => {
  assert.match(noteCaretJs, /function noteLineAtPoint\(x, y\)/);
  assert.match(notesEditorJs, /function setImageDropState\(active\)/);
  assert.match(notesEditorJs, /"dragover"/);
  assert.match(notesEditorJs, /"dragleave"/);
  assert.match(notesEditorJs, /"drop"/);
  assert.match(notesEditorJs, /setImageDropState\(false\)/);
  assert.match(css, /\.task-detail-notes-editor\.image-drop-active\s*\{/);
  assert.match(css, /var\(--detail-color, var\(--accent\)\)/);
});

test("uses an active note caret for drops and reports unsupported files", () => {
  assert.match(noteImagesJs, /function filesFromTransfer\(transfer\)/);
  assert.match(notesEditorJs, /const activeLine = \$\("#task-detail-notes \.markdown-line\.editing"\)/);
  assert.match(notesEditorJs, /const line = activeLine \|\| noteLineAtPoint/);
  assert.match(notesEditorJs, /imageFiles\.length !== transferFiles\.length/);
  assert.match(notesEditorJs, /if \(!imageFiles\.length \|\| imageFiles\.length !== transferFiles\.length\) \{\s*alert\(tr\("imageImportFailed"\)\)/s);
});

test("documents all supported image intake workflows in both tutorial languages", () => {
  assert.match(tutorialJs, /Explorer/);
  assert.match(tutorialJs, /截图/);
  assert.match(tutorialJs, /drag.*Explorer|Explorer.*drag/i);
  assert.match(tutorialJs, /screenshot clipboard paste/i);
  assert.doesNotMatch(tutorialJs, /Obsidian-style absolute local image paths/i);
  assert.doesNotMatch(tutorialJs, /!\[\[C:\\本地路径\\图片\.png\]\]/);
});

test("moves markdown note editing between lines with keyboard arrows", () => {
  assert.match(notesEditorJs, /function moveMarkdownLineByKeyboard\(line, direction\)/);
  assert.match(notesEditorJs, /event\.key === "ArrowUp" \|\| event\.key === "ArrowDown"/);
  assert.match(notesEditorJs, /event\.key === "ArrowDown" \? 1 : -1/);
  assert.match(notesEditorJs, /startMarkdownLineEdit\(target, caretOffset\(line\)\)/);
});

test("supports single-click positioning, drag selection, and Tab indentation for note lines", () => {
  assert.match(noteCaretJs, /function caretOffsetFromPoint\(line, x, y\)/);
  assert.match(notesEditorJs, /function beginMarkdownLineSelection\(line, event\)/);
  assert.match(notesEditorJs, /function updateMarkdownLineSelection\(x, y\)/);
  assert.match(notesEditorJs, /function endMarkdownLineSelection\(event\)/);
  assert.match(notesEditorJs, /function indentSelectedMarkdownLines\(direction\)/);
  assert.match(notesEditorJs, /function indentMarkdownLine\(line, direction\)/);
  assert.match(notesEditorJs, /line\.addEventListener\("mousedown"/);
  assert.match(notesEditorJs, /line\.addEventListener\("click"/);
  assert.match(notesEditorJs, /line\.addEventListener\("dblclick"/);
  assert.match(notesEditorJs, /document\.addEventListener\("mousemove"/);
  assert.match(notesEditorJs, /document\.addEventListener\("mouseup"/);
  assert.match(notesEditorJs, /event\.key === "Tab"/);
  assert.match(notesEditorJs, /event\.key\.toLowerCase\(\) === "z"/);
  assert.match(css, /\.markdown-line\.selected\s*\{/);
  assert.match(notesEditorJs, /--note-line-indent/);
  assert.match(css, /\.markdown-line\s*\{[^}]*var\(--note-line-indent/s);
});

test("starts cross-line note drag selection from the active editing line", () => {
  assert.doesNotMatch(wholeLongTaskPage(), /event\.button !== 0 \|\| line\.classList\.contains\("editing"\)/);
  assert.doesNotMatch(wholeLongTaskPage(), /line\.classList\.contains\("editing"\)\) event\.preventDefault\(\)/);
  assert.match(noteCaretJs, /if \(line\.classList\.contains\("editing"\)\) return caretOffsetFromPoint\(line, x, y\)/);
});

test("renders partial note selections at text precision instead of whole-row highlight", () => {
  assert.match(noteMarkdownJs, /function rawOffsetToDisplayOffset\(raw, rawOffset\)/);
  assert.match(notesEditorJs, /function syncNativeMarkdownSelection\(\)/);
  assert.match(notesEditorJs, /function isMarkdownLineFullySelected\(line, index, range\)/);
  assert.match(notesEditorJs, /line\.classList\.toggle\("partial-selected", selected && !isMarkdownLineFullySelected\(line, index, range\)\)/);
  assert.match(notesEditorJs, /window\.getSelection\(\)\.addRange\(domRange\)/);
  assert.match(notesEditorJs, /finishAllMarkdownLineEdits\(\);\s*syncNativeMarkdownSelection\(\);/s);
  assert.match(css, /\.markdown-line\.selected\.partial-selected\s*\{/);
});

test("supports exact copy and cut for non-editing note selections", () => {
  assert.match(notesEditorJs, /function selectedMarkdownText\(\)/);
  assert.match(notesEditorJs, /function nativeMarkdownTextSelectionRange\(\)/);
  assert.match(notesEditorJs, /addEventListener\("copy"/);
  assert.match(notesEditorJs, /addEventListener\("cut"/);
  assert.match(notesEditorJs, /document\.addEventListener\("copy"/);
  assert.match(notesEditorJs, /document\.addEventListener\("cut"/);
  assert.match(notesEditorJs, /selection\.toString\(\)/);
  assert.match(notesEditorJs, /clipboardData\.setData\("text\/plain", text\)/);
  assert.match(notesEditorJs, /replaceMarkdownSelectionWithText\(""\)/);
});

test("lets the browser create precise native selections inside rendered note paragraphs", () => {
  assert.doesNotMatch(wholeLongTaskPage(), /if \(!line\.classList\.contains\("editing"\)\) event\.preventDefault\(\)/);
  assert.match(notesEditorJs, /line\.addEventListener\("mousedown", \(event\) => \{\s*if \(event\.button !== 0\) return;\s*beginMarkdownLineSelection\(line, event\);/s);
  assert.match(css, /\.task-detail-notes-editor\s*\{[^}]*user-select:\s*text/s);
  assert.match(css, /\.markdown-line\s*\{[^}]*user-select:\s*text/s);
});

test("keeps a dragged note text selection highlighted after mouseup", () => {
  assert.match(notesEditorJs, /line\.classList\.contains\("editing"\) \|\| markdownSelectionState\.dragging \|\| markdownTextSelectionRange\(\) \|\| selectedMarkdownLines\(\)\.length > 1/);
  assert.doesNotMatch(wholeLongTaskPage(), /selected\[0\]\?\.focus\(\)/);
  assert.match(notesEditorJs, /requestAnimationFrame\(syncNativeMarkdownSelection\)/);
});

test("Enter splitting commits only the text before the caret to the current note line", () => {
  assert.match(notesEditorJs, /const \[before, after\] = LongTaskUtils\.splitNoteLineAtOffset\(text, offset\)/);
  assert.match(notesEditorJs, /line\.textContent = before;\s*line\.dataset\.raw = before;\s*finishMarkdownLineEdit\(line\);/s);
});

test("Backspace at the start of a note line merges it into the previous editable block", () => {
  assert.match(notesEditorJs, /function mergeMarkdownLineBackward\(line\)/);
  assert.match(notesEditorJs, /LongTaskUtils\.mergeNoteLineBackward/);
  assert.match(notesEditorJs, /event\.key === "Backspace" && caretOffset\(line\) === 0/);
  assert.match(notesEditorJs, /setNoteLines\(result\.lines, result\.caret\)/);
});

test("completed long tasks stay in reflection when daily tasks resync", () => {
  assert.match(reflectionsJs, /let completedLongReflectionTasks = \[\]/);
  assert.match(reflectionsJs, /completedLongReflectionTasks = completedLongReflectionTasks\.filter\(\(item\) => item\.id !== sourceId\)/);
  assert.match(reflectionsJs, /const taskSource = \[\s*\.\.\.\(Array\.isArray\(tasks\) \? tasks : \[\]\),\s*\.\.\.completedLongReflectionTasks,\s*\]/s);
});

test("edits reminders directly from the long-task detail page", () => {
  for (const id of [
    "task-detail-reminder",
    "task-detail-reminder-summary",
    "task-detail-reminder-kind",
    "task-detail-reminder-once",
    "task-detail-reminder-time",
    "task-detail-reminder-weekdays",
    "task-detail-reminder-error",
  ]) {
    assert.match(html, new RegExp(`id=["']${id}["']`));
  }
  assert.match(longTasksJs, /function readDetailReminder\(/);
  assert.match(longTasksJs, /function validateDetailReminder\(/);
  assert.match(longTasksJs, /function renderDetailReminderFields\(/);
  assert.match(longTasksJs, /Object\.assign\(task, \{ title, notes, reminder,/);
  assert.doesNotMatch(wholeLongTaskPage(), /meta\.push\(`\$\{tr\("reminderPrefix"\)\}/);
  assert.match(i18nJs, /reminderSettings/);
  assert.match(i18nJs, /reminderPastTime/);
  assert.match(i18nJs, /reminderWeekdayRequired/);
  assert.match(css, /\.task-detail-reminder\s*\{/);
  assert.match(tutorialJs, /提醒方式和提醒时间/);
  assert.match(tutorialJs, /reminder type and time/i);
});

test("keeps the new long-task dialog focused on title and two quadrant choices", () => {
  assert.match(html, /class="quadrant-choice-grid"/);
  assert.match(html, /name="long-task-importance"/);
  assert.match(html, /name="long-task-urgency"/);
  assert.doesNotMatch(html, /<textarea id="long-task-notes"/);
  assert.doesNotMatch(html, /<select id="long-task-quadrant"/);
  assert.match(taskFormJs, /function selectedFormQuadrant\(\)/);
  assert.match(taskFormJs, /function setFormQuadrant\(quadrant/);
  assert.match(taskFormJs, /notes:\s*""/);
});

test("limits long-task drag affordance to the colored control area", () => {
  assert.match(taskBoardJs, /long-task-drag-zone/);
  assert.match(taskBoardJs, /card\.addEventListener\("click"/);
  assert.doesNotMatch(wholeLongTaskPage(), /card\.draggable\s*=\s*true/);
  assert.match(css, /\.long-task-drag-zone:hover\s*\{[^}]*cursor:\s*grab/s);
  assert.match(css, /8px 16px 0 currentColor/);
  assert.match(css, /\.long-task-drag-zone\s*\{[^}]*grid-template-rows:\s*20px 24px/s);
  assert.match(css, /\.long-task-check input\s*\{[^}]*margin:\s*0/s);
  assert.match(css, /\.back-button\s*\{[^}]*--back-accent:/s);
  assert.match(css, /\.back-button::before\s*\{/);
  assert.match(css, /\.back-button::after\s*\{/);
});

test("does not show an undo button for daily task completion", () => {
  assert.doesNotMatch(wholeMainPage(), /undo-complete-button/);
  assert.match(rendererModule("features", "daily-plan", "daily-plan.js"), /Reflections\.syncCompletedTasks\(state\.tasks\)/);
});

test("uses the view source for task detail back navigation and new-task defaults", () => {
  assert.match(taskBoardJs, /returnMode:\s*"quadrant"/);
  assert.match(longTasksJs, /LongTaskUtils\.detailReturnView\(viewState\)/);
  assert.match(longTasksJs, /LongTaskUtils\.newTaskDefaultsForView\(viewState\)/);
});
