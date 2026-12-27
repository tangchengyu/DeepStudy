// The welcome page and the focus / rest / habit pages.

/**
 * Connects the navigation and shows the welcome page.
 * @param {object} deps
 * @param {{ render(): void }} deps.TimeAudit Redrawn whenever the habit page opens.
 * @param {{ log(state: string): void }} deps.FocusTracker
 * @param {{ fitGateQuote(): void }} deps.SoulQuotes
 * @returns {{
 *   getActiveMode(): "focus"|"rest"|"habit",
 *   switchMode(mode: "focus"|"rest"|"habit"): void,
 *   setGateVisible(visible: boolean): void,
 *   setTabsCollapsed(collapsed: boolean): void,
 * }}
 */
function createModeNavigation({ TimeAudit, FocusTracker, SoulQuotes }) {
  let activeMode = "focus";
  function switchMode(mode) {
    activeMode = mode;
    $$(".mode-tab").forEach((x) =>
      x.classList.toggle("active", x.dataset.mode === mode),
    );
    $$(".mode-panel").forEach((x) =>
      x.classList.toggle("active", x.id === `${mode}-mode`),
    );
    if (mode === "habit") TimeAudit.render();
  }

  function setGateVisible(visible) {
    $("#gate-view").hidden = !visible;
    $("#mode-shell").hidden = visible;
    $("#app-settings-open").hidden = !visible;
    if ($("#tutorial-open")) $("#tutorial-open").hidden = !visible;
  }

  $$(".mode-tab").forEach((button) =>
    button.addEventListener("click", () => switchMode(button.dataset.mode)),
  );
  $("#enter-gate").addEventListener("click", () => {
    writeJSON(KEYS.gate, { date: todayKey(), entered: true });
    setGateVisible(false);
    FocusTracker.log("gate-entered");
  });
  // 始终从封面主界面开始，只有点击"进入注意力空间"才进入功能主界面
  setGateVisible(true);
  $("#back-to-gate").addEventListener("click", () => {
    writeJSON(KEYS.gate, {});
    setGateVisible(true);
    SoulQuotes.fitGateQuote();
  });

  // Collapse/expand mode tabs — can be triggered programmatically or by click
  function setTabsCollapsed(collapsed) {
    const header = document.querySelector(".mode-sticky-header");
    const btn = $("#collapse-tabs");
    if (!header) return;
    header.classList.toggle("collapsed", collapsed);
    btn.textContent = collapsed ? "▸" : "▾";
    btn.title = collapsed ? tr("expand") : tr("collapse");
  }
  $("#collapse-tabs").addEventListener("click", () => {
    const header = document.querySelector(".mode-sticky-header");
    if (!header) return;
    const nowCollapsed = !header.classList.contains("collapsed");
    setTabsCollapsed(nowCollapsed);
  });
  return { getActiveMode: () => activeMode, switchMode, setGateVisible, setTabsCollapsed };
}
