const fs = require("fs");
const { cleanString } = require("../clean-string");

/**
 * Lets the user save text to a file of their choice.
 * @param {{ dialog: Electron.Dialog, getMainWindow: () => Electron.BrowserWindow|undefined, translate: (text: string) => string }} options
 */
function createTextFileExport({ dialog, getMainWindow, translate }) {
  /**
   * @param {{ content?: string, defaultName?: string }} payload
   * @returns {Promise<{ canceled: boolean, filePath?: string }>}
   * @throws {Error} when the chosen file cannot be written
   */
  async function save(payload = {}) {
    const content = typeof payload.content === "string" ? payload.content : "";
    const defaultName = cleanString(payload.defaultName, translate("专注力反思.txt"));
    const result = await dialog.showSaveDialog(getMainWindow(), {
      title: translate("导出每日反思"),
      defaultPath: defaultName,
      filters: [{ name: "Text", extensions: ["txt"] }],
    });
    if (result.canceled || !result.filePath) return { canceled: true };

    fs.writeFileSync(result.filePath, content, "utf8");
    return { canceled: false, filePath: result.filePath };
  }

  return { save };
}

module.exports = { createTextFileExport };
