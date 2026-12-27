/** Custom white noise channels. */
function registerNoiseIpc({ ipcMain, noise }) {
  ipcMain.handle("noise:list", () => noise.list());
  ipcMain.handle("noise:add", (_event, payload) => noise.add(payload));
  ipcMain.handle("noise:read", (_event, id) => noise.read(id));
  ipcMain.handle("noise:delete", (_event, id) => noise.remove(id));
}

module.exports = { registerNoiseIpc };
