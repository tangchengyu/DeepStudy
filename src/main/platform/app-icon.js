const fs = require("fs");
const path = require("path");

/**
 * Finds the app icon next to the portable executable, in dist/ or in build/.
 * @param {{ appRoot: string, nativeImage: typeof Electron.nativeImage }} options
 */
function createAppIcon({ appRoot, nativeImage }) {
  const portableIconPath = process.env.PORTABLE_EXECUTABLE_FILE
    ? path.join(path.dirname(process.env.PORTABLE_EXECUTABLE_FILE), "deepstudy.ico")
    : "";
  const distIconPath = path.join(appRoot, "dist", "deepstudy.ico");
  const appIconPath = path.join(appRoot, "build", "deepstudy.ico");

  /** @returns {string|undefined} the first icon file that exists */
  function filePath() {
    return [portableIconPath, distIconPath, appIconPath].find((iconPath) => iconPath && fs.existsSync(iconPath));
  }

  /** @returns {Electron.NativeImage} a square icon, empty when no icon file can be read */
  function image(size = 16) {
    const iconPath = filePath();
    if (!iconPath) return nativeImage.createEmpty();
    const icon = nativeImage.createFromPath(iconPath);
    return icon.isEmpty() ? nativeImage.createEmpty() : icon.resize({ width: size, height: size });
  }

  return { filePath, image };
}

module.exports = { createAppIcon };
