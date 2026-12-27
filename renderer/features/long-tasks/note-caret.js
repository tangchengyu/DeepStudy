// Finds and sets the caret in note lines. A line that is being edited shows its source;
// any other line shows Markdown, so its positions are converted.

/** Shown-text position under a point of the window; the end of the line when it cannot be found. */
function caretOffsetFromPoint(line, x, y) {
  const doc = line.ownerDocument;
  if (typeof doc.caretPositionFromPoint === "function") {
    const position = doc.caretPositionFromPoint(x, y);
    if (position?.offsetNode && line.contains(position.offsetNode)) {
      const range = document.createRange();
      range.selectNodeContents(line);
      range.setEnd(position.offsetNode, position.offset);
      return range.toString().length;
    }
  }
  if (typeof doc.caretRangeFromPoint === "function") {
    const range = doc.caretRangeFromPoint(x, y);
    if (range) {
      const copy = range.cloneRange();
      copy.selectNodeContents(line);
      copy.setEnd(range.startContainer, range.startOffset);
      return copy.toString().length;
    }
  }
  return line.textContent.length;
}

/** Source position under a point of the window. */
function rawCaretOffsetFromPoint(line, x, y) {
  if (line.classList.contains("editing")) return caretOffsetFromPoint(line, x, y);
  return displayOffsetToRawOffset(line.dataset.raw || "", caretOffsetFromPoint(line, x, y));
}

/** Source position of a DOM position inside the line, or null when it is not inside. */
function rawOffsetForSelectionPoint(line, node, offset) {
  const domRange = document.createRange();
  domRange.selectNodeContents(line);
  try {
    domRange.setEnd(node, offset);
  } catch {
    return null;
  }
  const displayOffset = domRange.toString().length;
  if (line.classList.contains("editing")) {
    return Math.min(line.textContent.length, Math.max(0, displayOffset));
  }
  return displayOffsetToRawOffset(line.dataset.raw || "", displayOffset);
}

/** Text node and offset for a shown-text position. */
function textPositionAtOffset(root, offset) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let remaining = Math.max(0, Number(offset) || 0);
  let node = walker.nextNode();
  let lastText = null;
  while (node) {
    lastText = node;
    if (remaining <= node.textContent.length) return { node, offset: remaining };
    remaining -= node.textContent.length;
    node = walker.nextNode();
  }
  if (lastText) return { node: lastText, offset: lastText.textContent.length };
  return { node: root, offset: root.childNodes.length };
}

/** Shown-text position for a source position. */
function displaySelectionOffset(line, rawOffset) {
  if (line.classList.contains("editing")) return Math.min(line.textContent.length, Math.max(0, Number(rawOffset) || 0));
  return rawOffsetToDisplayOffset(line.dataset.raw || "", rawOffset);
}

/** Puts the caret at a text position of the element. */
function placeCaretAt(element, offset) {
  const selection = window.getSelection();
  const range = document.createRange();
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let remaining = Math.max(0, offset);
  let node = walker.nextNode();
  while (node) {
    if (remaining <= node.textContent.length) {
      range.setStart(node, remaining);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
      return;
    }
    remaining -= node.textContent.length;
    node = walker.nextNode();
  }
  range.selectNodeContents(element);
  range.collapse(false);
  selection.removeAllRanges();
  selection.addRange(range);
}

/** Text position of the caret, measured from the start of the element. */
function caretOffset(element) {
  const selection = window.getSelection();
  if (!selection.rangeCount) return element.textContent.length;
  const range = selection.getRangeAt(0).cloneRange();
  range.selectNodeContents(element);
  range.setEnd(selection.anchorNode, selection.anchorOffset);
  return range.toString().length;
}

/** The note line under a point of the window, or null. */
function noteLineAtPoint(x, y) {
  const line = document.elementFromPoint(x, y)?.closest(".markdown-line");
  return line?.closest("#task-detail-notes") ? line : null;
}
