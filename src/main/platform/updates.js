const fs = require("fs");
const path = require("path");
const {
  RELEASES_API_URL,
  RELEASES_ATOM_URL,
  releasesFromAtom,
  selectLatestUpdate,
} = require("../../../renderer/update-checker");

const UPDATE_DOWNLOAD_DIR_NAME = "DeepStudy Updates";

function safeUpdateAssetName(assetName) {
  const baseName = path.basename(String(assetName || "DeepStudy-update"));
  return baseName.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_");
}

/**
 * Finds, downloads and opens new releases.
 * @param {{ app: Electron.App, shell: Electron.Shell, fetch: typeof globalThis.fetch, quit: () => void }} options
 */
function createUpdates({ app, shell, fetch, quit }) {
  async function fetchJson(url) {
    const response = await fetch(url, {
      headers: {
        accept: "application/vnd.github+json",
        "user-agent": `DeepStudy/${app.getVersion()} update-checker`,
      },
    });
    if (!response.ok) {
      throw new Error(`检查更新失败：GitHub 返回 HTTP ${response.status}`);
    }
    return response.json();
  }

  async function fetchText(url) {
    const response = await fetch(url, {
      headers: {
        accept: "application/atom+xml,text/xml;q=0.9,text/plain;q=0.8",
        "user-agent": `DeepStudy/${app.getVersion()} update-checker`,
      },
    });
    if (!response.ok) {
      throw new Error(`检查更新失败：GitHub 返回 HTTP ${response.status}`);
    }
    return response.text();
  }

  async function fetchReleasesWithFallback() {
    try {
      return await fetchJson(RELEASES_API_URL);
    } catch (apiError) {
      try {
        const atomText = await fetchText(RELEASES_ATOM_URL);
        const releases = releasesFromAtom(atomText);
        if (releases.length > 0) return releases;
      } catch {
        // Keep the original GitHub API error because it carries the visible HTTP status.
      }
      throw apiError;
    }
  }

  /**
   * Looks for a newer release for this system.
   * @returns {Promise<object>} the result of selectLatestUpdate
   * @throws {Error} with the GitHub status when neither the API nor the public feed answers
   */
  async function check() {
    const releases = await fetchReleasesWithFallback();
    return selectLatestUpdate(releases, {
      currentVersion: app.getVersion(),
      platform: process.platform,
    });
  }

  function updateDownloadDirectory() {
    return path.join(app.getPath("downloads"), UPDATE_DOWNLOAD_DIR_NAME);
  }

  async function downloadUpdateAsset(update) {
    if (!update?.assetUrl || !/^https:\/\//i.test(update.assetUrl)) {
      throw new Error("没有找到适用于当前设备的更新安装包。");
    }
    const response = await fetch(update.assetUrl, {
      headers: { "user-agent": `DeepStudy/${app.getVersion()} updater` },
    });
    if (!response.ok) {
      throw new Error(`下载更新失败：HTTP ${response.status}`);
    }
    const directory = updateDownloadDirectory();
    fs.mkdirSync(directory, { recursive: true });
    const filePath = path.join(directory, safeUpdateAssetName(update.assetName));
    const buffer = Buffer.from(await response.arrayBuffer());
    await fs.promises.writeFile(filePath, buffer);
    return filePath;
  }

  /**
   * Downloads the newest release into the downloads folder and opens it. On Windows the app
   * then quits, so the installer can replace its files.
   * @returns {Promise<object>} the check result plus opened and filePath
   * @throws {Error} when the check, the download or opening the file fails
   */
  async function install() {
    const update = await check();
    if (!update.available) return { ...update, opened: false, filePath: "" };
    const filePath = await downloadUpdateAsset(update);
    const openError = await shell.openPath(filePath);
    if (openError) throw new Error(`安装包已下载，但打开失败：${openError}`);
    if (process.platform === "win32") {
      setTimeout(quit, 1500).unref?.();
    }
    return { ...update, opened: true, filePath };
  }

  return { check, install };
}

module.exports = { createUpdates };
