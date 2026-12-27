/**
 * The tray icon and its menu.
 * @param {{
 *   Tray: typeof Electron.Tray, Menu: typeof Electron.Menu, nativeImage: typeof Electron.nativeImage,
 *   appIcon: object, onOpen: () => void, onOpenLongTasks: () => void, onQuit: () => void,
 * }} options
 */
function createAppTray({ Tray, Menu, nativeImage, appIcon, onOpen, onOpenLongTasks, onQuit }) {
  let tray;

  function trayImage(alerting = false) {
    const icon = appIcon.image(16);
    if (!icon.isEmpty()) return icon;
    const color = alerting ? "%23e8888a" : "%235bb8a0";
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect x="2" y="2" width="28" height="28" rx="8" fill="${color}"/><path d="M9 17l4 4 10-11" fill="none" stroke="white" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    return nativeImage.createFromDataURL(`data:image/svg+xml,${svg}`).resize({ width: 16, height: 16 });
  }

  /** Shows the tray icon. Must run after Electron is ready; later calls do nothing. */
  function create() {
    if (tray) return;
    tray = new Tray(trayImage());
    tray.setToolTip("DeepStudy");
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: "打开 DeepStudy", click: onOpen },
      { label: "长期任务", click: onOpenLongTasks },
      { type: "separator" },
      { label: "退出", click: onQuit },
    ]));
    tray.on("click", onOpen);
  }

  /** Switches between the normal and the reminder icon. */
  function setAlerting(alerting) {
    tray?.setImage(trayImage(alerting));
  }

  return { create, setAlerting };
}

module.exports = { createAppTray };
