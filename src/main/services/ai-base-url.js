const { cleanString } = require("../clean-string");

/**
 * @param {unknown} value
 * @param {string} [fallback] used when value is not a string
 * @returns {string} the URL without trailing slashes
 * @throws {Error} when it is not a valid http(s) URL
 */
function normalizeBaseUrl(value, fallback) {
  const raw = cleanString(value, fallback).replace(/\/+$/, "");
  const url = new URL(raw);
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("服务地址必须以 http:// 或 https:// 开头。");
  }
  return url.toString().replace(/\/+$/, "");
}

module.exports = { normalizeBaseUrl };
