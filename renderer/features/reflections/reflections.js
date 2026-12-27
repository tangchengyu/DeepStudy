// Daily reflections: editing, history, export and the completed tasks added to them.

/**
 * Connects the reflection card, migrates entries of older versions and adds today's completed tasks.
 * @param {object} deps
 * @param {{ getTasks(): object[] }} deps.DailyPlan
 * @returns {{
 *   syncCompletedTasks(tasks: object[], undoneText?: string): void,
 *   syncCompletedLongTask(task: object): void,
 *   removeCompletedLongTask(task: object): void,
 *   render(): void,
 *   reloadFromStorage(): void,
 * }} syncCompletedTasks() adds the completed tasks to today's reflection. Tasks listed there stay after
 *   they have left the plan; only undoneText, a task that is no longer completed, is taken out.
 *   Completed tasks that the phone wrote as an entry of their own move into the list.
 *   Tasks whose lines the user has reworded or removed (editedTasks of the reflection) are not added again.
 *   Text the user has not saved yet is always kept.
 */
function createReflections({ DailyPlan }) {
  let items = readJSON(KEYS.reflections, []);
  let editingId = null;
  // The entry whose text is in the input box. Without one, the box holds a new text, which is added
  // to today's reflection when it is saved.
  let shownId = null;
  let completedLongReflectionTasks = [];
  // Until the long tasks are known, updating the list of completed tasks would remove them from it.
  let longTasksLoaded = false;
  const undoneTexts = new Set();
  const input = $("#reflection-input");

  const todayEntry = () => items.find((item) => item.date === todayKey() && !item.kind?.startsWith("completed-task"));

  function showTodayEntry() {
    const today = todayEntry();
    shownId = today?.id || null;
    input.value = today?.content || "";
  }

  /** Takes over the new items. Text in the box that is not saved yet stays, and its task list is updated. */
  function replaceItems(next) {
    const contentOf = (id) => items.find((item) => item.id === id)?.content || "";
    const previous = contentOf(shownId);
    items = next;
    if (!shownId) return;
    input.value = PlannerUtils.updateReflectionDraft(input.value, previous, contentOf(shownId));
  }

  function migrateLegacyAutoBlock() {
    const migrated = [];
    items.forEach((item) => {
      if (["completed-task", "completed-task-summary"].includes(item.kind)) {
        migrated.push(item);
        return;
      }
      // Today's list is still being written.
      if (item.date === todayKey()) {
        migrated.push({ ...item, kind: item.kind || "manual" });
        return;
      }
      const block = String(item.content || "").match(
        /【今日已完成任务（自动同步）】\s*([\s\S]*?)\s*【自动同步结束】/,
      );
      if (block) {
        block[1]
          .split("\n")
          .map((line) => line.replace(/^\s*-\s*/, "").trim())
          .filter(Boolean)
          .forEach((text, index) =>
            migrated.push({
              id: `${item.id}-task-${index + 1}`,
              date: item.date,
              content: `已完成：${text}`,
              kind: "completed-task",
              updatedAt: item.updatedAt + index + 1,
            }),
          );
      }
      const content = PlannerUtils.mergeCompletedTasksIntoReflection(
        item.content,
        [],
      );
      if (content)
        migrated.push({ ...item, kind: item.kind || "manual", content });
    });
    items = migrated;
    const completedDates = [
      ...new Set(
        items
          .filter((item) => item.kind?.startsWith("completed-task"))
          .map((item) => item.date),
      ),
    ];
    completedDates.forEach((date) => {
      items = PlannerUtils.syncCompletedTaskEntries(
        items,
        [],
        date,
        Date.now(),
        createId,
      );
    });
  }

  function syncCompletedTasks(tasks, undoneText = "") {
    if (undoneText) undoneTexts.add(undoneText.trim());
    if (!longTasksLoaded) return;
    completedLongReflectionTasks = completedLongReflectionTasks
      .filter((task) => todayKey(new Date(task.completedAt)) === todayKey());
    const current = items.map((item) => (
      item.editedTasks ? { ...item, editedTasks: item.editedTasks.filter((text) => !undoneTexts.has(text)) } : item
    ));
    const todayItems = current.filter((item) => item.date === todayKey());
    const written = todayItems.filter((item) => !isCompletedTask(item));
    const editedTexts = new Set(written.flatMap((item) => item.editedTasks || []));
    const phoneTexts = todayItems
      .filter(isCompletedTask)
      .flatMap((item) => String(item.content || "").split("\n"))
      .map((line) => line.replace(/^已完成[：:]\s*/, "").trim())
      .filter((text) => !editedTexts.has(text));
    const recordedTasks = written
      .flatMap((item) => PlannerUtils.completedTasksInReflection(item.content))
      .concat(phoneTexts)
      .filter((text) => text && !undoneTexts.has(text))
      .map((text, index) => ({ id: `recorded-${index}`, text, done: true, completedAt: index + 1 }));
    undoneTexts.clear();
    const taskSource = [
      ...(Array.isArray(tasks) ? tasks : []),
      ...completedLongReflectionTasks,
    ];
    const next = PlannerUtils.syncCompletedTasksIntoReflection(
      current,
      [...recordedTasks, ...taskSource.filter((task) => !editedTexts.has(String(task.text || "").trim()))],
      todayKey(),
      Date.now(),
      createId,
    );
    if (JSON.stringify(next) === JSON.stringify(items)) return;
    const shown = items.find((item) => item.id === shownId)?.content || "";
    const hasDraft = editingId || (input.value.trim() && input.value !== shown);
    replaceItems(next);
    if (!items.some((item) => item.id === editingId)) editingId = null;
    if (!hasDraft) showTodayEntry();
    writeJSON(KEYS.reflections, items);
    render();
  }

  function rememberCompletedLongTask(task) {
    const sourceId = `long-${task.id}`;
    completedLongReflectionTasks = completedLongReflectionTasks.filter((item) => item.id !== sourceId);
    completedLongReflectionTasks.push({
      id: sourceId,
      text: task.title,
      done: true,
      createdAt: Number(task.createdAt) || Number(task.completedAt) || Date.now(),
      completedAt: Number(task.completedAt) || Date.now(),
    });
  }

  function syncCompletedLongTask(task) {
    if (!task?.id || !task.title) return;
    rememberCompletedLongTask(task);
    syncCompletedTasks(DailyPlan.getTasks());
  }

  /** Finds the long tasks that were completed before this start, then updates today's reflection. */
  async function loadCompletedLongTasks() {
    try {
      const tasks = await window.electronAPI?.listLongTasks();
      (Array.isArray(tasks) ? tasks : [])
        .filter((task) => task.status === "completed" && task.id && task.title && Number(task.completedAt))
        .forEach(rememberCompletedLongTask);
    } catch (error) {
      console.warn("Reading completed long tasks failed:", error);
    }
    migrateLegacyAutoBlock();
    writeJSON(KEYS.reflections, items);
    longTasksLoaded = true;
    syncCompletedTasks(DailyPlan.getTasks());
    render();
  }

  function removeCompletedLongTask(task) {
    if (!task?.id || !task.title) return;
    const sourceId = `long-${task.id}`;
    completedLongReflectionTasks = completedLongReflectionTasks.filter((item) => item.id !== sourceId);
    const completedLine = `已完成：${task.title}`;
    items = items
      .map((item) => {
        if (item.date !== todayKey() || !item.kind?.startsWith("completed-task")) return item;
        if (item.sourceTaskId === sourceId) return null;
        if (Array.isArray(item.sourceTaskIds) && item.sourceTaskIds.includes(sourceId)) {
          const lines = String(item.content || "")
            .split("\n")
            .filter((line) => line.trim() && line.trim() !== completedLine);
          if (!lines.length) return null;
          return {
            ...item,
            content: lines.join("\n"),
            sourceTaskIds: item.sourceTaskIds.filter((id) => id !== sourceId),
            updatedAt: Date.now(),
          };
        }
        return item;
      })
      .filter(Boolean);
    writeJSON(KEYS.reflections, items);
    syncCompletedTasks(DailyPlan.getTasks(), task.title);
    render();
  }
  function reloadFromStorage() {
    const previous = editingId ? items.find((item) => item.id === editingId) : todayEntry();
    const hasDraft = input.value !== (previous?.content || "");
    replaceItems(readJSON(KEYS.reflections, []));
    selectedIds.clear();
    if (!items.some((item) => item.id === editingId)) editingId = null;
    if (!editingId && !hasDraft) showTodayEntry();
    render();
  }

  const selectedIds = new Set();

  function groupItemsByDate() {
    const groups = new Map();
    [...items].sort((a, b) => (
      String(b.date || "").localeCompare(String(a.date || "")) || (b.updatedAt - a.updatedAt)
    )).forEach((item) => {
      if (!groups.has(item.date)) groups.set(item.date, []);
      groups.get(item.date).push(item);
    });
    return groups;
  }

  const isCompletedTask = (item) => Boolean(item?.kind?.startsWith("completed-task"));

  /** Text of an item for reading and editing. Completed tasks are always stored with the Chinese prefix. */
  function shownContent(item) {
    return isCompletedTask(item) ? String(item.content || "").replace(/^已完成：/gm, () => tr("completedPrefix")) : item.content;
  }

  function storedContent(item, text) {
    if (!isCompletedTask(item) || currentLocale() !== "en-US") return text;
    const prefix = tr("completedPrefix").trimEnd();
    return text.split("\n").map((line) => (line.startsWith(prefix) ? `已完成：${line.slice(prefix.length).trimStart()}` : line)).join("\n");
  }

  function render() {
    $("#reflection-count").textContent = `${input.value.length} / 300–500`;
    const root = $("#reflection-list");
    root.replaceChildren();
    if (!items.length) {
      root.innerHTML = `<p class="subtle">${tr("noRecords")}</p>`;
    } else {
      groupItemsByDate().forEach((dayItems, date) => {
        const day = document.createElement("div");
        day.className = "reflection-day";
        const allDaySelected = dayItems.length > 0 && dayItems.every((item) => selectedIds.has(item.id));
        const dayHeader = document.createElement("div");
        dayHeader.className = "reflection-day-header";
        dayHeader.innerHTML = `<label><input type="checkbox" data-date="${escapeHTML(date)}" ${allDaySelected ? "checked" : ""}> ${escapeHTML(date)} · ${tr("recordCount", { count: dayItems.length })}</label>`;
        day.append(dayHeader);
        dayItems.forEach((item) => {
          const entry = document.createElement("div");
          entry.className = `reflection-entry ${item.kind?.startsWith("completed-task") ? "auto-task" : ""}`;
          entry.innerHTML = `<input type="checkbox" data-select-id="${escapeHTML(item.id)}" ${selectedIds.has(item.id) ? "checked" : ""}><p>${escapeHTML(shownContent(item))}</p><div class="reflection-entry-actions"><button class="reflection-action edit" type="button" data-action="edit" data-id="${escapeHTML(item.id)}">${tr("edit")}</button><button class="reflection-action delete" type="button" data-action="delete" data-id="${escapeHTML(item.id)}">${tr("delete")}</button></div>`;
          day.append(entry);
        });
        root.append(day);
      });
    }
    $("#reflection-save").textContent = editingId ? tr("update") : tr("save");
    $("#reflection-cancel").hidden = !editingId;
    $(".reflection-card").classList.toggle("editing", Boolean(editingId));
  }
  input.addEventListener("input", render);
  $("#reflection-save").addEventListener("click", () => {
    const content = input.value.trim();
    if (!content) return;
    const existing = editingId
      ? items.find((item) => item.id === editingId)
      : todayEntry();
    if (existing) {
      const stored = existing.id === shownId
        ? storedContent(existing, content)
        : PlannerUtils.appendToReflection(existing.content, content);
      const editedTasks = PlannerUtils.editedCompletedTasks(existing.editedTasks, existing.content, stored);
      if (existing.editedTasks || editedTasks.length) existing.editedTasks = editedTasks;
      existing.content = stored;
      existing.updatedAt = Date.now();
    } else
      items.push({
        id: createId(),
        date: todayKey(),
        content,
        kind: "manual",
        updatedAt: Date.now(),
      });
    writeJSON(KEYS.reflections, items);
    editingId = null;
    shownId = null;
    input.value = "";
    render();
  });
  $("#reflection-cancel").addEventListener("click", () => {
    editingId = null;
    showTodayEntry();
    render();
  });
  $("#reflection-list").addEventListener("click", (event) => {
    const checkbox = event.target.closest('input[type="checkbox"]') || event.target.closest("label")?.querySelector('input[type="checkbox"]');
    if (checkbox) {
      const date = checkbox.dataset.date;
      if (date) {
        const dayItems = items.filter((item) => item.date === date);
        const allSelected = dayItems.every((item) => selectedIds.has(item.id));
        dayItems.forEach((item) => {
          if (allSelected) selectedIds.delete(item.id);
          else selectedIds.add(item.id);
        });
      } else {
        const id = checkbox.dataset.selectId;
        if (selectedIds.has(id)) selectedIds.delete(id);
        else selectedIds.add(id);
      }
      render();
      return;
    }
    const button = event.target.closest(".reflection-action");
    if (!button) return;
    const item = items.find((entry) => entry.id === button.dataset.id);
    if (!item) return;
    if (button.dataset.action === "edit") {
      editingId = item.id;
      shownId = item.id;
      input.value = shownContent(item);
      input.focus();
      render();
      return;
    }
    if (!confirm(tr("deleteRecordConfirm", { date: item.date }))) return;
    items = items.filter((entry) => entry.id !== item.id);
    selectedIds.delete(item.id);
    if (editingId === item.id) {
      editingId = null;
      input.value = "";
    }
    writeJSON(KEYS.reflections, items);
    render();
  });
  $("#reflection-select-all").addEventListener("click", () => {
    items.forEach((item) => selectedIds.add(item.id));
    render();
  });
  $("#reflection-deselect-all").addEventListener("click", () => {
    selectedIds.clear();
    render();
  });
  $("#reflection-delete-selected").addEventListener("click", () => {
    if (!selectedIds.size) return alert(tr("selectToDelete"));
    if (!confirm(tr("deleteRecordsConfirm", { count: selectedIds.size }))) return;
    items = items.filter((entry) => !selectedIds.has(entry.id));
    if (editingId && selectedIds.has(editingId)) {
      editingId = null;
      input.value = "";
    }
    selectedIds.clear();
    writeJSON(KEYS.reflections, items);
    render();
  });
  const exportLines = (item) => [tr("exportDay", { date: item.date }), shownContent(item), ""];
  $("#reflection-export-selected").addEventListener("click", async () => {
    if (!selectedIds.size) return alert(tr("selectToExport"));
    const selected = items.filter((item) => selectedIds.has(item.id)).sort((a, b) => a.date.localeCompare(b.date));
    const content = [
      tr("exportSelectedTitle"),
      "",
      ...selected.flatMap(exportLines),
    ].join("\r\n");
    if (window.electronAPI)
      await window.electronAPI.saveFile({
        content,
        defaultName: tr("exportSelectedFile", { date: todayKey() }),
      });
  });
  $("#reflection-export").addEventListener("click", async () => {
    const all = [...items].sort((a, b) => a.date.localeCompare(b.date));
    const content = [
      tr("exportAllTitle"),
      "",
      ...all.flatMap(exportLines),
    ].join("\r\n");
    if (window.electronAPI)
      await window.electronAPI.saveFile({
        content,
        defaultName: tr("exportAllFile", { date: todayKey() }),
      });
  });
  loadCompletedLongTasks();
  window.electronAPI?.onLongTaskCompleted(syncCompletedLongTask);
  window.electronAPI?.onLongTaskCompletionUndone?.(removeCompletedLongTask);
  showTodayEntry();
  render();
  return { syncCompletedTasks, syncCompletedLongTask, removeCompletedLongTask, reloadFromStorage, render };
}
