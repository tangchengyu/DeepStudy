// Translated text, dates and durations for the main page and the long task page.

/** Local date as YYYY-MM-DD. */
function todayKey(date = new Date()) {
  const d = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return d.toISOString().slice(0, 10);
}

/** Text for a translation key in the current language; {name} placeholders are replaced. */
function tr(key, replacements = {}) {
  let value = window.DeepStudyI18n?.t?.(key) || key;
  Object.entries(replacements).forEach(([name, replacement]) => {
    value = value.replaceAll(`{${name}}`, () => String(replacement));
  });
  return value;
}

/** "zh-CN" or "en-US". */
function currentLocale() {
  return window.DeepStudyI18n?.language?.() || "zh-CN";
}

/** A message from the main process or a sync module in the current language. */
function localizeMessage(message) {
  return window.DeepStudyMessages.translateMessage(message, currentLocale());
}

/** hh:mm:ss, optionally with hundredths. */
function formatClock(ms, hundredths = false) {
  const n = Math.max(0, ms);
  const total = Math.floor(n / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (v) => String(v).padStart(2, "0");
  return hundredths
    ? `${pad(h)}:${pad(m)}:${pad(s)}.${pad(Math.floor((n % 1000) / 10))}`
    : `${pad(h)}:${pad(m)}:${pad(s)}`;
}

/** A duration in words, rounded to minutes. */
function formatMinutes(ms) {
  const minutes = Math.round(ms / 60000);
  if (currentLocale() === "en-US") {
    if (minutes < 60) return `${minutes} min`;
    return `${Math.floor(minutes / 60)} hr ${minutes % 60} min`;
  }
  if (minutes < 60) return `${minutes} 分钟`;
  return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`;
}

/** mm:ss below one hour, hh:mm:ss from one hour. */
function formatFlexibleClock(ms) {
  const value = formatClock(ms);
  return ms >= 3600000 ? value : value.slice(3);
}
