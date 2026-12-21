import initLiteParse, { LiteParse } from "@llamaindex/liteparse-wasm";
import {
  annotateRunningBands,
  convertComplexity,
  convertExtractedImage,
  convertLiteParsePage,
} from "../pdf/liteparseConvert";
import type {
  ExtractedPageImage,
  PageSignals,
  ParsedLitePage,
  Rotation,
  SourcePageGeom,
} from "../state/types";

const BATCH_PAGE_THRESHOLD = 150;
const BATCH_BYTE_THRESHOLD = 50 * 1024 * 1024;
const BATCH_SIZE = 25;

export type LiteParseWorkerRequest =
  | { id: number; type: "isComplex"; bytes: ArrayBuffer; password?: string }
  | {
      id: number;
      type: "parseDocument";
      bytes: ArrayBuffer;
      password?: string;
      pageGeoms: SourcePageGeom[];
    }
  | {
      id: number;
      type: "extractPageImages";
      bytes: ArrayBuffer;
      password?: string;
      pageIndex: number;
      intrinsicRotation: Rotation;
    }
  | {
      id: number;
      type: "verifyRedaction";
      bytes: ArrayBuffer;
    };

export type LiteParseWorkerResponse =
  | { id: number; ok: true; type: "isComplex"; signals: PageSignals[] }
  | {
      id: number;
      ok: true;
      type: "parseDocument";
      signals: PageSignals[];
      pages: ParsedLitePage[];
    }
  | { id: number; ok: true; type: "extractPageImages"; images: ExtractedPageImage[] }
  | { id: number; ok: true; type: "verifyRedaction"; pageTexts: string[]; metaText: string }
  | { id: number; ok: false; error: string };

let initPromise: Promise<void> | null = null;
async function ensureInit() {
  if (!initPromise) {
    initPromise = initLiteParse().then(() => undefined);
  }
  return initPromise;
}

self.onmessage = async (event: MessageEvent<LiteParseWorkerRequest>) => {
  const msg = event.data;
  try {
    await ensureInit();

    if (msg.type === "isComplex") {
      const parser = new LiteParse({
        ocrEnabled: false,
        password: msg.password || undefined,
      });
      try {
        const stats = await parser.isComplex(new Uint8Array(msg.bytes));
        const reply: LiteParseWorkerResponse = {
          id: msg.id,
          ok: true,
          type: "isComplex",
          signals: stats.map(convertComplexity),
        };
        self.postMessage(reply);
      } finally {
        parser.free();
      }
      return;
    }

    if (msg.type === "parseDocument") {
      const data = new Uint8Array(msg.bytes);
      const parser = new LiteParse({
        ocrEnabled: false,
        outputFormat: "json",
        emitWordBoxes: true,
        extractBlocks: true,
        extractContentBounds: true,
        includeComplexity: true,
        password: msg.password || undefined,
      });

      try {
        const pages: ParsedLitePage[] = [];
        const signalsByPage = new Map<number, PageSignals>();
        const useBatches =
          msg.pageGeoms.length > BATCH_PAGE_THRESHOLD || data.byteLength > BATCH_BYTE_THRESHOLD;

        if (useBatches) {
          const session = await parser.openBatchSession(data, BATCH_SIZE);
          try {
            while (true) {
              const batch = await session.nextBatch();
              if (!batch) break;
              for (const lpPage of batch.result.pages) {
                const idx = Math.max(0, lpPage.pageNum - 1);
                const geom = msg.pageGeoms[idx] ?? {
                  box: { x: 0, y: 0, width: lpPage.width, height: lpPage.height },
                  intrinsicRotation: 0 as Rotation,
                };
                const converted = convertLiteParsePage(lpPage, geom);
                pages.push(converted.page);
                if (converted.signal) signalsByPage.set(idx, converted.signal);
              }
            }
          } finally {
            session.free();
          }
        } else {
          const result = await parser.parse(data);
          for (const lpPage of result.pages) {
            const idx = Math.max(0, lpPage.pageNum - 1);
            const geom = msg.pageGeoms[idx] ?? {
              box: { x: 0, y: 0, width: lpPage.width, height: lpPage.height },
              intrinsicRotation: 0 as Rotation,
            };
            const converted = convertLiteParsePage(lpPage, geom);
            pages.push(converted.page);
            if (converted.signal) signalsByPage.set(idx, converted.signal);
          }
        }

        pages.sort((a, b) => a.pageIndex - b.pageIndex);
        annotateRunningBands(pages, msg.pageGeoms);

        const signals: PageSignals[] = msg.pageGeoms.map(
          (_, idx) =>
            signalsByPage.get(idx) ?? {
              needsOcr: false,
              fullPageImage: false,
              textLength: pages.find((p) => p.pageIndex === idx)?.text.length ?? 0,
              reasons: [],
            }
        );

        const reply: LiteParseWorkerResponse = {
          id: msg.id,
          ok: true,
          type: "parseDocument",
          signals,
          pages,
        };
        self.postMessage(reply);
      } finally {
        parser.free();
      }
      return;
    }

    if (msg.type === "extractPageImages") {
      // Strictly one page at a time because image bytes serialize as JS number[].
      const parser = new LiteParse({
        ocrEnabled: false,
        extractImages: true,
        targetPages: String(msg.pageIndex + 1),
        password: msg.password || undefined,
      });
      try {
        const result = await parser.parse(new Uint8Array(msg.bytes));
        const lpPage = result.pages[0];
        const pageW = lpPage?.width ?? 612;
        const pageH = lpPage?.height ?? 792;

        const images = result.images
          .filter((img) => img.page === msg.pageIndex + 1 || result.pages.length === 1)
          .map((img) =>
            convertExtractedImage(img, pageW, pageH, msg.intrinsicRotation, msg.pageIndex)
          );

        const transferables = images.map((img) => img.bytes.buffer);
        const reply: LiteParseWorkerResponse = {
          id: msg.id,
          ok: true,
          type: "extractPageImages",
          images,
        };
        self.postMessage(reply, { transfer: transferables });
      } finally {
        parser.free();
      }
      return;
    }

    if (msg.type === "verifyRedaction") {
      const parser = new LiteParse({
        ocrEnabled: false,
        outputFormat: "json",
        extractAnnotations: true,
        extractFormFields: true,
        extractDocumentMetadata: true,
      });
      try {
        const parsed = await parser.parse(new Uint8Array(msg.bytes));
        const pageTexts = parsed.pages.map((pg) => pg.text ?? "");
        const metaText = [
          parsed.creator ?? "",
          parsed.producer ?? "",
          JSON.stringify(parsed.docMeta ?? {}),
          ...parsed.pages.flatMap((pg) => [
            ...(pg.annotations ?? []).map(
              (a) => `${a.contents ?? ""} ${a.uri ?? ""} ${a.title ?? ""}`
            ),
            ...(pg.formFields ?? []).map((f) => `${f.name ?? ""} ${f.value ?? ""}`),
          ]),
        ].join("\n");
        const reply: LiteParseWorkerResponse = {
          id: msg.id,
          ok: true,
          type: "verifyRedaction",
          pageTexts,
          metaText,
        };
        self.postMessage(reply);
      } finally {
        parser.free();
      }
      return;
    }
  } catch (err: unknown) {
    const reply: LiteParseWorkerResponse = {
      id: msg.id,
      ok: false,
      error: (err as Error)?.message || "LiteParse worker error",
    };
    self.postMessage(reply);
  }
};
