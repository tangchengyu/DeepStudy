/**
 * Turns binary data received over IPC into a Buffer.
 * @param {unknown} value Buffer, ArrayBuffer or typed array
 * @returns {Buffer|null} null when the value holds no binary data
 */
function bufferFromIpc(value) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  return null;
}

module.exports = { bufferFromIpc };
