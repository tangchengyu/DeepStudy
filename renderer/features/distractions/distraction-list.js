// Today's distractions, grouped into four quadrants.

/**
 * @param {object} deps
 * @param {{ add(category: string, durationMs: number, start: number, details: object): void }} deps.TimeAudit
 * @returns {{
 *   add(text: string, control: string, interest: string, durationMs?: number, resolved?: boolean): object,
 *   render(): void,
 *   remove(id: string): void,
 * }} add() also books the time as "distraction" in the time audit.
 */
function createDistractionList({ TimeAudit }) {
  const configs = {
    "controllable-interesting": () => [tr("controllableInteresting"), tr("handleAhead")],
    "controllable-boring": () => [tr("controllableBoring"), tr("handleAhead")],
    "uncontrollable-interesting": () => [tr("uncontrollableInteresting"), tr("pauseAndReturn")],
    "uncontrollable-boring": () => [tr("uncontrollableBoring"), tr("setBoundaries")],
  };
  function add(text, control, interest, durationMs = 0, resolved = true) {
    const items = readJSON(KEYS.distractions, []);
    const item = {
      id: createId(),
      text: String(text || "").trim() || tr("unnamedDistraction"),
      control,
      interest,
      quadrant: `${control}-${interest}`,
      durationMs,
      resolved,
      timestamp: Date.now(),
    };
    items.push(item);
    writeJSON(KEYS.distractions, items.slice(-1000));
    TimeAudit.add("distraction", durationMs, item.timestamp - durationMs, {
      distractionId: item.id,
    });
    render();
    return item;
  }
  function remove(id) {
    const items = readJSON(KEYS.distractions, []);
    writeJSON(
      KEYS.distractions,
      items.filter((item) => item.id !== id),
    );
    render();
  }
  function render() {
    const root = $("#distraction-grid");
    root.replaceChildren();
    const items = readJSON(KEYS.distractions, []).filter(
      (x) => todayKey(new Date(x.timestamp)) === todayKey(),
    );
    Object.entries(configs).forEach(([key, copy]) => {
      const [title, advice] = copy();
      const matched = items.filter((x) => x.quadrant === key);
      const details = document.createElement("details");
      details.className = "quadrant";
      details.innerHTML = `<summary><div class="quadrant-head"><span>${title}</span><span class="quadrant-count">${matched.length}</span></div><div class="quadrant-advice">${advice}</div></summary><ul class="quadrant-list">${matched.length ? matched.map((x) => `<li><span>${escapeHTML(x.text)}${x.durationMs ? ` · ${formatMinutes(x.durationMs)}` : ""}</span><button class="distraction-delete" type="button" data-id="${x.id}" title="${tr("deleteDistraction")}">${tr("deleteDistraction")}</button></li>`).join("") : `<li class="subtle">${tr("noRecords")}</li>`}</ul>`;
      root.append(details);
    });
  }
  $("#distraction-grid").addEventListener("click", (event) => {
    const button = event.target.closest(".distraction-delete");
    if (!button) return;
    event.preventDefault();
    remove(button.dataset.id);
  });
  $("#distraction-form").addEventListener("submit", (event) => {
    event.preventDefault();
    add(
      $("#distraction-input").value,
      $("#distraction-control").value,
      $("#distraction-interest").value,
    );
    $("#distraction-input").value = "";
  });
  render();
  return { add, render, remove };
}
