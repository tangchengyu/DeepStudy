// The note editor of the task details. Every source line is one element that shows Markdown
// until it is edited. Handles the caret, selections across lines, undo, clipboard and dropped images.

/**
 * Connects the editor.
 * @param {object} deps
 * @param {object} deps.api window.electronAPI.
 * @param {ReturnType<typeof createNoteImages>} deps.NoteImages
 * @param {() => { mode: string, taskId: string|null }} deps.getViewState The open view. An image that
 *   arrives after the user left the task is removed again instead of being inserted.
 * @param {() => void} deps.saveDetailEdits Called after every change of the note.
 * @returns {{
 *   renderNotesEditor(notes: string, resetUndo?: boolean): void,
 *   notesEditorValue(): string,
 * }} renderNotesEditor replaces the note; notesEditorValue reads it, including the line being edited.
 */
function createNotesEditor({ api, NoteImages, getViewState, saveDetailEdits }) {
  const { importObsidianImage, hydrateMarkdownImages, cleanupSavedImages } = NoteImages;
  let noteUndoStack = [];

  function renderMarkdownLine(line) {
    const raw = line.dataset.raw || "";
    line.contentEditable = "false";
    line.classList.remove("editing");
    line.style.setProperty("--note-line-indent", `${Math.floor(noteLineIndentColumns(raw) / 2) * 1.6}rem`);
    line.innerHTML = markdownLineToHTML(raw);
    line.style.whiteSpace = "";
    hydrateMarkdownImages(line);
    importObsidianImageLine(line);
  }

  const markdownSelectionState = {
    pointerDown: false,
    dragging: false,
    anchorLine: null,
    anchorIndex: -1,
    anchorOffset: 0,
    focusIndex: -1,
    focusOffset: 0,
    startX: 0,
    startY: 0,
  };

  function markdownLineElements() {
    return $$("#task-detail-notes .markdown-line");
  }

  function markdownLineIndex(line) {
    return markdownLineElements().indexOf(line);
  }

  function clearMarkdownLineSelection() {
    markdownLineElements().forEach((line) => line.classList.remove("selected", "partial-selected"));
    const selection = window.getSelection?.();
    if (selection && !document.activeElement?.closest?.("#task-detail-notes")) selection.removeAllRanges();
    markdownSelectionState.pointerDown = false;
    markdownSelectionState.dragging = false;
    markdownSelectionState.anchorLine = null;
    markdownSelectionState.anchorIndex = -1;
    markdownSelectionState.anchorOffset = 0;
    markdownSelectionState.focusIndex = -1;
    markdownSelectionState.focusOffset = 0;
  }

  function selectedMarkdownLines() {
    return markdownLineElements().filter((line) => line.classList.contains("selected"));
  }

  function markdownTextSelectionRange() {
    if (markdownSelectionState.anchorIndex < 0 || markdownSelectionState.focusIndex < 0) return null;
    const start = {
      line: markdownSelectionState.anchorIndex,
      offset: markdownSelectionState.anchorOffset,
    };
    const end = {
      line: markdownSelectionState.focusIndex,
      offset: markdownSelectionState.focusOffset,
    };
    if (start.line > end.line || (start.line === end.line && start.offset > end.offset)) {
      return { startLine: end.line, startOffset: end.offset, endLine: start.line, endOffset: start.offset };
    }
    return { startLine: start.line, startOffset: start.offset, endLine: end.line, endOffset: end.offset };
  }

  function closestMarkdownLineForSelectionNode(node) {
    const editor = $("#task-detail-notes");
    const element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
    const line = element?.closest?.(".markdown-line");
    return line?.closest("#task-detail-notes") === editor ? line : null;
  }

  function nativeMarkdownTextSelectionRange() {
    const selection = window.getSelection?.();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
    const nativeRange = selection.getRangeAt(0);
    const startLine = closestMarkdownLineForSelectionNode(nativeRange.startContainer);
    const endLine = closestMarkdownLineForSelectionNode(nativeRange.endContainer);
    if (!startLine || !endLine) return null;
    const startLineIndex = markdownLineIndex(startLine);
    const endLineIndex = markdownLineIndex(endLine);
    if (startLineIndex < 0 || endLineIndex < 0) return null;
    const startOffset = rawOffsetForSelectionPoint(startLine, nativeRange.startContainer, nativeRange.startOffset);
    const endOffset = rawOffsetForSelectionPoint(endLine, nativeRange.endContainer, nativeRange.endOffset);
    if (startOffset === null || endOffset === null) return null;
    return { startLine: startLineIndex, startOffset, endLine: endLineIndex, endOffset };
  }

  function currentMarkdownTextSelectionRange() {
    return nativeMarkdownTextSelectionRange() || markdownTextSelectionRange();
  }

  function markdownSelectedLineRange() {
    const textRange = currentMarkdownTextSelectionRange();
    if (textRange) return { start: textRange.startLine, end: textRange.endLine };
    const selected = selectedMarkdownLines();
    if (!selected.length) return null;
    const indices = selected.map(markdownLineIndex).filter((index) => index >= 0);
    if (!indices.length) return null;
    return { start: Math.min(...indices), end: Math.max(...indices) };
  }

  function finishAllMarkdownLineEdits() {
    $$(".markdown-line.editing").forEach(finishMarkdownLineEdit);
  }

  function pushNoteUndoSnapshot() {
    const snapshot = notesEditorValue();
    if (noteUndoStack[noteUndoStack.length - 1] === snapshot) return;
    noteUndoStack.push(snapshot);
    if (noteUndoStack.length > 80) noteUndoStack.shift();
  }

  function restoreNoteSnapshot() {
    const snapshot = noteUndoStack.pop();
    if (snapshot === undefined) return false;
    const lines = String(snapshot || "").split(/\r?\n/);
    setNoteLines(lines, { line: Math.max(0, lines.length - 1), offset: lines.at(-1)?.length || 0 });
    saveDetailEdits();
    return true;
  }

  function setNoteLines(lines, caret) {
    const editor = $("#task-detail-notes");
    clearMarkdownLineSelection();
    editor.replaceChildren(...(Array.isArray(lines) && lines.length ? lines : [""]).map(createMarkdownLine));
    hydrateMarkdownImages(editor);
    const target = markdownLineElements()[Math.max(0, Math.min(markdownLineElements().length - 1, Number(caret?.line) || 0))];
    if (target) startMarkdownLineEdit(target, Number(caret?.offset) || 0);
  }

  function replaceMarkdownSelectionWithText(text) {
    const range = currentMarkdownTextSelectionRange();
    if (!range) return false;
    finishAllMarkdownLineEdits();
    pushNoteUndoSnapshot();
    const result = LongTaskUtils.replaceNoteSelection(markdownLineElements().map((line) => line.dataset.raw || ""), range, text);
    setNoteLines(result.lines, result.caret);
    saveDetailEdits();
    return true;
  }

  function selectedMarkdownText() {
    const selection = window.getSelection?.();
    const nativeRange = nativeMarkdownTextSelectionRange();
    if (nativeRange) return selection.toString();
    const range = markdownTextSelectionRange();
    if (!range) return "";
    return LongTaskUtils.selectedNoteText(markdownLineElements().map((line) => (
      line.classList.contains("editing") ? line.textContent.replace(/\u00a0/g, " ") : line.dataset.raw || ""
    )), range);
  }

  function handleMarkdownClipboardSelection(event, cut = false) {
    if (event.defaultPrevented) return false;
    const text = selectedMarkdownText();
    if (!text) return false;
    event.preventDefault();
    event.clipboardData.setData("text/plain", text);
    if (cut) replaceMarkdownSelectionWithText("");
    return true;
  }

  function mergeMarkdownLineBackward(line) {
    const index = markdownLineIndex(line);
    if (index <= 0) return false;
    const lines = markdownLineElements().map((item) => (
      item.classList.contains("editing") ? item.textContent.replace(/\u00a0/g, " ") : item.dataset.raw || ""
    ));
    pushNoteUndoSnapshot();
    const result = LongTaskUtils.mergeNoteLineBackward(lines, index);
    setNoteLines(result.lines, result.caret);
    saveDetailEdits();
    return true;
  }

  function selectMarkdownLineRange(startIndex, endIndex, focusOffset = 0) {
    const lines = markdownLineElements();
    const start = Math.min(startIndex, endIndex);
    const end = Math.max(startIndex, endIndex);
    markdownSelectionState.anchorIndex = startIndex;
    markdownSelectionState.focusIndex = endIndex;
    markdownSelectionState.focusOffset = focusOffset;
    const range = markdownTextSelectionRange();
    lines.forEach((line, index) => {
      const selected = index >= start && index <= end;
      line.classList.toggle("selected", selected);
      line.classList.toggle("partial-selected", selected && !isMarkdownLineFullySelected(line, index, range));
    });
    syncNativeMarkdownSelection();
  }

  function syncNativeMarkdownSelection() {
    const range = markdownTextSelectionRange();
    const lines = markdownLineElements();
    const startLine = lines[range?.startLine];
    const endLine = lines[range?.endLine];
    if (!range || !startLine || !endLine) return false;
    const selection = window.getSelection();
    const domRange = document.createRange();
    const start = textPositionAtOffset(startLine, displaySelectionOffset(startLine, range.startOffset));
    const end = textPositionAtOffset(endLine, displaySelectionOffset(endLine, range.endOffset));
    domRange.setStart(start.node, start.offset);
    domRange.setEnd(end.node, end.offset);
    selection.removeAllRanges();
    if (!domRange.collapsed) window.getSelection().addRange(domRange);
    return !domRange.collapsed;
  }

  function isMarkdownLineFullySelected(line, index, range) {
    if (!range || index < range.startLine || index > range.endLine) return false;
    const raw = line.classList.contains("editing") ? line.textContent : line.dataset.raw || "";
    if (range.startLine === range.endLine) return range.startOffset <= 0 && range.endOffset >= raw.length;
    if (index === range.startLine) return range.startOffset <= 0;
    if (index === range.endLine) return range.endOffset >= raw.length;
    return true;
  }

  function beginMarkdownLineSelection(line, event) {
    markdownSelectionState.pointerDown = true;
    markdownSelectionState.dragging = false;
    markdownSelectionState.anchorLine = line;
    markdownSelectionState.anchorIndex = markdownLineIndex(line);
    markdownSelectionState.anchorOffset = rawCaretOffsetFromPoint(line, event.clientX, event.clientY);
    markdownSelectionState.focusIndex = markdownSelectionState.anchorIndex;
    markdownSelectionState.focusOffset = markdownSelectionState.anchorOffset;
    markdownSelectionState.startX = event.clientX;
    markdownSelectionState.startY = event.clientY;
  }

  function updateMarkdownLineSelection(x, y) {
    if (!markdownSelectionState.pointerDown || !markdownSelectionState.anchorLine) return;
    const target = noteLineAtPoint(x, y);
    if (!target) return;
    const targetIndex = markdownLineIndex(target);
    const targetOffset = rawCaretOffsetFromPoint(target, x, y);
    const moved = Math.abs(x - markdownSelectionState.startX) > 4
      || Math.abs(y - markdownSelectionState.startY) > 4
      || targetIndex !== markdownSelectionState.anchorIndex;
    if (!moved) return;
    markdownSelectionState.dragging = true;
    selectMarkdownLineRange(markdownSelectionState.anchorIndex, targetIndex, targetOffset);
  }

  function endMarkdownLineSelection(event) {
    if (!markdownSelectionState.pointerDown) return;
    const anchorLine = markdownSelectionState.anchorLine;
    const dragging = markdownSelectionState.dragging;
    markdownSelectionState.pointerDown = false;
    markdownSelectionState.anchorLine = null;
    if (dragging) {
      const selected = selectedMarkdownLines();
      const range = markdownTextSelectionRange();
      markdownSelectionState.dragging = false;
      if (selected.length && range && (range.startLine !== range.endLine || range.startOffset !== range.endOffset)) {
        finishAllMarkdownLineEdits();
        syncNativeMarkdownSelection();
        requestAnimationFrame(syncNativeMarkdownSelection);
      }
      else clearMarkdownLineSelection();
      return;
    }
    clearMarkdownLineSelection();
    if (!anchorLine || anchorLine.classList.contains("editing")) return;
    startMarkdownLineEdit(anchorLine, rawCaretOffsetFromPoint(anchorLine, event.clientX, event.clientY));
  }

  async function importObsidianImageLine(line) {
    const editor = $("#task-detail-notes");
    const taskId = getViewState().taskId;
    const raw = line?.dataset.raw || "";
    const sourcePath = LongTaskUtils.parseObsidianImagePath(raw);
    if (!sourcePath || line.dataset.importingImage === sourcePath) return;
    line.dataset.importingImage = sourcePath;
    try {
      const saved = await importObsidianImage(sourcePath);
      if (!saved?.id) return;
      if (
        getViewState().mode !== "detail"
        || getViewState().taskId !== taskId
        || !line.isConnected
        || line.closest("#task-detail-notes") !== editor
        || line.classList.contains("editing")
        || line.dataset.raw !== raw
      ) {
        await cleanupSavedImages([saved]);
        return;
      }
      line.dataset.raw = `![${tr("pastedImageAlt")}](deepstudy-image://${saved.id})`;
      delete line.dataset.importingImage;
      renderMarkdownLine(line);
      saveDetailEdits();
    } catch {
      if (line.dataset.raw !== raw) return;
      line.innerHTML = `<span class="markdown-image-status markdown-image-error">${escapeHTML(tr("imageImportFailed"))}</span>`;
    }
  }

  function createMarkdownLine(raw = "") {
    const line = document.createElement("div");
    line.className = "markdown-line";
    line.dataset.raw = raw;
    line.tabIndex = 0;
    line.setAttribute("role", "textbox");
    line.setAttribute("aria-multiline", "false");

    line.addEventListener("mousedown", (event) => {
      if (event.button !== 0) return;
      beginMarkdownLineSelection(line, event);
    });
    line.addEventListener("click", (event) => {
      if (line.classList.contains("editing") || markdownSelectionState.dragging || markdownTextSelectionRange() || selectedMarkdownLines().length > 1) return;
      startMarkdownLineEdit(line, rawCaretOffsetFromPoint(line, event.clientX, event.clientY));
    });
    line.addEventListener("dblclick", (event) => {
      event.preventDefault();
      startMarkdownLineEdit(line, line.textContent.length);
    });
    line.addEventListener("keydown", (event) => {
      if (line.classList.contains("editing")) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === "Tab" && selectedMarkdownLines().length > 0) {
        event.preventDefault();
        indentSelectedMarkdownLines(event.shiftKey ? -1 : 1);
        return;
      }
      if (markdownTextSelectionRange()) return;
      if (event.key.length === 1 || event.key === "Backspace" || event.key === "Delete") {
        startMarkdownLineEdit(line);
      }
    });
    line.addEventListener("blur", () => {
      finishMarkdownLineEdit(line);
      saveDetailEdits();
    });

    renderMarkdownLine(line);
    return line;
  }
  function startMarkdownLineEdit(line, pendingCaret) {
    if (line.classList.contains("editing")) return;
    $$(".markdown-line.editing").forEach((item) => {
      if (item !== line) finishMarkdownLineEdit(item);
    });
    clearMarkdownLineSelection();
    line.classList.add("editing");
    line.contentEditable = "true";
    line.spellcheck = false;
    line.style.setProperty("--note-line-indent", "0rem");
    line.textContent = line.dataset.raw || "";
    line.focus();
    requestAnimationFrame(() => placeCaretAt(line, Number.isFinite(Number(pendingCaret)) ? Number(pendingCaret) : line.textContent.length));
  }
  function finishMarkdownLineEdit(line) {
    if (!line?.classList.contains("editing")) return;
    line.dataset.raw = line.textContent.replace(/\u00a0/g, " ");
    renderMarkdownLine(line);
  }
  function moveMarkdownLineByKeyboard(line, direction) {
    const target = direction > 0 ? line.nextElementSibling : line.previousElementSibling;
    if (!target?.classList.contains("markdown-line")) return false;
    target.focus();
    startMarkdownLineEdit(target, caretOffset(line));
    return true;
  }

  function indentMarkdownLine(line, direction) {
    const raw = String(line.dataset.raw || line.textContent || "");
    const next = direction > 0
      ? `  ${raw}`
      : raw.replace(/^(?: {1,2}|\t)/, "");
    if (next === raw) return false;
    line.dataset.raw = next;
    if (line.classList.contains("editing")) {
      line.textContent = next;
      requestAnimationFrame(() => placeCaretAt(line, line.textContent.length));
    }
    else {
      renderMarkdownLine(line);
    }
    return true;
  }

  function indentSelectedMarkdownLines(direction) {
    const range = markdownSelectedLineRange();
    if (!range) return false;
    finishAllMarkdownLineEdits();
    pushNoteUndoSnapshot();
    const lines = LongTaskUtils.indentNoteLines(
      markdownLineElements().map((line) => line.dataset.raw || ""),
      range.start,
      range.end,
      direction,
    );
    setNoteLines(lines, { line: range.start, offset: 0 });
    saveDetailEdits();
    return true;
  }

  function renderNotesEditor(notes, resetUndo = true) {
    const editor = $("#task-detail-notes");
    const lines = String(notes || "").split(/\r?\n/);
    clearMarkdownLineSelection();
    if (resetUndo) noteUndoStack = [];
    editor.replaceChildren(...(lines.length ? lines : [""]).map(createMarkdownLine));
    hydrateMarkdownImages(editor);
  }
  function notesEditorValue() {
    return markdownLineElements().map((line) => (
      line.classList.contains("editing") ? line.textContent : line.dataset.raw || ""
    )).join("\n");
  }
  function splitMarkdownLine(line) {
    const text = line.textContent.replace(/\u00a0/g, " ");
    const offset = caretOffset(line);
    pushNoteUndoSnapshot();
    const [before, after] = LongTaskUtils.splitNoteLineAtOffset(text, offset);
    line.textContent = before;
    line.dataset.raw = before;
    finishMarkdownLineEdit(line);
    const next = createMarkdownLine(after);
    line.after(next);
    startMarkdownLineEdit(next, 0);
    saveDetailEdits();
  }
  function pasteIntoMarkdownLine(line, text) {
    const index = markdownLineIndex(line);
    const lines = markdownLineElements().map((item) => (
      item === line ? item.textContent.replace(/\u00a0/g, " ") : item.dataset.raw || ""
    ));
    const result = LongTaskUtils.insertNoteTextAtLineCaret(lines, index, caretOffset(line), text);
    setNoteLines(result.lines, result.caret);
    saveDetailEdits();
  }
  function lastNoteLine() {
    return $("#task-detail-notes .markdown-line:last-child") || createMarkdownLine("");
  }
  async function insertImageFilesIntoNotes(line, files, offset) {
    const editor = $("#task-detail-notes");
    const taskId = getViewState().taskId;
    const target = line || $("#task-detail-notes .markdown-line:last-child") || createMarkdownLine("");
    const text = target.classList.contains("editing") ? target.textContent : target.dataset.raw || "";
    const insertionOffset = Math.min(text.length, Math.max(0, Number(offset ?? text.length) || 0));
    const imageFiles = Array.from(files || []).filter(isSupportedImageFile);
    if (!imageFiles.length) return;
    if (imageFiles.some((file) => file.size > MAX_IMAGE_BYTES)) throw new Error(tr("imageImportFailed"));
    finishMarkdownLineEdit(target);
    const saveResults = await Promise.allSettled(imageFiles.map(async (file) => {
      const saved = await api.saveLongTaskImage({
        buffer: await file.arrayBuffer(),
        type: file.type,
        name: file.name,
      });
      if (!saved?.id) throw new Error(tr("imageSaveFailed"));
      return saved;
    }));
    const savedImages = saveResults
      .filter((result) => result.status === "fulfilled")
      .map((result) => result.value);
    const failedSave = saveResults.find((result) => result.status === "rejected");
    if (failedSave) {
      await cleanupSavedImages(savedImages);
      throw failedSave.reason;
    }
    if (
      getViewState().mode !== "detail"
      || getViewState().taskId !== taskId
      || !target.isConnected
      || target.closest("#task-detail-notes") !== editor
      || target.classList.contains("editing")
      || (target.dataset.raw || "") !== text
    ) {
      await cleanupSavedImages(savedImages);
      return false;
    }
    const imageLines = savedImages.map((saved) => `![${tr("pastedImageAlt")}](deepstudy-image://${saved.id})`);
    if (!target.parentElement) $("#task-detail-notes").append(target);
    const insertedLines = LongTaskUtils.imageInsertionLines(text, insertionOffset, imageLines);
    target.dataset.raw = insertedLines.shift() || "";
    renderMarkdownLine(target);
    let anchor = target;
    insertedLines.forEach((insertedLine) => {
      const next = createMarkdownLine(insertedLine);
      anchor.after(next);
      anchor = next;
    });
    saveDetailEdits();
  }
  function setImageDropState(active) {
    $("#task-detail-notes").classList.toggle("image-drop-active", Boolean(active));
  }
  document.addEventListener("mousemove", (event) => updateMarkdownLineSelection(event.clientX, event.clientY));
  document.addEventListener("mouseup", (event) => endMarkdownLineSelection(event));
  $("#task-detail-notes").addEventListener("click", (event) => {
    const line = event.target.closest(".markdown-line");
    if (line) line.focus();
    else if (!$("#task-detail-notes .markdown-line")) {
      const next = createMarkdownLine("");
      $("#task-detail-notes").append(next);
      startMarkdownLineEdit(next, 0);
    }
  });
  $("#task-detail-notes").addEventListener("input", (event) => {
    const line = event.target.closest(".markdown-line.editing");
    if (line) line.dataset.raw = line.textContent.replace(/\u00a0/g, " ");
    saveDetailEdits();
  });
  $("#task-detail-notes").addEventListener("keydown", (event) => {
    const line = event.target.closest(".markdown-line.editing");
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z" && !event.shiftKey) {
      event.preventDefault();
      restoreNoteSnapshot();
      return;
    }
    const textRange = currentMarkdownTextSelectionRange();
    if (textRange) {
      if (event.key === "Tab") {
        event.preventDefault();
        indentSelectedMarkdownLines(event.shiftKey ? -1 : 1);
        return;
      }
      if (event.key === "Backspace" || event.key === "Delete") {
        event.preventDefault();
        replaceMarkdownSelectionWithText("");
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        replaceMarkdownSelectionWithText("\n");
        return;
      }
      if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        replaceMarkdownSelectionWithText(event.key);
        return;
      }
    }
    if (event.key === "Tab") {
      event.preventDefault();
      if (indentSelectedMarkdownLines(event.shiftKey ? -1 : 1)) return;
      if (line) {
        const index = markdownLineIndex(line);
        finishMarkdownLineEdit(line);
        pushNoteUndoSnapshot();
        const lines = LongTaskUtils.indentNoteLines(
          markdownLineElements().map((item) => item.dataset.raw || ""),
          index,
          index,
          event.shiftKey ? -1 : 1,
        );
        setNoteLines(lines, { line: index, offset: 0 });
        saveDetailEdits();
      }
      return;
    }
    if (!line) return;
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (moveMarkdownLineByKeyboard(line, event.key === "ArrowDown" ? 1 : -1)) {
        event.preventDefault();
      }
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      splitMarkdownLine(line);
      return;
    }
    if (event.key === "Backspace" && caretOffset(line) === 0 && line.previousElementSibling?.classList.contains("markdown-line")) {
      event.preventDefault();
      mergeMarkdownLineBackward(line);
    }
  });
  $("#task-detail-notes").addEventListener("paste", (event) => {
    const line = event.target.closest(".markdown-line.editing");
    const transferFiles = filesFromTransfer(event.clipboardData);
    const imageFiles = imageFilesFromTransfer(event.clipboardData);
    if (imageFiles.length && imageFiles.length === transferFiles.length) {
      event.preventDefault();
      insertImageFilesIntoNotes(line, imageFiles, line ? caretOffset(line) : undefined).catch(() => alert(tr("imageImportFailed")));
      return;
    }
    if (transferHasFiles(event.clipboardData)) {
      event.preventDefault();
      alert(tr("imageImportFailed"));
      return;
    }
    if (currentMarkdownTextSelectionRange()) {
      event.preventDefault();
      replaceMarkdownSelectionWithText(event.clipboardData.getData("text/plain"));
      return;
    }
    if (!line) return;
    event.preventDefault();
    pushNoteUndoSnapshot();
    pasteIntoMarkdownLine(line, event.clipboardData.getData("text/plain"));
  });
  $("#task-detail-notes").addEventListener("copy", (event) => {
    handleMarkdownClipboardSelection(event);
  });
  $("#task-detail-notes").addEventListener("cut", (event) => {
    handleMarkdownClipboardSelection(event, true);
  });
  document.addEventListener("copy", (event) => {
    handleMarkdownClipboardSelection(event);
  });
  document.addEventListener("cut", (event) => {
    handleMarkdownClipboardSelection(event, true);
  });
  $("#task-detail-notes").addEventListener("dragover", (event) => {
    if (!transferHasFiles(event.dataTransfer)) return;
    event.preventDefault();
    setImageDropState(true);
  });
  $("#task-detail-notes").addEventListener("dragleave", (event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) setImageDropState(false);
  });
  $("#task-detail-notes").addEventListener("drop", (event) => {
    if (!transferHasFiles(event.dataTransfer)) return;
    event.preventDefault();
    setImageDropState(false);
    const transferFiles = filesFromTransfer(event.dataTransfer);
    const imageFiles = imageFilesFromTransfer(event.dataTransfer);
    if (!imageFiles.length || imageFiles.length !== transferFiles.length) {
      alert(tr("imageImportFailed"));
      return;
    }
    const activeLine = $("#task-detail-notes .markdown-line.editing");
    const line = activeLine || noteLineAtPoint(event.clientX, event.clientY) || lastNoteLine();
    const offset = line.classList.contains("editing") ? caretOffset(line) : (line.dataset.raw || "").length;
    insertImageFilesIntoNotes(line, imageFiles, offset)
      .catch(() => alert(tr("imageImportFailed")))
      .finally(() => setImageDropState(false));
  });
  return { renderNotesEditor, notesEditorValue };
}
