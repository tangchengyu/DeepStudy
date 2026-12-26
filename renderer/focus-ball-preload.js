const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("focusBall", {
  press: () => ipcRenderer.send("ball:press"),
  release: () => ipcRenderer.send("ball:release"),
  cancel: () => ipcRenderer.send("ball:cancel"),
  onView: (callback) => ipcRenderer.on("ball:view", (_event, view) => callback(view)),
});
