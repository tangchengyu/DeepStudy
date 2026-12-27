// Page access, quadrant names and reminder text shared by the parts of the long task page.

/** First element matching the selector, or null. */
const $ = (selector) => document.querySelector(selector);

/** All matching elements, as an array. */
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

/** Text made safe for use inside innerHTML. Unlike the main page's version, empty values become "". */
function escapeHTML(value) { const div = document.createElement("div"); div.textContent = String(value || ""); return div.innerHTML; }

/** Default name and color class of each quadrant. */
const QUADRANT_META = {
  "important-urgent": { label: "重要且紧急", className: "q1" },
  "important-not-urgent": { label: "重要不紧急", className: "q2" },
  "urgent-not-important": { label: "不重要但紧急", className: "q3" },
  "not-important-not-urgent": { label: "不重要不紧急", className: "q4" },
};

/** Name of a quadrant in the current language. */
function quadrantLabel(quadrant) {
  const labels = {
    "important-urgent": "importantUrgent",
    "important-not-urgent": "importantNotUrgent",
    "urgent-not-important": "urgentNotImportant",
    "not-important-not-urgent": "notImportantNotUrgent",
  };
  return tr(labels[quadrant] || "") || QUADRANT_META[quadrant]?.label || "";
}

/** A reminder in words, or "" when there is none. */
function reminderLabel(reminder) {
  if (!reminder?.enabled || reminder.kind === "none") return "";
  if (reminder.kind === "once") return `${tr("reminderOnce")} · ${new Intl.DateTimeFormat(currentLocale(), { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(reminder.at))}`;
  if (reminder.kind === "daily") return `${tr("reminderDaily")} · ${reminder.time}`;
  const weekdayFormatter = new Intl.DateTimeFormat(currentLocale(), { weekday: "short", timeZone: "UTC" });
  const weekdays = reminder.weekdays.map((day) => weekdayFormatter.format(new Date(Date.UTC(2026, 7, 2 + day)))).join(currentLocale() === "en-US" ? ", " : "、");
  return `${tr("reminderWeekly")} ${weekdays} · ${reminder.time}`;
}
