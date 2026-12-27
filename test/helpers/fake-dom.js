// A small DOM for running the renderer scripts inside `node --test`, without extra
// dependencies. It covers what renderer/index.html uses and has no layout or painting.
const VOID_TAGS = new Set(["area", "br", "col", "hr", "img", "input", "link", "meta", "source"]);
const RAW_TEXT_TAGS = new Set(["script", "style", "textarea", "title"]);
const BOOLEAN_ATTRIBUTES = ["hidden", "disabled", "checked", "multiple", "readOnly", "loop"];
const STRING_ATTRIBUTES = ["id", "title", "type", "min", "max", "placeholder", "alt", "src", "name", "label", "preload"];
const ENTITIES = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": "\u00a0" };

const decode = (text) => text.replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (entity) => ENTITIES[entity]);
const encode = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const camel = (name) => name.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
const kebab = (name) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

class FakeEvent {
  constructor(type, init = {}) {
    Object.assign(this, { bubbles: false, cancelable: false, detail: null, ...init, type });
    this.defaultPrevented = false;
    this.stopped = false;
  }
  preventDefault() { this.defaultPrevented = true; }
  stopPropagation() { this.stopped = true; }
}

class FakeEventTarget {
  #listeners = new Map();
  addEventListener(type, listener) {
    const list = this.#listeners.get(type) || [];
    if (!list.includes(listener)) this.#listeners.set(type, [...list, listener]);
  }
  removeEventListener(type, listener) {
    this.#listeners.set(type, (this.#listeners.get(type) || []).filter((item) => item !== listener));
  }
  dispatchEvent(event) {
    event.target ??= this;
    let node = this;
    while (node) {
      event.currentTarget = node;
      for (const listener of node.#listeners.get(event.type) || []) listener.call(node, event);
      if (event.stopped || !event.bubbles) break;
      node = node.parentNode || node.defaultView || null;
    }
    event.currentTarget = null;
    return !event.defaultPrevented;
  }
}

class FakeNode extends FakeEventTarget {
  static ELEMENT_NODE = 1;
  static TEXT_NODE = 3;
  constructor(ownerDocument) {
    super();
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.childNodes = [];
  }
  get children() { return this.childNodes.filter((node) => node instanceof FakeElement); }
  get lastChild() { return this.childNodes.at(-1) || null; }
  get firstChild() { return this.childNodes[0] || null; }
  get parentElement() { return this.parentNode instanceof FakeElement ? this.parentNode : null; }
  get textContent() { return this.childNodes.map((node) => node.textContent).join(""); }
  set textContent(value) { this.replaceChildren(...(value === "" ? [] : [String(value)])); }
  get nextElementSibling() {
    const siblings = this.parentNode?.children || [];
    return siblings[siblings.indexOf(this) + 1] || null;
  }
  get previousElementSibling() {
    const siblings = this.parentNode?.children || [];
    return siblings[siblings.indexOf(this) - 1] || null;
  }
  get isConnected() { return this.ownerDocument.contains(this); }
  #adopt(node) {
    const child = typeof node === "object" ? node : new FakeText(this.ownerDocument, String(node));
    child.remove();
    child.parentNode = this;
    return child;
  }
  append(...nodes) { for (const node of nodes) this.childNodes.push(this.#adopt(node)); }
  appendChild(node) { this.append(node); return node; }
  insertBefore(node, reference) {
    const child = this.#adopt(node);
    const index = reference ? this.childNodes.indexOf(reference) : -1;
    this.childNodes.splice(index < 0 ? this.childNodes.length : index, 0, child);
    return child;
  }
  after(node) {
    const siblings = this.parentNode.childNodes;
    this.parentNode.insertBefore(node, siblings[siblings.indexOf(this) + 1]);
  }
  replaceChildren(...nodes) {
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = [];
    this.append(...nodes);
  }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.childNodes = this.parentNode.childNodes.filter((node) => node !== this);
    this.parentNode = null;
  }
  contains(node) {
    for (let current = node; current; current = current.parentNode) if (current === this) return true;
    return false;
  }
  get descendants() { return this.children.flatMap((child) => [child, ...child.descendants]); }
  querySelectorAll(selector) {
    const matches = compile(selector);
    return this.descendants.filter((element) => matches(element, this));
  }
  querySelector(selector) {
    const matches = compile(selector);
    return findFirst(this, (element) => matches(element, this));
  }
}

function findFirst(node, test) {
  for (const child of node.childNodes) {
    if (!(child instanceof FakeElement)) continue;
    const found = test(child) ? child : findFirst(child, test);
    if (found) return found;
  }
  return null;
}

class FakeText extends FakeNode {
  constructor(ownerDocument, text) { super(ownerDocument); this.data = text; }
  get nodeType() { return FakeNode.TEXT_NODE; }
  get textContent() { return this.data; }
  set textContent(value) { this.data = String(value); }
}

class FakeElement extends FakeNode {
  constructor(ownerDocument, tag) {
    super(ownerDocument);
    this.tagName = tag.toUpperCase();
    this.attributes = new Map();
    this.style = createStyle();
    this.scrollTop = 0;
    this.isContentEditable = false;
    this.dataset = new Proxy({}, {
      get: (_, name) => (typeof name === "string" ? this.getAttribute(`data-${kebab(name)}`) ?? undefined : undefined),
      set: (_, name, value) => { this.setAttribute(`data-${kebab(name)}`, value); return true; },
    });
    if (tag === "audio") Object.assign(this, { paused: true, currentTime: 0, duration: NaN, playbackRate: 1, volume: 1 });
  }
  get nodeType() { return FakeNode.ELEMENT_NODE; }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  removeAttribute(name) { this.attributes.delete(name); }
  hasAttribute(name) { return this.attributes.has(name); }
  get className() { return this.getAttribute("class") || ""; }
  set className(value) { this.setAttribute("class", value); }
  get classList() {
    const names = () => this.className.split(/\s+/).filter(Boolean);
    const write = (list) => { this.className = list.join(" "); };
    const list = {
      contains: (name) => names().includes(name),
      add: (...added) => write([...new Set([...names(), ...added])]),
      remove: (...removed) => write(names().filter((name) => !removed.includes(name))),
      toggle: (name, force = !list.contains(name)) => { list[force ? "add" : "remove"](name); return force; },
    };
    return list;
  }
  get tabIndex() { return Number(this.getAttribute("tabindex") ?? -1); }
  set tabIndex(value) { this.setAttribute("tabindex", value); }
  get draggable() { return this.getAttribute("draggable") === "true"; }
  set draggable(value) { this.setAttribute("draggable", value); }
  get value() {
    if (this.tagName === "SELECT") return this.options.find((option) => option === this.selected)?.value ?? this.options[0]?.value ?? "";
    if (this.typed !== undefined) return this.typed;
    return this.tagName === "TEXTAREA" ? this.textContent : this.getAttribute("value") ?? (this.tagName === "OPTION" ? this.textContent : "");
  }
  set value(value) {
    if (this.tagName === "SELECT") this.selected = this.options.find((option) => option.value === String(value)) || null;
    else if (this.tagName === "OPTION") this.setAttribute("value", value);
    else this.typed = String(value ?? "");
  }
  get options() { return this.querySelectorAll("option"); }
  get innerHTML() { return this.childNodes.map(serialize).join(""); }
  set innerHTML(html) { this.replaceChildren(); parseInto(this, html); }
  matches(selector) { return compile(selector)(this, this.ownerDocument); }
  closest(selector) {
    for (let node = this; node instanceof FakeElement; node = node.parentNode) if (node.matches(selector)) return node;
    return null;
  }
  focus() {
    const previous = this.ownerDocument.focused;
    if (previous === this) return;
    this.ownerDocument.focused = this;
    previous?.dispatchEvent(new FakeEvent("blur", { relatedTarget: this }));
    previous?.dispatchEvent(new FakeEvent("focusout", { bubbles: true, relatedTarget: this }));
  }
  blur() {
    if (this.ownerDocument.focused !== this) return;
    this.ownerDocument.focused = null;
    this.dispatchEvent(new FakeEvent("blur", { relatedTarget: null }));
    this.dispatchEvent(new FakeEvent("focusout", { bubbles: true, relatedTarget: null }));
  }
  select() {}
  scrollIntoView() {}
  /** A user click: disabled controls ignore it, checkboxes toggle, submit buttons submit. */
  click() {
    if (this.disabled) return;
    const checkbox = this.tagName === "INPUT" && this.type === "checkbox";
    if (checkbox) this.checked = !this.checked;
    const event = new FakeEvent("click", { bubbles: true, cancelable: true, button: 0 });
    this.dispatchEvent(event);
    if (event.defaultPrevented) return;
    if (checkbox) this.dispatchEvent(new FakeEvent("change", { bubbles: true }));
    if (this.tagName === "BUTTON" && (this.type || "submit") === "submit") {
      this.closest("form")?.dispatchEvent(new FakeEvent("submit", { bubbles: true, cancelable: true }));
    }
  }
  getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  get offsetParent() { return null; }
  get offsetWidth() { return 0; }
  get scrollHeight() { return 0; }
  play() { this.paused = false; this.plays = (this.plays || 0) + 1; return Promise.resolve(); }
  pause() { this.paused = true; }
}
for (const name of BOOLEAN_ATTRIBUTES) {
  Object.defineProperty(FakeElement.prototype, name, {
    get() { return this.hasAttribute(name.toLowerCase()); },
    set(value) { if (value) this.setAttribute(name.toLowerCase(), ""); else this.removeAttribute(name.toLowerCase()); },
  });
}
for (const name of STRING_ATTRIBUTES) {
  Object.defineProperty(FakeElement.prototype, name, {
    get() { return this.getAttribute(name) ?? ""; },
    set(value) { this.setAttribute(name, value); },
  });
}

class FakeDocument extends FakeNode {
  constructor() {
    super(null);
    this.ownerDocument = this;
    this.focused = null;
    this.visibilityState = "visible";
    this.title = "";
  }
  get activeElement() { return this.focused?.isConnected ? this.focused : this.body; }
  get documentElement() { return this.querySelector("html"); }
  get head() { return this.querySelector("head"); }
  get body() { return this.querySelector("body"); }
  createElement(tag) { return new FakeElement(this, tag); }
  createTextNode(text) { return new FakeText(this, String(text)); }
  getElementById(id) { return findFirst(this, (element) => element.id === id); }
}

function createStyle() {
  const values = {};
  return new Proxy(values, {
    get: (_, name) => {
      if (name === "setProperty") return (key, value) => { values[key] = String(value); };
      if (name === "removeProperty") return (key) => { delete values[key]; };
      return values[name] ?? "";
    },
  });
}

function serialize(node) {
  if (node instanceof FakeText) return encode(node.data);
  const attributes = [...node.attributes].map(([name, value]) => ` ${name}="${encode(value).replaceAll('"', "&quot;")}"`).join("");
  const tag = node.tagName.toLowerCase();
  return VOID_TAGS.has(tag) ? `<${tag}${attributes}>` : `<${tag}${attributes}>${node.innerHTML}</${tag}>`;
}

function parseInto(root, html) {
  const ownerDocument = root.ownerDocument;
  const token = /<!--[\s\S]*?-->|<!doctype[^>]*>|<\/([a-z][\w-]*)\s*>|<([a-z][\w-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*(\/?)>/gi;
  let parent = root;
  let last = 0;
  const addText = (text) => { if (text) parent.append(new FakeText(ownerDocument, decode(text))); };
  for (let match = token.exec(html); match; match = token.exec(html)) {
    addText(html.slice(last, match.index));
    last = token.lastIndex;
    const [, closing, opening, attributes, selfClosing] = match;
    if (closing) {
      let node = parent;
      while (node !== root && node.tagName !== closing.toUpperCase()) node = node.parentNode;
      if (node !== root) parent = node.parentNode;
    } else if (opening) {
      const tag = opening.toLowerCase();
      const element = new FakeElement(ownerDocument, tag);
      for (const [, name, a, b, c] of attributes.matchAll(/([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
        element.setAttribute(name.toLowerCase(), decode(a ?? b ?? c ?? ""));
      }
      parent.append(element);
      if (RAW_TEXT_TAGS.has(tag)) {
        const end = html.toLowerCase().indexOf(`</${tag}`, last);
        element.append(new FakeText(ownerDocument, tag === "textarea" ? decode(html.slice(last, end)) : html.slice(last, end)));
        last = html.indexOf(">", end) + 1;
        token.lastIndex = last;
      } else if (!VOID_TAGS.has(tag) && !selfClosing) parent = element;
    }
  }
  addText(html.slice(last));
  for (const select of root.querySelectorAll("select")) {
    select.selected ??= select.options.find((option) => option.hasAttribute("selected"));
  }
}

const compiled = new Map();
/** Turns a CSS selector into (element, scope) => boolean. Throws on syntax it does not know. */
function compile(selector) {
  if (!compiled.has(selector)) compiled.set(selector, splitOutside(selector, ",").map((part) => compileComplex(part.trim())));
  return (element, scope) => compiled.get(selector).some((matches) => matches(element, scope));
}
function splitOutside(text, separator) {
  const parts = [""];
  let depth = 0;
  for (const char of text) {
    if ("([".includes(char)) depth += 1;
    if (")]".includes(char)) depth -= 1;
    if (char === separator && !depth) parts.push("");
    else parts[parts.length - 1] += char;
  }
  return parts;
}
function compileComplex(selector) {
  const steps = splitOutside(selector.replace(/\s*>\s*/g, " > "), " ").filter(Boolean);
  const chain = [];
  for (const step of steps) {
    if (step === ">") chain.at(-1).child = true;
    else chain.push({ test: compileSimple(step), child: false });
  }
  const matchFrom = (element, index, scope) => {
    if (!chain[index].test(element, scope)) return false;
    if (index === 0) return true;
    for (let node = element.parentElement; node; node = node.parentElement) {
      if (matchFrom(node, index - 1, scope)) return true;
      if (chain[index - 1].child) return false;
    }
    return false;
  };
  return (element, scope) => matchFrom(element, chain.length - 1, scope);
}
function compileSimple(selector) {
  const tests = [];
  let rest = selector;
  const take = (pattern, build) => {
    const match = rest.match(pattern);
    if (!match) return false;
    tests.push(build(match));
    rest = rest.slice(match[0].length);
    return true;
  };
  const siblings = (element) => element.parentNode.children;
  while (rest) {
    const known =
      take(/^\*/, () => () => true) ||
      take(/^[a-z][\w-]*/i, ([tag]) => (element) => element.tagName === tag.toUpperCase()) ||
      take(/^#([\w-]+)/, ([, id]) => (element) => element.id === id) ||
      take(/^\.([\w-]+)/, ([, name]) => (element) => element.classList.contains(name)) ||
      take(/^\[([\w-]+)(?:=["']?([^"'\]]*)["']?)?\]/, ([, name, value]) => (element) =>
        value === undefined ? element.hasAttribute(name) : element.getAttribute(name) === value) ||
      take(/^:not\(([^()]*)\)/, ([, inner]) => (element) => !compile(inner)(element)) ||
      take(/^:has\(((?:[^()]|\([^()]*\))*)\)/, ([, inner]) => (element) => Boolean(element.querySelector(inner))) ||
      take(/^:scope/, () => (element, scope) => element === scope) ||
      take(/^:first-child/, () => (element) => siblings(element)[0] === element) ||
      take(/^:last-child/, () => (element) => siblings(element).at(-1) === element) ||
      take(/^:nth-child\((\d+)\)/, ([, n]) => (element) => siblings(element)[n - 1] === element) ||
      take(/^:first-of-type/, () => (element) => siblings(element).find((node) => node.tagName === element.tagName) === element) ||
      take(/^:last-of-type/, () => (element) => siblings(element).findLast((node) => node.tagName === element.tagName) === element) ||
      take(/^:nth-of-type\((\d+)\)/, ([, n]) => (element) => siblings(element).filter((node) => node.tagName === element.tagName)[n - 1] === element) ||
      take(/^:checked/, () => (element) => element.checked);
    if (!known) throw new Error(`fake-dom does not support the selector "${selector}"`);
  }
  return (element, scope) => tests.every((matches) => matches(element, scope));
}

/** Parses a whole page. */
function createDocument(html) {
  const document = new FakeDocument();
  parseInto(document, html);
  return document;
}

module.exports = { FakeElement, FakeEvent, FakeEventTarget, FakeNode, createDocument };
