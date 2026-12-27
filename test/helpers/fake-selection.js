// Ranges, the text selection and text walking for the fake DOM. Positions are compared by the
// text before them, which is enough for an editor that only selects text.
const { FakeNode } = require("./fake-dom");

const topOf = (node) => { let top = node; while (top.parentNode) top = top.parentNode; return top; };
const textNodes = (node) => (node.nodeType === FakeNode.TEXT_NODE ? [node] : node.childNodes.flatMap(textNodes));

/** Number of characters in the tree before a position. */
function textBefore(node, offset) {
  if (node.nodeType === FakeNode.TEXT_NODE) {
    if (offset > node.data.length) throw new Error("IndexSizeError");
    return textBeforeNode(node) + offset;
  }
  return textBeforeNode(node) + node.childNodes.slice(0, offset).map((child) => child.textContent).join("").length;
}
function textBeforeNode(node) {
  let total = 0;
  for (let current = node; current.parentNode; current = current.parentNode) {
    const siblings = current.parentNode.childNodes;
    total += siblings.slice(0, siblings.indexOf(current)).map((child) => child.textContent).join("").length;
  }
  return total;
}

class FakeRange {
  constructor(document) { this.startContainer = this.endContainer = document; this.startOffset = this.endOffset = 0; }
  #backwards() {
    return topOf(this.startContainer) !== topOf(this.endContainer)
      || textBefore(this.startContainer, this.startOffset) > textBefore(this.endContainer, this.endOffset);
  }
  setStart(node, offset) { this.startContainer = node; this.startOffset = offset; if (this.#backwards()) this.collapse(true); }
  setEnd(node, offset) { this.endContainer = node; this.endOffset = offset; if (this.#backwards()) this.collapse(false); }
  selectNodeContents(node) {
    this.startContainer = this.endContainer = node;
    this.startOffset = 0;
    this.endOffset = node.nodeType === FakeNode.TEXT_NODE ? node.data.length : node.childNodes.length;
  }
  collapse(toStart) {
    if (toStart) { this.endContainer = this.startContainer; this.endOffset = this.startOffset; }
    else { this.startContainer = this.endContainer; this.startOffset = this.endOffset; }
  }
  get collapsed() { return this.startContainer === this.endContainer && this.startOffset === this.endOffset; }
  cloneRange() { return Object.assign(new FakeRange(topOf(this.startContainer)), this); }
  toString() {
    return topOf(this.startContainer).textContent.slice(textBefore(this.startContainer, this.startOffset), textBefore(this.endContainer, this.endOffset));
  }
}

class FakeSelection {
  #range = null;
  get rangeCount() { return this.#range ? 1 : 0; }
  get isCollapsed() { return !this.#range || this.#range.collapsed; }
  get anchorNode() { return this.#range?.startContainer ?? null; }
  get anchorOffset() { return this.#range?.startOffset ?? 0; }
  getRangeAt() { return this.#range; }
  addRange(range) { this.#range ??= range; }
  removeAllRanges() { this.#range = null; }
  toString() { return this.#range?.toString() ?? ""; }
}

/** Adds selection support to a page. */
function addSelection(window, document) {
  const selection = new FakeSelection();
  document.createRange = () => new FakeRange(document);
  document.createTreeWalker = (root) => { const nodes = textNodes(root); return { nextNode: () => nodes.shift() || null }; };
  document.elementFromPoint = () => null;
  window.getSelection = () => selection;
  window.NodeFilter = { SHOW_TEXT: 4 };
}

module.exports = { addSelection };
