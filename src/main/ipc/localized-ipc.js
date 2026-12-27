/**
 * An ipcMain whose handlers reject with messages in the user's language. Services keep one
 * wording for each error, so their own checks on messages do not depend on the language.
 * @param {{ ipcMain: Electron.IpcMain, translate: (message: string) => string }} options
 * @returns {{ handle: Electron.IpcMain["handle"] }}
 */
function createLocalizedIpcMain({ ipcMain, translate }) {
  function rethrow(error) {
    if (typeof error?.message === "string") {
      const message = translate(error.message);
      if (message !== error.message) error.message = message;
    }
    throw error;
  }

  function handle(channel, handler) {
    ipcMain.handle(channel, (...args) => {
      let result;
      try {
        result = handler(...args);
      } catch (error) {
        rethrow(error);
      }
      return typeof result?.then === "function" ? result.then(undefined, rethrow) : result;
    });
  }

  return { handle };
}

module.exports = { createLocalizedIpcMain };
