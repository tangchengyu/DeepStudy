// Today's task list: storage, ordering, drag and drop, and the copy sent to the main process.

/**
 * Creates the plan and connects its controls.
 * @param {object} deps
 * @param {{ syncCompletedTasks(tasks: object[]): void }} deps.Reflections Receives completed tasks.
 * @returns {{
 *   addTasks(items: string|object|Array<string|object>, options?: { confirmSimilar?: boolean, limitPriority?: boolean }): object[],
 *   getTasks(): object[],
 *   reloadFromStorage(): void,
 *   render(): void,
 * }} addTasks() returns only what was added or raised to priority; getTasks() returns copies.
 */
function createDailyPlan({ Reflections }) {
  function readState() {
    const next = readJSON(KEYS.dailyPlan, { date: todayKey(), tasks: [] });
    if (next.date !== todayKey() || !Array.isArray(next.tasks))
      return { date: todayKey(), tasks: [] };
    next.tasks.forEach((task, index) => {
      if (!Number.isFinite(Number(task.order))) task.order = index;
    });
    return next;
  }
  let state = readState();
  let saveTimer = null;
  const save = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      writeJSON(KEYS.dailyPlan, state);
      window.electronAPI?.syncDailyPlan({ date: state.date, tasks: state.tasks }).catch(() => {});
    }, 0);
  };
  save();
  /** Starts an empty plan when the date has changed since the last look, as a restart does. */
  function startNewDay() {
    if (state.date === todayKey()) return false;
    state = { date: todayKey(), tasks: [] };
    save();
    render();
    return true;
  }
  function parse(value) {
    const raw = String(value || "")
      .replace(/^[-*]\s*/, "")
      .replace(/^\d+[.)]\s*/, "")
      .trim();
    const priority = /^\[PRIORITY\]/i.test(raw);
    return {
      text: raw
        .replace(/^\[PRIORITY\]\s*/i, "")
        .replace(/\s+/g, " ")
        .slice(0, 120),
      priority,
    };
  }
  function addTasks(items, options = {}) {
    startNewDay();
    const existing = new Map(state.tasks.map((x) => [x.text.toLowerCase(), x]));
    const limitPriority = options.limitPriority === true;
    let availablePrioritySlots = limitPriority
      ? Math.max(0, 3 - state.tasks.filter((task) => task.priority).length)
      : Infinity;
    let nextOrder = Math.max(-1, ...state.tasks.map((task) => Number(task.order) || 0)) + 1;
    const added = [];
    (Array.isArray(items) ? items : [items]).forEach((item) => {
      const parsed = typeof item === "object" ? item : parse(item);
      if (!parsed.text) return;
      const existingTask = existing.get(parsed.text.toLowerCase());
      if (existingTask) {
        if (
          parsed.priority &&
          !existingTask.priority &&
          (!limitPriority || availablePrioritySlots > 0)
        ) {
          existingTask.priority = true;
          if (limitPriority) availablePrioritySlots -= 1;
          added.push(existingTask);
        }
        return;
      } else if (options.confirmSimilar) {
        const similarTask = PlannerUtils.findSimilarTask(parsed.text, state.tasks);
        if (similarTask) return;
      }
      const priority = Boolean(parsed.priority) && (!limitPriority || availablePrioritySlots > 0);
      if (priority && limitPriority) availablePrioritySlots -= 1;
      const task = {
        id: createId(),
        text: parsed.text,
        priority,
        done: false,
        createdAt: Date.now(),
        order: nextOrder,
      };
      nextOrder += 1;
      state.tasks.push(task);
      existing.set(task.text.toLowerCase(), task);
      added.push(task);
    });
    if (added.length) {
      save();
      render();
    }
    return added;
  }
  function getTasks() {
    startNewDay();
    return state.tasks.map((x) => ({ ...x }));
  }
  function reloadFromStorage() {
    state = readState();
    save();
    render();
  }
  function orderedTasks() {
    return [...state.tasks].sort(
      (a, b) => (Number(a.order) || 0) - (Number(b.order) || 0) || (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0),
    );
  }
  function normalizeOrder() {
    const sorted = orderedTasks();
    const needsUpdate = sorted.some(
      (task, index) => (Number(task.order) || 0) !== index,
    );
    if (!needsUpdate) return;
    state.tasks = sorted.map((task, index) => ({ ...task, order: index }));
  }
  function togglePriority(id) {
    const task = state.tasks.find((item) => item.id === id);
    if (!task) return;
    task.priority = !task.priority;
    save();
    render();
  }
  function moveTaskBefore(taskId, beforeId) {
    if (!taskId || taskId === beforeId) return;
    const ordered = orderedTasks();
    const moving = ordered.find((task) => task.id === taskId);
    if (!moving) return;
    const rest = ordered.filter((task) => task.id !== taskId);
    const index = beforeId ? rest.findIndex((task) => task.id === beforeId) : -1;
    if (index >= 0) rest.splice(index, 0, moving);
    else rest.push(moving);
    state.tasks = rest.map((task, order) => ({ ...task, order }));
    save();
    render();
  }
  function render() {
    $("#plan-date").textContent = new Intl.DateTimeFormat(currentLocale(), {
      month: "long",
      day: "numeric",
      weekday: "long",
    }).format(new Date());
    const list = $("#plan-list");
    list.replaceChildren();
    $("#plan-empty").hidden = state.tasks.length > 0;
    $("#clear-completed").disabled = !state.tasks.some((x) => x.done);
    $("#reset-plan").disabled = !state.tasks.length;
    normalizeOrder();
    orderedTasks()
      .forEach((task) => {
        const li = document.createElement("li");
        li.className = `plan-item${task.priority ? " priority" : ""}${task.done ? " completed" : ""}`;
        li.draggable = true;
        li.dataset.id = task.id;
        li.addEventListener("dragstart", (event) => {
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("application/x-deepstudy-daily-task", task.id);
          li.classList.add("dragging");
        });
        li.addEventListener("dragend", () => {
          li.classList.remove("dragging");
          clearDragPlaceholder();
        });
        li.addEventListener("contextmenu", (event) => {
          event.preventDefault();
          showTaskMenu(task, event.clientX, event.clientY);
        });
        const handle = document.createElement("span");
        handle.className = "task-drag-handle";
        handle.title = tr("dragSort");
        const label = document.createElement("label");
        label.className = "plan-check";
        const check = document.createElement("input");
        check.type = "checkbox";
        check.checked = task.done;
        check.addEventListener("change", () => {
          if (startNewDay()) return;
          task.done = check.checked;
          task.completedAt = check.checked ? Date.now() : null;
          save();
          render();
          Reflections.syncCompletedTasks(state.tasks);
        });
        const span = document.createElement("span");
        if (task.priority) {
          const star = document.createElement("b");
          star.className = "priority-star";
          star.textContent = "⭐";
          span.append(star);
        }
        span.append(document.createTextNode(task.text));
        label.append(check, span);
        const remove = document.createElement("button");
        remove.className = "task-remove";
        remove.type = "button";
        remove.textContent = "×";
        remove.addEventListener("click", () => {
          state.tasks = state.tasks.filter((x) => x.id !== task.id);
          save();
          render();
        });
        li.append(handle, label, remove);
        list.append(li);
      });
  }
  const contextMenu = document.createElement("div");
  contextMenu.className = "task-context-menu";
  contextMenu.hidden = true;
  document.body.append(contextMenu);
  function hideTaskMenu() {
    contextMenu.hidden = true;
  }
  function showTaskMenu(task, x, y) {
    contextMenu.replaceChildren();
    const priority = document.createElement("button");
    priority.type = "button";
    priority.textContent = task.priority ? tr("removePriority") : tr("addPriority");
    priority.addEventListener("click", () => {
      togglePriority(task.id);
      hideTaskMenu();
    });
    contextMenu.append(priority);
    contextMenu.style.left = `${Math.min(x, window.innerWidth - 170)}px`;
    contextMenu.style.top = `${Math.min(y, window.innerHeight - 44)}px`;
    contextMenu.hidden = false;
  }
  function dropTargetId(event) {
    const items = [...$("#plan-list").querySelectorAll(".plan-item:not(.dragging)")];
    const target = items.find((item) => {
      const rect = item.getBoundingClientRect();
      return event.clientY < rect.top + rect.height / 2;
    });
    return target?.dataset.id || "";
  }
  const dragPlaceholder = document.createElement("li");
  dragPlaceholder.className = "plan-item-placeholder";
  function placeholderTargetId() {
    if (dragPlaceholder.parentElement !== $("#plan-list")) return "";
    return dragPlaceholder.nextElementSibling?.dataset.id || "";
  }
  function updateDragPlaceholder(event) {
    const list = $("#plan-list");
    const items = [...list.querySelectorAll(".plan-item:not(.dragging)")];
    let index = items.length;
    for (let i = 0; i < items.length; i++) {
      const rect = items[i].getBoundingClientRect();
      if (event.clientY < rect.top + rect.height / 2) {
        index = i;
        break;
      }
    }
    if (index < items.length) {
      list.insertBefore(dragPlaceholder, items[index]);
    } else {
      list.append(dragPlaceholder);
    }
  }
  function clearDragPlaceholder() {
    dragPlaceholder.remove();
  }
  async function handleLongTaskDrop(event) {
    const types = Array.from(event.dataTransfer.types || []);
    if (
      !types.includes("application/x-deepstudy-long-task") &&
      !types.includes("text/plain")
    ) {
      return false;
    }
    const raw = event.dataTransfer.getData("application/x-deepstudy-long-task");
    let payload = null;
    if (raw) {
      try { payload = JSON.parse(raw); } catch { payload = null; }
    }
    if (!payload?.id) {
      const plain = event.dataTransfer.getData("text/plain");
      if (!/^lt-/.test(String(plain || ""))) return false;
      payload = await window.electronAPI?.getLongTaskDragPayload?.();
    }
    if (!payload?.id || !payload.title) return false;
    event.preventDefault();
    const added = addTasks({ text: payload.title, priority: false }, { confirmSimilar: true });
    if (!added.length) return true;
    await window.electronAPI?.moveLongTaskToDailyPlan({ id: payload.id }).catch((error) => alert(error.message));
    return true;
  }
  $(".plan-list-wrap").addEventListener("dragover", (event) => {
    const types = Array.from(event.dataTransfer.types || []);
    const acceptsDaily = types.includes("application/x-deepstudy-daily-task");
    const acceptsLongTask = types.includes("application/x-deepstudy-long-task");
    const acceptsText = types.includes("text/plain");
    if (!acceptsDaily && !acceptsLongTask && !acceptsText) return;
    event.preventDefault();
    $(".plan-list-wrap").classList.add("drag-over");
    if (acceptsDaily) updateDragPlaceholder(event);
  });
  $(".plan-list-wrap").addEventListener("dragleave", (event) => {
    if (!$(".plan-list-wrap").contains(event.relatedTarget)) {
      $(".plan-list-wrap").classList.remove("drag-over");
      clearDragPlaceholder();
    }
  });
  $(".plan-list-wrap").addEventListener("drop", async (event) => {
    $(".plan-list-wrap").classList.remove("drag-over");
    if (await handleLongTaskDrop(event)) {
      clearDragPlaceholder();
      return;
    }
    const taskId = event.dataTransfer.getData("application/x-deepstudy-daily-task");
    if (taskId) {
      event.preventDefault();
      const beforeId = placeholderTargetId() || dropTargetId(event);
      clearDragPlaceholder();
      moveTaskBefore(taskId, beforeId);
      return;
    }
    clearDragPlaceholder();
  });
  document.addEventListener("click", hideTaskMenu);
  document.addEventListener("keydown", (event) => { if (event.key === "Escape") hideTaskMenu(); });
  function submitQuickTask(event) {
    event.preventDefault();
    const input = $("#plan-input");
    if (addTasks(input.value).length) input.value = "";
  }
  function restoreTextEntryFocus() {
    requestAnimationFrame(() => {
      const planner = $("#planner-chat").hidden ? null : $("#planner-input");
      (planner || $("#plan-input")).focus();
    });
  }
  function confirmReset() {
    const modal = $("#reset-confirm-modal");
    const ok = $("#reset-confirm-ok");
    const cancel = $("#reset-confirm-cancel");
    return new Promise((resolve) => {
      const finish = (confirmed) => {
        modal.hidden = true;
        ok.removeEventListener("click", onOk);
        cancel.removeEventListener("click", onCancel);
        modal.removeEventListener("click", onBackdrop);
        document.removeEventListener("keydown", onKeydown);
        restoreTextEntryFocus();
        resolve(confirmed);
      };
      const onOk = () => finish(true);
      const onCancel = () => finish(false);
      const onBackdrop = (event) => {
        if (event.target === modal) finish(false);
      };
      const onKeydown = (event) => {
        if (event.key === "Escape") finish(false);
        if (event.key === "Enter") finish(true);
      };
      ok.addEventListener("click", onOk);
      cancel.addEventListener("click", onCancel);
      modal.addEventListener("click", onBackdrop);
      document.addEventListener("keydown", onKeydown);
      modal.hidden = false;
      requestAnimationFrame(() => ok.focus());
    });
  }
  $("#plan-add-form").addEventListener("submit", submitQuickTask);
  $("#clear-completed").addEventListener("click", () => {
    state.tasks = state.tasks.filter((x) => !x.done);
    save();
    render();
  });
  $("#reset-plan").addEventListener("click", async () => {
    if (state.tasks.length && await confirmReset()) {
      state.tasks = [];
      save();
      render();
    }
  });
  window.electronAPI?.onDailyPlanReplace((snapshot) => {
    if (!snapshot || snapshot.date !== todayKey() || !Array.isArray(snapshot.tasks)) return;
    state = { date: snapshot.date, tasks: snapshot.tasks };
    save();
    render();
  });
  window.electronAPI?.onDailyPlanAdd((payload) => {
    const added = addTasks(
      { text: payload?.text || payload?.title, priority: Boolean(payload?.priority) },
      { confirmSimilar: true },
    );
    if (added.length) Reflections.syncCompletedTasks(state.tasks);
  });
  window.electronAPI?.syncDailyPlan({ date: state.date, tasks: state.tasks }).catch(() => {});
  render();
  // A timer set for midnight would be late after sleep, so the date is compared regularly.
  setInterval(startNewDay, 30 * 1000);
  return { addTasks, getTasks, reloadFromStorage, render };
}
