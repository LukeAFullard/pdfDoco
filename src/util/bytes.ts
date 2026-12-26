/**
 * Returns an ArrayBuffer containing strictly [bytes.byteOffset, bytes.byteOffset + bytes.byteLength).
 * Zero-copy when `bytes` already spans its entire backing buffer; slices otherwise.
 */
export function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
    ? (bytes.buffer as ArrayBuffer)
    : (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
}
