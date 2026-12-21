let cachedFontBytes: Promise<Uint8Array> | null = null;

/**
 * Lazily loads the self-hosted OFL-1.1 Unicode TTF font (Liberation Sans Regular)
 * used for embedding invisible, searchable text layers via @cantoo/fontkit.
 */
export function loadUnicodeFontBytes(): Promise<Uint8Array> {
  if (!cachedFontBytes) {
    cachedFontBytes = (async () => {
      if (
        typeof window !== "undefined" &&
        typeof fetch === "function" &&
        /^https?:$/i.test(window.location.protocol)
      ) {
        const base = import.meta.env.BASE_URL ?? "/";
        const url = `${base.endsWith("/") ? base : `${base}/`}fonts/LiberationSans-Regular.ttf`;
        const res = await fetch(url);
        if (!res.ok) {
          throw new Error(`Failed to load Unicode font (${res.status})`);
        }
        return new Uint8Array(await res.arrayBuffer());
      }

      // Node / Vitest fallback
      const { readFile } = await import("node:fs/promises");
      const { join } = await import("node:path");
      const buf = await readFile(join(process.cwd(), "public", "fonts", "LiberationSans-Regular.ttf"));
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    })().catch((err) => {
      cachedFontBytes = null;
      throw err;
    });
  }
  return cachedFontBytes;
}
