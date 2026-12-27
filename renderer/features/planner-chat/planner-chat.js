// The AI conversation that fills today's plan.

/**
 * Connects the conversation panel. A failed request is shown as a message in the conversation.
 * @param {object} deps
 * @param {{ available: boolean, chatWithPlanner(payload: object): Promise<{ content: string }> }} deps.PlannerBridge
 * @param {{ getTasks(): object[], addTasks(items: string[], options: object): object[] }} deps.DailyPlan
 */
function createPlannerChat({ PlannerBridge, DailyPlan }) {
  let state = readJSON(KEYS.chat, { date: todayKey(), messages: [] });
  if (state.date !== todayKey()) {
    state = { date: todayKey(), messages: [], priorityFillApplied: false };
  } else if (typeof state.priorityFillApplied !== "boolean") {
    // Existing installations may not have this flag. Any saved conversation
    // means today's first planner conversation has already happened.
    state.priorityFillApplied = state.messages.length > 0;
  }
  let busy = false;
  function save() {
    writeJSON(KEYS.chat, state);
  }
  function render() {
    const root = $("#planner-messages");
    root.replaceChildren();
    state.messages.forEach((m) => {
      const node = document.createElement("div");
      node.className = `chat-message ${m.role}`;
      node.textContent = m.content;
      root.append(node);
    });
    root.scrollTop = root.scrollHeight;
  }
  function setOpen(open) {
    $("#planner-chat").hidden = !open;
    $("#chat-toggle").classList.toggle("active", open);
    $("#chat-toggle").setAttribute("aria-pressed", String(open));
    if (open) $("#planner-input").focus();
  }
  function parseItems(content) {
    return PlannerUtils.parsePlanItems(content);
  }
  $("#chat-toggle").addEventListener("click", () =>
    setOpen($("#planner-chat").hidden),
  );
  $("#chat-close").addEventListener("click", () => setOpen(false));
  $("#chat-new").addEventListener("click", () => {
    if (busy) return;
    state.messages = [];
    save();
    render();
    requestAnimationFrame(() => {
      $("#planner-input").disabled = false;
      $("#planner-input").focus();
    });
  });
  $("#planner-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const input = $("#planner-input");
    const message = input.value.trim();
    if (!message || busy || !PlannerBridge.available) return;
    if (state.date !== todayKey()) state = { date: todayKey(), messages: [], priorityFillApplied: false };
    const history = PlannerUtils.sanitizeChatHistory(state.messages);
    busy = true;
    $("#planner-send").disabled = true;
    $("#chat-new").disabled = true;
    state.messages.push({ role: "user", content: message });
    input.value = "";
    render();
    try {
      const reply = await PlannerBridge.chatWithPlanner({
        message,
        date: todayKey(),
        history,
      });
      const content = String(reply.content || "")
        .replace(/<think>[\s\S]*?<\/think>/gi, "")
        .trim();
      state.messages.push({ role: "assistant", content });
      const rawPlanItems = parseItems(content);
      const planItems = PlannerUtils.completePriorityItems(
        rawPlanItems.length ? rawPlanItems : PlannerUtils.fallbackPlanItemsFromText(message),
        {
          fillPriorityGaps: !state.priorityFillApplied,
          existingTasks: DailyPlan.getTasks(),
        },
      );
      state.priorityFillApplied = true;
      const added = DailyPlan.addTasks(planItems, { confirmSimilar: true, limitPriority: true });
      if (added.length)
        state.messages.push({
          role: "system",
          content: tr("addPlanResult", { count: added.length }),
        });
    } catch (error) {
      state.messages.push({
        role: "system",
        content: tr("aiUnavailable", { message: error.message }),
      });
    } finally {
      busy = false;
      $("#planner-send").disabled = false;
      $("#chat-new").disabled = false;
      save();
      render();
    }
  });
  render();
  return {};
}
