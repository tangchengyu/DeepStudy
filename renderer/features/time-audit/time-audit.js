// Records how time was spent and draws the time audit on the habit page.

/**
 * Log of what the user did with the timers.
 * @returns {{ log(state: string, details?: object): void }} Keeps the last 500 entries.
 */
function createFocusTracker() {
  function log(state, details = {}) {
    const items = readJSON(KEYS.tracker, []);
    items.push({ id: createId(), state, timestamp: Date.now(), ...details });
    writeJSON(KEYS.tracker, items.slice(-500));
  }
  return { log };
}

/**
 * @returns {{
 *   add(category: "core"|"maintenance"|"rest"|"distraction", durationMs: number, start?: number, details?: object): void,
 *   render(): void,
 * }} add() stores one stretch of time (under a second is dropped, the last 3000 are kept) and redraws.
 */
function createTimeAudit() {
  function add(
    category,
    durationMs,
    start = Date.now() - durationMs,
    details = {},
  ) {
    if (durationMs < 1000) return;
    const items = readJSON(KEYS.audit, []);
    items.push({
      id: createId(),
      category,
      durationMs: Math.round(durationMs),
      start,
      end: start + durationMs,
      ...details,
    });
    writeJSON(KEYS.audit, items.slice(-3000));
    render();
  }
  function scopeBounds(days) {
    const startDay = new Date();
    startDay.setHours(0, 0, 0, 0);
    const start =
      days === 1
        ? startDay.getTime()
        : startDay.getTime() - (days - 1) * 86400000;
    return { start, end: start + days * 86400000 };
  }
  function scoped(days) {
    const { start } = scopeBounds(days);
    const end = Date.now();
    return readJSON(KEYS.audit, [])
      .filter((x) => x.end >= start && x.start <= end)
      .map((x) => {
        const clippedStart = Math.max(start, x.start);
        const clippedEnd = Math.min(end, x.end);
        return {
          ...x,
          start: clippedStart,
          end: clippedEnd,
          durationMs: Math.max(0, clippedEnd - clippedStart),
        };
      })
      .filter((x) => x.durationMs > 0)
      .sort((a, b) => a.start - b.start);
  }
  function aggregate(entries) {
    const sums = { core: 0, maintenance: 0, rest: 0, distraction: 0 };
    entries.forEach((x) => {
      if (sums[x.category] !== undefined) sums[x.category] += x.durationMs;
    });
    return sums;
  }
  function block(title, days, baseline) {
    const entries = scoped(days);
    const bounds = scopeBounds(days);
    const sums = aggregate(entries);
    const used = Object.values(sums).reduce((a, b) => a + b, 0);
    const remaining = Math.max(0, baseline - used);
    const labels = currentLocale() === "en-US"
      ? [
        ["core", "Core Work"],
        ["maintenance", "Maintenance"],
        ["rest", "Active Rest"],
        ["distraction", "Distraction"],
      ]
      : [
        ["core", "核心工作"],
        ["maintenance", "维持工作"],
        ["rest", "主动休息"],
        ["distraction", "分心"],
      ];
    const dateLocale = currentLocale();
    const segments = PlannerUtils.buildTimelineSegments(
      entries,
      bounds.start,
      bounds.end,
    )
      .map(
        (segment) =>
          `<div class="audit-segment ${segment.category}" style="left:${segment.leftPercentage}%;width:${segment.widthPercentage}%" title="${new Intl.DateTimeFormat(dateLocale, { month: days === 1 ? undefined : "numeric", day: days === 1 ? undefined : "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(segment.start))}–${new Intl.DateTimeFormat(dateLocale, { hour: "2-digit", minute: "2-digit" }).format(new Date(segment.end))} · ${formatMinutes(segment.durationMs)}"></div>`,
      )
      .join("");
    const tickCount = days === 1 ? 4 : 7;
    const ticks = Array.from({ length: tickCount + 1 }, (_, index) => {
      const time = bounds.start + ((bounds.end - bounds.start) * index) / tickCount;
      const label =
        days === 1
          ? `${String(index * 6).padStart(2, "0")}:00`
          : new Intl.DateTimeFormat(dateLocale, { month: "numeric", day: "numeric" }).format(new Date(time));
      return `<span style="left:${(index / tickCount) * 100}%">${label}</span>`;
    }).join("");
    const legend =
      labels
        .map(
          ([key, label]) =>
            `<div class="legend-item"><i class="legend-dot audit-segment ${key}"></i>${label}<br><strong>${formatMinutes(sums[key])}</strong></div>`,
        )
        .join("") +
      `<div class="legend-item"><i class="legend-dot"></i>${currentLocale() === "en-US" ? "Remaining" : "剩余"}<br><strong>${formatMinutes(remaining)}</strong></div>`;
    return `<div class="audit-block"><div class="audit-heading"><strong>${title}</strong><span>${currentLocale() === "en-US" ? "Recorded" : "已记录"} ${formatMinutes(used)}</span></div><div class="audit-track" aria-label="${currentLocale() === "en-US" ? "Actual timeline" : "实际时间线"}">${segments}</div><div class="audit-ruler">${ticks}</div><div class="audit-legend">${legend}</div></div>`;
  }
  function render() {
    const root = $("#time-audit");
    if (root)
      root.innerHTML =
        block(currentLocale() === "en-US" ? "Today · 24 Hours" : "今日 · 24 小时", 1, 86400000) +
        block(currentLocale() === "en-US" ? "Last 7 Days · 168 Hours" : "近 7 天 · 168 小时", 7, 604800000);
    const status = $("#audit-refresh-status");
    if (status)
      status.textContent = `${currentLocale() === "en-US" ? "Refreshes every 10 min" : "每 10 分钟刷新"} · ${new Intl.DateTimeFormat(currentLocale(), { hour: "2-digit", minute: "2-digit" }).format(new Date())}`;
  }
  return { add, render };
}
