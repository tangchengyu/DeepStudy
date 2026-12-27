// Local Storage access for the main page. The keys and value formats are user data: never change them.

const KEYS = {
  dailyPlan: "mytimer.dailyPlan.v1",
  chat: "mytimer.plannerChat.v1",
  sessions: "mytimer.focusSessions.v1",
  distractions: "mytimer.distractionList.v1",
  tracker: "mytimer.focusTracker.v1",
  audit: "mytimer.timeAudit.v1",
  reflections: "mytimer.dailyReflection.v1",
  gate: "mytimer.gateEntered.v1",
  soulQuotes: "deepstudy.soulQuotes.v1",
  defaultSoulQuotesEnabled: "deepstudy.defaultSoulQuotes.enabled.v1",
};

/**
 * Reads a stored JSON value.
 * @returns {any} The fallback when the key is missing, null or not valid JSON.
 */
function readJSON(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return value ?? fallback;
  } catch {
    return fallback;
  }
}

/** Stores a value as JSON. When it changed, fires "deepstudy:local-data-changed", which starts a sync. */
function writeJSON(key, value) {
  const serialized = JSON.stringify(value);
  if (localStorage.getItem(key) === serialized) return;
  localStorage.setItem(key, serialized);
  window.dispatchEvent(new CustomEvent("deepstudy:local-data-changed", { detail: { key } }));
}

/** Unique id for a new record. */
function createId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
