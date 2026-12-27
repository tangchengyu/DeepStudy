// Runs renderer/index.html or renderer/long-tasks.html with its real scripts, in the order the
// page lists them, on a fake DOM, a fake clock and a recording window.electronAPI.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { FakeElement, FakeEvent, FakeEventTarget, FakeNode, createDocument } = require("./fake-dom");
const { addSelection } = require("./fake-selection");

const renderer = path.resolve(__dirname, "..", "..", "renderer");
const DEFAULT_REPLIES = {
  getAppPreferences: () => ({ language: "zh-CN" }),
  getPlannerConfig: () => ({ mode: "api", api: { baseUrl: "https://api.test/v1", model: "test-model" }, apiProfiles: [], activeApiProfileId: "", systemPrompt: "" }),
  getLongTaskAiConfig: () => ({ mode: "api", api: { baseUrl: "https://api.test/v1", model: "test-model" }, apiProfiles: [], activeApiProfileId: "", systemPrompt: "" }),
  getCurrentVersion: () => "0.0.0-test",
  getAlwaysOnTop: () => false,
  listCustomNoise: () => [],
  syncStatus: () => ({ signedIn: false }),
};

function createClock(start) {
  let now = start;
  let nextId = 1;
  const timers = new Map();
  const add = (callback, delay, every) => {
    const id = nextId++;
    timers.set(id, { callback, at: now + Math.max(0, Number(delay) || 0), every, id });
    return id;
  };
  return {
    now: () => now,
    setTimeout: (callback, delay) => add(callback, delay, 0),
    setInterval: (callback, delay) => add(callback, delay, Math.max(1, delay)),
    clear: (id) => { timers.delete(id); },
    /** Moves time forward without running timers, like a computer that was asleep. */
    sleep(ms) { now += ms; },
    /** Runs every timer that falls due, letting promises settle between them. */
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        const due = [...timers.values()].filter((timer) => timer.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0];
        if (!due) break;
        now = Math.max(now, due.at);
        if (due.every) due.at = now + due.every;
        else timers.delete(due.id);
        due.callback();
        await settle();
      }
      now = end;
      await settle();
    },
  };
}

const settle = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };

/**
 * Opens a page.
 * @param {string} file "index.html" or "long-tasks.html".
 * @param {object} [options]
 * @param {Record<string, unknown>} [options.storage] Local Storage content; non-strings are stored as JSON.
 * @param {Record<string, Function>} [options.replies] Results of window.electronAPI calls by method name.
 * @param {number} [options.now] Start time.
 * @param {() => number} [options.random] Replaces Math.random for the page.
 * @param {string} [options.root] Folder of the renderer to run.
 * @param {string[]} [options.missing] electronAPI methods an older preload would not have.
 */
async function openPage(file, { storage = {}, replies = {}, now = new Date(2026, 8, 20, 10, 0, 0).getTime(), random = Math.random, root = renderer, search = "", missing = [] } = {}) {
  const document = createDocument(fs.readFileSync(path.join(root, file), "utf8"));
  const clock = createClock(now);
  const calls = [];
  const listeners = {};
  const errors = [];
  const audio = [];
  const events = [];
  const stored = new Map([["deepstudy.language.v1", "zh-CN"], ["deepstudy.tutorial.seen.v1", "true"]]);
  for (const [key, value] of Object.entries(storage)) stored.set(key, typeof value === "string" ? value : JSON.stringify(value));
  const localStorage = {
    getItem: (key) => stored.get(key) ?? null,
    setItem: (key, value) => { stored.set(key, String(value)); },
    removeItem: (key) => { stored.delete(key); },
    key: (index) => [...stored.keys()][index] ?? null,
    get length() { return stored.size; },
  };
  const electronAPI = new Proxy({}, {
    get: (_, name) => {
      if (typeof name !== "string" || missing.includes(name)) return undefined;
      if (/^on[A-Z]/.test(name)) {
        return (callback) => { (listeners[name] ||= []).push(callback); return () => {}; };
      }
      return (...args) => {
        calls.push([name, ...structuredClone(args)]);
        const reply = replies[name] || DEFAULT_REPLIES[name];
        return name === "updateFocusBall" ? undefined : Promise.resolve().then(() => reply?.(...args));
      };
    },
  });

  const window = new FakeEventTarget();
  document.defaultView = window;
  const dispatch = window.dispatchEvent.bind(window);
  window.dispatchEvent = (event) => { if (event.type.startsWith("deepstudy:")) events.push([event.type, structuredClone(event.detail)]); return dispatch(event); };
  class Oscillator {
    constructor() { this.frequency = { value: 0 }; }
    connect(node) { return node; }
    start() { audio.push(this.frequency.value); }
    stop() {}
  }
  const gain = () => ({ gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} }, connect: (node) => node, disconnect() {} });
  Object.assign(window, {
    window, document, localStorage, electronAPI,
    location: { search, href: `file:///${file}${search}` },
    matchMedia: () => ({ matches: true }),
    innerWidth: 1000, innerHeight: 800,
    addEventListener: window.addEventListener.bind(window),
    removeEventListener: window.removeEventListener.bind(window),
    setTimeout: clock.setTimeout, setInterval: clock.setInterval, clearTimeout: clock.clear, clearInterval: clock.clear,
    requestAnimationFrame: (callback) => clock.setTimeout(() => callback(clock.now()), 16), cancelAnimationFrame: clock.clear,
    performance: { now: () => clock.now() - now },
    getComputedStyle: () => ({ paddingLeft: "0", paddingRight: "0", paddingTop: "0", paddingBottom: "0" }),
    Event: FakeEvent, CustomEvent: FakeEvent, KeyboardEvent: FakeEvent, Node: FakeNode, HTMLElement: FakeElement, Element: FakeElement,
    Option: function Option(text, value) { const option = document.createElement("option"); option.textContent = text; option.value = value; return option; },
    AudioContext: class { constructor() { this.currentTime = 0; this.destination = {}; } createOscillator() { return new Oscillator(); } createGain() { return gain(); } createChannelMerger() { return gain(); } close() {} resume() {} },
    fetch: async (url) => { const text = fs.readFileSync(path.resolve(__dirname, "..", "..", "renderer", url), "utf8"); return { ok: true, json: async () => JSON.parse(text) }; },
    confirm: (message) => { calls.push(["confirm", message]); return replies.confirm ? replies.confirm(message) : true; },
    alert: (message) => { calls.push(["alert", message]); },
    console: { ...console, warn: (...args) => errors.push(args), error: (...args) => errors.push(args) },
    URL, URLSearchParams, Blob, structuredClone, TextEncoder, TextDecoder, crypto,
    queueMicrotask, navigator: { platform: "Win32", language: "zh-CN" },
  });
  addSelection(window, document);
  const context = vm.createContext(window);
  window.globalThis = window;
  vm.runInContext(`{
    const RealDate = Date;
    globalThis.Date = class Date extends RealDate {
      constructor(...args) { super(...(args.length ? args : [globalThis.__now()])); }
      static now() { return globalThis.__now(); }
    };
    Math.random = globalThis.__random;
  }`, Object.assign(context, { __now: clock.now, __random: random }));
  const scripts = document.querySelectorAll("script").map((script) => script.src);
  for (const src of scripts) vm.runInContext(fs.readFileSync(path.join(root, src), "utf8"), context, { filename: src });
  await settle();

  const $ = (selector) => {
    const element = document.querySelector(selector);
    if (!element) throw new Error(`No element matches ${selector}`);
    return element;
  };
  const deliver = (name, ...args) => {
    if (!listeners[name]) throw new Error(`Nothing listens to ${name}`);
    for (const listener of listeners[name]) listener(...args);
  };
  return {
    $, $$: (selector) => document.querySelectorAll(selector), document, window, clock, calls, errors, audio, events, scripts, settle,
    text: (selector) => $(selector).textContent.trim().replace(/\s+/g, " "),
    stored: (key) => JSON.parse(stored.get(key) ?? "null"),
    rawStorage: () => Object.fromEntries([...stored].sort()),
    store: (key, value) => stored.set(key, JSON.stringify(value)),
    /** Calls of one electronAPI method, without the method name. */
    callsTo: (name) => calls.filter(([called]) => called === name).map(([, ...args]) => args),
    deliver,
    /** Delivers a main-process event such as "onMinimizedChanged" and waits for its effects. */
    async emit(name, ...args) { deliver(name, ...args); await settle(); },
    /** Dispatches a bubbling event with extra fields, such as clipboardData. */
    async fire(target, type, init = {}) {
      const event = new FakeEvent(type, { bubbles: true, cancelable: true, ...init });
      (typeof target === "string" ? $(target) : target).dispatchEvent(event);
      await settle();
      return event;
    },
    async click(selector) { $(selector).click(); await settle(); },
    async type(selector, value) {
      $(selector).value = value;
      $(selector).dispatchEvent(new FakeEvent("input", { bubbles: true }));
      await settle();
    },
    async choose(selector, value) {
      $(selector).value = value;
      $(selector).dispatchEvent(new FakeEvent("change", { bubbles: true }));
      await settle();
    },
    async submit(selector) { $(selector).dispatchEvent(new FakeEvent("submit", { bubbles: true, cancelable: true })); await settle(); },
    async key(target, init) {
      const event = new FakeEvent("keydown", { bubbles: true, cancelable: true, ...init });
      (typeof target === "string" ? $(target) : target).dispatchEvent(event);
      await settle();
      return event;
    },
    async send(type, detail) { window.dispatchEvent(new FakeEvent(type, { detail })); await settle(); },
    async advance(ms) { await clock.advance(ms); },
  };
}

const openIndexPage = (options) => openPage("index.html", options);

const NO_REMINDER = { kind: "none", at: null, time: "09:00", weekdays: [], enabled: false, lastTriggeredAt: null };
/** A stored long task. */
const longTask = (id, fields = {}) => ({
  id, title: `任务${id}`, notes: "", quadrant: "important-urgent", status: "active", order: 0,
  createdAt: new Date(2026, 8, 1, 12).getTime(), updatedAt: 1, completedAt: null, reminder: NO_REMINDER, ...fields,
});

/**
 * Opens the long task page on a small task store that, like the main process, reports every
 * change to the page before the call that made it returns.
 * @param {object} [options] As for openPage, and:
 * @param {object[]} [options.tasks] Tasks in the store.
 */
async function openLongTasksPage({ tasks = [], replies = {}, ...options } = {}) {
  let stored = structuredClone(tasks);
  let page = null;
  const change = (next) => { stored = next; page.deliver("onLongTasksChanged", structuredClone(stored)); };
  const patch = (id, fields) => change(stored.map((task) => (task.id === id ? { ...task, ...structuredClone(fields) } : task)));
  page = await openPage("long-tasks.html", {
    ...options,
    replies: {
      listLongTasks: () => structuredClone(stored),
      saveLongTask: (task) => {
        if (stored.some(({ id }) => id === task.id)) patch(task.id, task);
        else change([...stored, longTask(`new${stored.length}`, structuredClone({ ...task, id: `new${stored.length}` }))]);
        return structuredClone(stored.find(({ id }) => id === task.id) || stored.at(-1));
      },
      completeLongTask: (id) => patch(id, { status: "completed", completedAt: 5 }),
      undoLongTaskCompletion: (task) => patch(task.id, task),
      deleteLongTask: (id) => change(stored.filter((task) => task.id !== id)),
      reorderLongTasks: (updates) => {
        change(stored.map((task) => ({ ...task, ...updates.find(({ id }) => id === task.id) })));
        return structuredClone(stored);
      },
      setLongTaskDragPayload: () => true,
      ...replies,
    },
  });
  return Object.assign(page, { storedTasks: () => structuredClone(stored), receive: async (next) => { change(structuredClone(next)); await page.settle(); } });
}

module.exports = { longTask, openIndexPage, openLongTasksPage };
