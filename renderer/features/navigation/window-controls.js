// Buttons that act on windows: always on top, card view, timer windows and the long-task window with its reminder.

/**
 * Connects the buttons. Does nothing when the page runs outside Electron.
 * @param {object} deps
 * @param {{ refreshView(): void, toggleKind(kind: "stopwatch"|"countdown"): void }} deps.FocusMode
 * @param {{ refreshView(): void }} deps.FocusBall
 * @param {() => string} deps.getActiveMode
 * @param {(mode: string) => void} deps.switchMode
 * @param {(collapsed: boolean) => void} deps.setTabsCollapsed
 */
function setupWindowControls({ FocusMode, FocusBall, getActiveMode, switchMode, setTabsCollapsed }) {
  if (window.electronAPI) {
    $("#always-on-top").addEventListener("change", async () => {
      $("#always-on-top").checked = await window.electronAPI.toggleAlwaysOnTop();
    });
    window.electronAPI.getAlwaysOnTop().then((value) => {
      $("#always-on-top").checked = value;
    });

    $("#auto-minimize").addEventListener("click", (e) => {
      if (e.target.checked) {
        window.electronAPI.autoMinimize().catch(() => {});
      } else {
        // 取消勾选 = 恢复窗口大小
        window.electronAPI.autoRestore().catch(() => {});
      }
    });

    window.electronAPI.onMinimizedChanged((minimized) => {
      document.body.classList.toggle("is-minimized", minimized);
      FocusMode.refreshView();
      FocusBall.refreshView();
      if (minimized) {
        // 休息中进入卡片界面时留在休息页，不打断正在看的计时
        if (getActiveMode() === "habit") switchMode("focus");
        // 卡片界面同时收起模式切换按钮行
        setTabsCollapsed(true);
        // 确保复选框保持勾选，与窗口最小化状态同步
        $("#auto-minimize").checked = true;
      } else {
        $("#auto-minimize").checked = false;
        setTabsCollapsed(false);
      }
    });

    // 卡片界面里是计时方式的选择；完整界面里仍然打开独立窗口
    ["stopwatch", "countdown"].forEach((kind) => {
      $(`#open-${kind}`).addEventListener("click", () => {
        if (document.body.classList.contains("is-minimized")) FocusMode.toggleKind(kind);
        else window.electronAPI.openTimerWindow(kind);
      });
    });
    $("#long-tasks-open").addEventListener("click", async () => {
      $("#long-tasks-open").classList.remove("reminder-alert");
      await window.electronAPI.acknowledgeReminders();
      await window.electronAPI.openLongTasks();
    });
    window.electronAPI.onRemindersDue(() => {
      $("#long-tasks-open").classList.add("reminder-alert");
      playReminderSound();
    });
    window.electronAPI.onRemindersCleared(() => $("#long-tasks-open").classList.remove("reminder-alert"));
  }
}
