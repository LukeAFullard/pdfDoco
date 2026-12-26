import { describe, expect, it } from "vitest";
import { capCanvasDimensions, MAX_IMAGE_CANVAS_PIXELS, stripPngMetadata } from "./imageInput";

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  // Dummy CRC bytes (4 bytes at end) — stripPngMetadata preserves kept chunks verbatim
  out.set([0xde, 0xad, 0xbe, 0xef], 8 + data.length);
  return out;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function readPngChunkTypes(bytes: Uint8Array): Array<{ type: string; data: Uint8Array }> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunks: Array<{ type: string; data: Uint8Array }> = [];
  let pos = 8;
  while (pos + 12 <= bytes.length) {
    const len = view.getUint32(pos, false);
    const type = String.fromCharCode(
      bytes[pos + 4],
      bytes[pos + 5],
      bytes[pos + 6],
      bytes[pos + 7]
    );
    chunks.push({ type, data: bytes.slice(pos + 8, pos + 8 + len) });
    pos += 12 + len;
    if (type === "IEND") break;
  }
  return chunks;
}

describe("imageInput", () => {
  it("caps 24 MP and 48 MP photos within 16 MP while preserving aspect ratio", () => {
    const small = capCanvasDimensions(3000, 2000);
    expect(small).toEqual({ width: 3000, height: 2000 });

    const p24 = capCanvasDimensions(5712, 4284);
    expect(p24.width * p24.height).toBeLessThanOrEqual(MAX_IMAGE_CANVAS_PIXELS);
    expect(p24.width / p24.height).toBeCloseTo(5712 / 4284, 3);

    const p48 = capCanvasDimensions(8064, 6048);
    expect(p48.width * p48.height).toBeLessThanOrEqual(MAX_IMAGE_CANVAS_PIXELS);
    expect(p48.width / p48.height).toBeCloseTo(8064 / 6048, 3);
  });

  it("strips eXIf, tEXt, zTXt, iTXt, and tIME chunks from PNGs while preserving image chunks", () => {
    const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ihdr = makePngChunk("IHDR", new Uint8Array([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]));
    const phys = makePngChunk("pHYs", new Uint8Array([0, 0, 11, 19, 0, 0, 11, 19, 1]));
    const idat = makePngChunk("IDAT", new Uint8Array([1, 2, 3, 4]));
    const iend = makePngChunk("IEND", new Uint8Array([]));

    const enc = new TextEncoder();
    const synthetic = concatBytes([
      sig,
      ihdr,
      makePngChunk("eXIf", enc.encode("GPS_LAT_SECRET")),
      makePngChunk("tEXt", enc.encode("Author\0SecretName")),
      makePngChunk("zTXt", enc.encode("Comment\0\0compressed")),
      makePngChunk("iTXt", enc.encode("XML:com.adobe.xmp\0\0\0\0\0<xmp/>")),
      makePngChunk("tIME", new Uint8Array([0x07, 0xea, 12, 25, 10, 0, 0])),
      phys,
      idat,
      iend,
    ]);

    const stripped = stripPngMetadata(synthetic);
    const chunks = readPngChunkTypes(stripped);
    expect(chunks.map((c) => c.type)).toEqual(["IHDR", "pHYs", "IDAT", "IEND"]);
    expect([...chunks[0].data]).toEqual([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
    expect([...chunks[1].data]).toEqual([0, 0, 11, 19, 0, 0, 11, 19, 1]);
    expect([...chunks[2].data]).toEqual([1, 2, 3, 4]);
    expect(new TextDecoder().decode(stripped)).not.toContain("GPS_LAT_SECRET");
    expect(new TextDecoder().decode(stripped)).not.toContain("SecretName");

    // Already clean PNG is returned without copying
    expect(stripPngMetadata(stripped)).toBe(stripped);
  });
});
