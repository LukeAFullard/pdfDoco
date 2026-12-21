export interface JpegSegment {
  marker: number;
  /** Inclusive byte offset of 0xFF marker byte. */
  start: number;
  /** Exclusive byte offset immediately after the segment payload. */
  end: number;
}

export interface JpegExifInfo {
  gps?: { lat: number; lon: number };
  make?: string;
  model?: string;
  bodySerial?: string;
  lensSerial?: string;
  dateTime?: string;
  hasIptc: boolean;
  hasXmp: boolean;
  hasComment: boolean;
}

/** Lists JPEG marker segments prior to Start of Scan (0xDA). */
export function listJpegSegments(b: Uint8Array): JpegSegment[] {
  const out: JpegSegment[] = [];
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return out;
  let i = 2;
  while (i + 4 <= b.length && b[i] === 0xff) {
    // Skip repeated 0xFF fill bytes
    while (i + 1 < b.length && b[i + 1] === 0xff) i++;
    if (i + 2 > b.length) break;
    const marker = b[i + 1];
    if (marker === 0xda /* SOS */ || marker === 0xd9 /* EOI */) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    if (i + 4 > b.length) break;
    const len = (b[i + 2] << 8) | b[i + 3];
    if (len < 2 || i + 2 + len > b.length) break;
    out.push({ marker, start: i, end: i + 2 + len });
    i += 2 + len;
  }
  return out;
}

/**
 * Lossless JPEG metadata strip: drops APP1 (Exif/XMP), APP13 (IPTC/Photoshop), and COM.
 * Preserves APP0 (JFIF), APP2 (ICC color profile), and APP14 (Adobe color transform).
 */
export function stripJpegMetadata(b: Uint8Array): Uint8Array {
  const drop = new Set([0xe1, 0xed, 0xfe]);
  const segs = listJpegSegments(b).filter((s) => drop.has(s.marker));
  if (segs.length === 0) return b;
  const parts: Uint8Array[] = [];
  let pos = 0;
  for (const s of segs) {
    parts.push(b.subarray(pos, s.start));
    pos = s.end;
  }
  parts.push(b.subarray(pos));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function asciiAt(buf: Uint8Array, start: number, len: number): string {
  const end = Math.min(buf.length, start + len);
  let s = "";
  for (let i = start; i < end; i++) {
    const c = buf[i];
    if (c === 0) break;
    s += String.fromCharCode(c);
  }
  return s.trim();
}

function parseIfdEntries(
  tiff: Uint8Array,
  ifdOffset: number,
  le: boolean
): Map<number, { type: number; count: number; valueOffset: number; rawValue: Uint8Array }> {
  const map = new Map<
    number,
    { type: number; count: number; valueOffset: number; rawValue: Uint8Array }
  >();
  if (ifdOffset <= 0 || ifdOffset + 2 > tiff.length) return map;
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const count = view.getUint16(ifdOffset, le);
  const typeSize: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };

  for (let i = 0; i < count; i++) {
    const entryOff = ifdOffset + 2 + i * 12;
    if (entryOff + 12 > tiff.length) break;
    const tag = view.getUint16(entryOff, le);
    const type = view.getUint16(entryOff + 2, le);
    const numValues = view.getUint32(entryOff + 4, le);
    const byteLen = (typeSize[type] ?? 1) * numValues;
    let valueOffset = entryOff + 8;
    if (byteLen > 4) {
      valueOffset = view.getUint32(entryOff + 8, le);
    }
    if (valueOffset < 0 || valueOffset + Math.min(byteLen, 1024) > tiff.length) continue;
    map.set(tag, {
      type,
      count: numValues,
      valueOffset,
      rawValue: tiff.subarray(valueOffset, Math.min(tiff.length, valueOffset + byteLen)),
    });
  }
  return map;
}

function readRationals(tiff: Uint8Array, offset: number, count: number, le: boolean): number[] {
  const out: number[] = [];
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  for (let i = 0; i < count; i++) {
    const pos = offset + i * 8;
    if (pos + 8 > tiff.length) break;
    const num = view.getUint32(pos, le);
    const den = view.getUint32(pos + 4, le);
    out.push(den === 0 ? 0 : num / den);
  }
  return out;
}

function dmsToDecimal(dms: number[], ref: string): number | null {
  if (dms.length < 3 || dms.some((n) => !Number.isFinite(n))) return null;
  let val = dms[0] + dms[1] / 60 + dms[2] / 3600;
  const r = ref.toUpperCase();
  if (r === "S" || r === "W") val = -val;
  return Number(val.toFixed(6));
}

/** Parses Exif (GPS/Make/Model/Serials), IPTC (APP13), XMP (APP1), and COM markers from a JPEG. */
export function parseJpegMetadata(b: Uint8Array): JpegExifInfo {
  const info: JpegExifInfo = { hasIptc: false, hasXmp: false, hasComment: false };
  const segs = listJpegSegments(b);

  for (const s of segs) {
    const payload = b.subarray(s.start + 4, s.end);
    if (s.marker === 0xfe) {
      info.hasComment = true;
      continue;
    }
    if (s.marker === 0xed) {
      if (asciiAt(payload, 0, 14).startsWith("Photoshop 3.0")) {
        info.hasIptc = true;
      }
      continue;
    }
    if (s.marker === 0xe1) {
      if (asciiAt(payload, 0, 29).startsWith("http://ns.adobe.com/xap/1.0/")) {
        info.hasXmp = true;
        continue;
      }
      if (
        payload.length > 14 &&
        payload[0] === 0x45 &&
        payload[1] === 0x78 &&
        payload[2] === 0x69 &&
        payload[3] === 0x66 &&
        payload[4] === 0x00 &&
        payload[5] === 0x00
      ) {
        const tiff = payload.subarray(6);
        if (tiff.length < 8) continue;
        const le = tiff[0] === 0x49 && tiff[1] === 0x49; // "II"
        const be = tiff[0] === 0x4d && tiff[1] === 0x4d; // "MM"
        if (!le && !be) continue;
        const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
        const firstIfd = view.getUint32(4, le);
        const ifd0 = parseIfdEntries(tiff, firstIfd, le);

        const makeEntry = ifd0.get(0x010f);
        if (makeEntry) info.make = asciiAt(makeEntry.rawValue, 0, makeEntry.count);
        const modelEntry = ifd0.get(0x0110);
        if (modelEntry) info.model = asciiAt(modelEntry.rawValue, 0, modelEntry.count);
        const dtEntry = ifd0.get(0x0132);
        if (dtEntry) info.dateTime = asciiAt(dtEntry.rawValue, 0, dtEntry.count);

        // Exif SubIFD (0x8769) for BodySerialNumber (0xA431) & LensSerialNumber (0xA435)
        const exifPtr = ifd0.get(0x8769);
        if (exifPtr && exifPtr.valueOffset + 4 <= tiff.length) {
          const exifOff = view.getUint32(exifPtr.valueOffset, le);
          const exifIfd = parseIfdEntries(tiff, exifOff, le);
          const bodySer = exifIfd.get(0xa431);
          if (bodySer) info.bodySerial = asciiAt(bodySer.rawValue, 0, bodySer.count);
          const lensSer = exifIfd.get(0xa435);
          if (lensSer) info.lensSerial = asciiAt(lensSer.rawValue, 0, lensSer.count);
        }

        // GPS IFD (0x8825)
        const gpsPtr = ifd0.get(0x8825);
        if (gpsPtr && gpsPtr.valueOffset + 4 <= tiff.length) {
          const gpsOff = view.getUint32(gpsPtr.valueOffset, le);
          const gpsIfd = parseIfdEntries(tiff, gpsOff, le);
          const latRefE = gpsIfd.get(0x0001);
          const latE = gpsIfd.get(0x0002);
          const lonRefE = gpsIfd.get(0x0003);
          const lonE = gpsIfd.get(0x0004);
          if (latRefE && latE && lonRefE && lonE) {
            const lat = dmsToDecimal(
              readRationals(tiff, latE.valueOffset, 3, le),
              asciiAt(latRefE.rawValue, 0, latRefE.count)
            );
            const lon = dmsToDecimal(
              readRationals(tiff, lonE.valueOffset, 3, le),
              asciiAt(lonRefE.rawValue, 0, lonRefE.count)
            );
            if (lat !== null && lon !== null) {
              info.gps = { lat, lon };
            }
          }
        }
      }
    }
  }
  return info;
}
