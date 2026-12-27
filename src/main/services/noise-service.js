const path = require("path");
const { cleanString } = require("../clean-string");
const { bufferFromIpc } = require("../ipc-buffer");

function noisePublicItem(item) {
  return {
    id: item.id,
    name: item.name,
    type: item.type,
    size: item.size,
    createdAt: item.createdAt,
  };
}

function audioExtension(name = "", type = "") {
  const fromName = path.extname(name).slice(1).toLowerCase();
  const allowed = new Set(["mp3", "wav", "ogg", "flac", "m4a", "aac", "webm"]);
  if (allowed.has(fromName)) return fromName;
  if (/mpeg|mp3/i.test(type)) return "mp3";
  if (/wav/i.test(type)) return "wav";
  if (/ogg/i.test(type)) return "ogg";
  if (/flac/i.test(type)) return "flac";
  if (/mp4|m4a/i.test(type)) return "m4a";
  if (/webm/i.test(type)) return "webm";
  return "";
}

/**
 * Rules for the user's own white noise.
 * @param {{ repository: ReturnType<typeof import("../repositories/noise-repository").createNoiseRepository> }} options
 */
function createNoiseService({ repository }) {
  function list() {
    return repository.readIndex().map(noisePublicItem);
  }

  /**
   * Checks and stores one audio file.
   * @param {{ name?: string, type?: string, buffer: unknown }} payload
   * @returns {object} the public item, without its file name
   * @throws {Error} for unsupported, empty or oversized audio
   */
  function add(payload = {}) {
    const sourceName = cleanString(payload.name, "white-noise");
    const type = cleanString(payload.type, "audio/mpeg");
    const extension = audioExtension(sourceName, type);
    if (!extension) throw new Error("仅支持常见音频文件。");
    const buffer = bufferFromIpc(payload.buffer);
    if (!buffer || !buffer.length) throw new Error("音频文件为空。");
    if (buffer.length > 200 * 1024 * 1024) throw new Error("音频文件不能超过 200MB。");

    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const safeName = path.basename(sourceName, path.extname(sourceName)).replace(/[<>:"/\\|?*\x00-\x1F]/g, "").trim() || "white-noise";
    const fileName = `${id}.${extension}`;
    repository.saveAudio(fileName, buffer);
    const item = {
      id,
      name: safeName.slice(0, 80),
      type,
      size: buffer.length,
      fileName,
      createdAt: Date.now(),
    };
    const items = repository.readIndex().concat(item);
    repository.writeIndex(items);
    return noisePublicItem(item);
  }

  /** @throws {Error} when the item or its file is missing */
  function read(id) {
    const item = repository.readIndex().find((entry) => entry.id === cleanString(id));
    if (!item) throw new Error("白噪音不存在。");
    return {
      ...noisePublicItem(item),
      buffer: repository.readAudio(item.fileName),
    };
  }

  /** @returns {boolean} false when there was nothing to delete */
  function remove(id) {
    const targetId = cleanString(id);
    const items = repository.readIndex();
    const item = items.find((entry) => entry.id === targetId);
    if (!item) return false;
    repository.deleteAudio(item.fileName);
    repository.writeIndex(items.filter((entry) => entry.id !== targetId));
    return true;
  }

  return { list, add, read, remove };
}

module.exports = { createNoiseService };
