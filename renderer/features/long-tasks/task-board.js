// The board with four quadrants and the list of one quadrant: task cards, dragging and the task menu.

/**
 * Adds the hidden task menu to the page and connects the lists.
 * @param {object} deps
 * @param {object} deps.api window.electronAPI.
 * @param {() => object[]} deps.getTasks
 * @param {(tasks: object[]) => void} deps.setTasks Receives the tasks as stored after a card was dropped.
 * @param {() => { quadrant: string|null }} deps.getViewState
 * @param {(view: object) => void} deps.showView Opens a quadrant or the details of a task.
 * @param {() => void} deps.render Redraws the open view.
 * @param {(task: object) => void} deps.showLongUndo
 * @returns {{
 *   renderBoard(): void,
 *   renderQuadrantList(): void,
 *   showTaskMenu(task: object, x: number, y: number): void,
 *   hideTaskMenu(): void,
 *   isTaskMenuOpen(): boolean,
 * }} Errors of the main process are shown in an alert; a failed reorder is only logged and redraws the old order.
 */
function createTaskBoard({ api, getTasks, setTasks, getViewState, showView, render, showLongUndo }) {
  let suppressTaskOpenUntil = 0;
  function openQuadrant(quadrant) {
    if (!LongTaskUtils.QUADRANTS.includes(quadrant)) return;
    showView({ mode: "quadrant", quadrant, taskId: null });
  }

  function openTaskDetail(taskId) {
    if (Date.now() < suppressTaskOpenUntil) return;
    const task = getTasks().find((item) => item.id === taskId && item.status === "active");
    if (!task) return;
    hideTaskMenu();
    showView({ mode: "detail", quadrant: task.quadrant, taskId, returnMode: "quadrant" });
  }
  function taskCard(task) {
    const card = document.createElement("article");
    card.className = `long-task-card ${QUADRANT_META[task.quadrant]?.className || ""}`; card.tabIndex = 0; card.dataset.id = task.id;
    card.innerHTML = `<div class="long-task-drag-zone" draggable="true" title="${tr("dragLongTask")}" aria-label="${tr("dragLongTask")}"><label class="long-task-check" title="${tr("markDone")}"><input type="checkbox" aria-label="${tr("markDone")}"></label><span class="long-task-drag-grip" aria-hidden="true"></span></div><div class="long-card-main"><header><button class="long-task-title-button" type="button" tabindex="-1">${escapeHTML(task.title)}</button>${task.notes ? `<span class="task-note-indicator" title="${tr("containsNotes")}" aria-label="${tr("containsNotes")}">▤</span>` : ""}</header>${task.notes ? `<p>${escapeHTML(task.notes)}</p>` : ""}${reminderLabel(task.reminder) ? `<span class="task-reminder">${escapeHTML(reminderLabel(task.reminder))}</span>` : ""}</div>`;
    card.addEventListener("click", (event) => {
      if (event.target.closest(".long-task-check") || event.target.closest(".long-task-drag-zone")) return;
      openTaskDetail(task.id);
    });
    card.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      if (event.target.closest(".long-task-check") || event.target.closest(".long-task-drag-zone")) return;
      event.preventDefault();
      openTaskDetail(task.id);
    });
    card.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      showTaskMenu(task, event.clientX, event.clientY);
    });
    const check = card.querySelector(".long-task-check input");
    check.addEventListener("pointerdown", (event) => event.stopPropagation());
    check.addEventListener("click", async (event) => {
      event.stopPropagation();
      check.disabled = true;
      try {
        await api.completeLongTask(task.id);
        showLongUndo(task);
      } catch (error) {
        check.checked = false;
        check.disabled = false;
        alert(error.message);
      }
    });
    const dragZone = card.querySelector(".long-task-drag-zone");
    dragZone.addEventListener("dragstart", (event) => {
      hideTaskMenu();
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", task.id);
      event.dataTransfer.setData("application/x-deepstudy-long-task", JSON.stringify({ id: task.id, title: task.title }));
      api.setLongTaskDragPayload?.({ id: task.id, title: task.title }).catch(() => {});
      card.classList.add("dragging");
    });
    dragZone.addEventListener("dragend", () => {
      suppressTaskOpenUntil = Date.now() + 180;
      card.classList.remove("dragging");
      clearDragPlaceholder();
    });
    return card;
  }
  const dragPlaceholder = document.createElement("div");
  dragPlaceholder.className = "long-task-card-placeholder";
  function placeholderTargetId(list) {
    if (dragPlaceholder.parentElement !== list) return "";
    return dragPlaceholder.nextElementSibling?.dataset.id || "";
  }
  function clearDragPlaceholder() {
    dragPlaceholder.remove();
    $$(".quadrant-list").forEach((list) => list.classList.remove("drag-over"));
  }
  const taskMenu = document.createElement("div");
  taskMenu.className = "long-task-menu";
  taskMenu.hidden = true;
  document.body.append(taskMenu);
  function hideTaskMenu() {
    taskMenu.hidden = true;
  }
  function showTaskMenu(task, x, y) {
    taskMenu.replaceChildren();
    [
      ["copy-today", tr("copyToToday")],
      ["delete", tr("delete")],
    ].forEach(([action, label]) => {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.action = action;
      button.textContent = label;
      if (action === "delete") button.className = "danger";
      taskMenu.append(button);
    });
    taskMenu.dataset.id = task.id;
    taskMenu.style.left = `${Math.min(x, window.innerWidth - 180)}px`;
    taskMenu.style.top = `${Math.min(y, window.innerHeight - 120)}px`;
    taskMenu.hidden = false;
  }
  async function copyTaskToToday(task) {
    await api.addTaskToDailyPlan({ title: task.title });
  }
  function updateDragPlaceholder(list, event) {
    const cards = [...list.querySelectorAll(".long-task-card:not(.dragging)")];
    let index = cards.length;
    for (let i = 0; i < cards.length; i++) {
      const rect = cards[i].getBoundingClientRect();
      if (event.clientY < rect.top + rect.height / 2) {
        index = i;
        break;
      }
    }
    if (index < cards.length) list.insertBefore(dragPlaceholder, cards[index]);
    else list.append(dragPlaceholder);
  }
  function renderBoard() {
    LongTaskUtils.QUADRANTS.forEach((quadrant) => {
      const quadrantTasks = LongTaskUtils.activeTasksForQuadrant(getTasks(), quadrant);
      const list = $(`[data-list="${quadrant}"]`);
      list.replaceChildren(...quadrantTasks.map(taskCard));
      $(`[data-quadrant-count="${quadrant}"]`).textContent = String(quadrantTasks.length);
    });
  }

  function renderQuadrantList() {
    const quadrantTasks = LongTaskUtils.activeTasksForQuadrant(getTasks(), getViewState().quadrant);
    $("#quadrant-view-title").textContent = quadrantLabel(getViewState().quadrant);
    $("#quadrant-view-count").textContent = String(quadrantTasks.length);
    $("#quadrant-view-list").replaceChildren(...quadrantTasks.map(taskCard));
  }
  $$('[data-open-quadrant]').forEach((button) => button.addEventListener("click", () => openQuadrant(button.dataset.openQuadrant)));
  taskMenu.addEventListener("click", async (event) => {
    const button = event.target.closest("button[data-action]");
    if (!button) return;
    const task = getTasks().find((item) => item.id === taskMenu.dataset.id);
    hideTaskMenu();
    if (!task) return;
    if (button.dataset.action === "copy-today") {
      try {
        await copyTaskToToday(task);
      } catch (error) {
        alert(error.message);
      }
    }
    if (button.dataset.action === "delete" && confirm(tr("deleteTaskConfirm", { title: task.title }))) await api.deleteLongTask(task.id);
  });
  document.addEventListener("click", hideTaskMenu);
  $$(".quadrant-list").forEach((list) => {
    list.addEventListener("dragover", (event) => {
      event.preventDefault();
      list.classList.add("drag-over");
      updateDragPlaceholder(list, event);
    });
    list.addEventListener("dragleave", (event) => {
      if (!list.contains(event.relatedTarget)) {
        list.classList.remove("drag-over");
        dragPlaceholder.remove();
      }
    });
    list.addEventListener("drop", async (event) => {
      event.preventDefault();
      list.classList.remove("drag-over");
      const taskId = event.dataTransfer.getData("text/plain");
      const task = getTasks().find((item) => item.id === taskId);
      if (!task) {
        dragPlaceholder.remove();
        return;
      }
      const targetQuadrant = list.dataset.list === "active-quadrant" ? getViewState().quadrant : list.dataset.list;
      const beforeId = placeholderTargetId(list);
      dragPlaceholder.remove();
      const activeTasks = getTasks().filter((t) => t.status === "active");
      const others = activeTasks.filter((item) => item.id !== taskId);
      const targetTasks = others.filter((item) => item.quadrant === targetQuadrant).sort((a, b) => (a.order - b.order) || (a.createdAt - b.createdAt));
      const insertIndex = beforeId ? targetTasks.findIndex((item) => item.id === beforeId) : targetTasks.length;
      targetTasks.splice(insertIndex >= 0 ? insertIndex : targetTasks.length, 0, { ...task, quadrant: targetQuadrant });
      const quadrantOrder = ["important-urgent", "important-not-urgent", "urgent-not-important", "not-important-not-urgent"];
      const updates = [];
      quadrantOrder.forEach((quadrant) => {
        const ordered = quadrant === targetQuadrant
          ? targetTasks
          : others.filter((item) => item.quadrant === quadrant).sort((a, b) => (a.order - b.order) || (a.createdAt - b.createdAt));
        ordered.forEach((item, order) => updates.push({ id: item.id, quadrant, order }));
      });
      try {
        setTasks(await api.reorderLongTasks(updates));
      } catch (error) {
        console.error("长期任务排序保存失败:", error);
      }
      render();
    });
  });
  return { renderBoard, renderQuadrantList, showTaskMenu, hideTaskMenu, isTaskMenuOpen: () => !taskMenu.hidden };
}
