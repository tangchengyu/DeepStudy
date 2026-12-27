const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { importLocalImage, writeBufferAtomically } = require("../../../renderer/local-image-import");
const { cleanString } = require("../clean-string");

function imageExtension(name = "", type = "") {
  const named = path.extname(name).slice(1).toLowerCase();
  const allowed = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp"]);
  if (allowed.has(named)) return named === "jpeg" ? "jpg" : named;
  if (/png/i.test(type)) return "png";
  if (/jpe?g/i.test(type)) return "jpg";
  if (/gif/i.test(type)) return "gif";
  if (/webp/i.test(type)) return "webp";
  if (/bmp/i.test(type)) return "bmp";
  return "";
}

function imageTypeFromId(id = "") {
  const extension = path.extname(id).slice(1).toLowerCase();
  return {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    bmp: "image/bmp",
  }[extension] || "application/octet-stream";
}

/**
 * Stores the images used in task notes. An image id is its file name inside long-task-images.
 * @param {{ userDataPath: string }} options
 */
function createLongTaskImageRepository({ userDataPath }) {
  function longTaskImagesDir() {
    return path.join(userDataPath, "long-task-images");
  }

  function safeLongTaskImagePath(id) {
    const fileName = cleanString(id, "");
    if (!fileName || path.basename(fileName) !== fileName || !imageExtension(fileName)) {
      throw new Error("图片引用无效。");
    }
    return path.join(longTaskImagesDir(), fileName);
  }

  /** @returns {{ id: string, type: string, size: number }} */
  function save(buffer, extension) {
    const id = `${Date.now().toString(36)}-${crypto.randomBytes(8).toString("hex")}.${extension}`;
    fs.mkdirSync(longTaskImagesDir(), { recursive: true });
    writeBufferAtomically(safeLongTaskImagePath(id), buffer);
    return { id, type: imageTypeFromId(id), size: buffer.length };
  }

  /** Copies an image from an absolute path. @throws {Error} when it is not a usable image */
  function importFile(sourcePath) {
    return importLocalImage(sourcePath, longTaskImagesDir());
  }

  /** @throws {Error} when the id is invalid or the file is missing */
  function read(id) {
    const target = safeLongTaskImagePath(id);
    return { id: path.basename(target), type: imageTypeFromId(target), buffer: fs.readFileSync(target) };
  }

  /** @returns {string} the checked file name. @throws {Error} when the id could point elsewhere */
  function fileNameOf(id) {
    return path.basename(safeLongTaskImagePath(id));
  }

  /** Deletes the image; a missing file is fine. @throws {Error} when the id is invalid */
  function remove(id) {
    fs.rmSync(safeLongTaskImagePath(id), { force: true });
  }

  return { save, importFile, read, fileNameOf, remove };
}

module.exports = { createLongTaskImageRepository, imageExtension };
