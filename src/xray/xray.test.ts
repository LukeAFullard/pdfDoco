import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PDFDocument } from "@cantoo/pdf-lib";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import { scanPdf } from "./scanPdf";
import { ALL_CLEAN_KEYS } from "./cleanPdf";
import { exportGroupsToPdfBytes } from "../pdf/exportPdf";
import type { CleanOptions, DocGroup, SourceFile } from "../state/types";

const fixtureBytes = (name: string) =>
  new Uint8Array(readFileSync(join(process.cwd(), "tests/fixtures", name)));

function makeSource(id: string, name: string, bytes: Uint8Array): SourceFile {
  return {
    id,
    name,
    kind: "pdf",
    bytes,
    pageCount: 1,
    pages: [{ box: { x: 0, y: 0, width: 612, height: 792 }, intrinsicRotation: 0 }],
    liteParsePages: new Map(),
    outline: [],
    hasForm: true,
    signatureCount: 0,
  };
}

describe("Privacy X-Ray (4.5)", () => {
  it("detects every privacy item inside xray-everything.pdf", async () => {
    const bytes = fixtureBytes("xray-everything.pdf");
    const rep = await scanPdf("s1", bytes);
    const ids = new Set(rep.findings.map((f) => f.id));

    expect(ids.has("info.identity")).toBe(true);
    expect(ids.has("info.pathLeak")).toBe(true);
    expect(ids.has("info.dates")).toBe(true);
    expect(ids.has("xmp.history")).toBe(true);
    expect(ids.has("image.gps")).toBe(true);
    expect(ids.has("image.camera")).toBe(true);
    expect(ids.has("image.metadata")).toBe(true);
    expect(ids.has("annots.comments")).toBe(true);
    expect(ids.has("files.attachments")).toBe(true);
    expect(ids.has("doc.javascript")).toBe(true);
    expect(ids.has("doc.pieceInfo")).toBe(true);
    expect(ids.has("pages.thumbnails")).toBe(true);
    expect(ids.has("forms.values")).toBe(true);
    expect(ids.has("doc.hiddenLayers")).toBe(true);
    expect(ids.has("links.tracking")).toBe(true);
    expect(ids.has("trailer.id")).toBe(true);
    expect(ids.has("publishing.checks")).toBe(true);

    // High-severity findings sort first
    expect(rep.findings[0].severity).toBe("high");
    expect(rep.imageStats.gpsImages).toBe(1);
    expect(rep.commentsCount).toBe(1);
    expect(rep.attachmentsCount).toBeGreaterThanOrEqual(1);
    expect(rep.hasJavascript).toBe(true);
  });

  it("clean removes every removable item and leaves no secret markers in the exported PDF", async () => {
    const bytes = fixtureBytes("xray-everything.pdf");
    const src = makeSource("s1", "xray-everything.pdf", bytes);
    const group: DocGroup = {
      id: "g1",
      name: "CleanExport",
      colorToken: "#2A4BD7",
      pages: [{ id: "p1", sourceId: "s1", sourcePageIndex: 0, rotation: 0, redactions: [] }],
    };
    const cleanAll: CleanOptions = {};
    for (const k of ALL_CLEAN_KEYS) cleanAll[k] = true;

    const exported = await exportGroupsToPdfBytes([group], { s1: src }, { clean: cleanAll });
    const after = await scanPdf("out", exported.bytes);

    expect(Object.keys(after.info)).toEqual([]);
    expect(after.xmp).toBeUndefined();
    expect(after.imageStats.gpsImages).toBe(0);
    expect(after.imageStats.cameraImages).toBe(0);
    expect(after.imageStats.metaImages).toBe(0);
    expect(after.commentsCount).toBe(0);
    expect(after.attachmentsCount).toBe(0);
    expect(after.hasJavascript).toBe(false);
    expect(after.findings.some((f) => f.id === "doc.pieceInfo")).toBe(false);
    expect(after.findings.some((f) => f.id === "pages.thumbnails")).toBe(false);
    expect(after.findings.some((f) => f.id === "forms.values")).toBe(false);

    // Also re-save uncompressed and grep for secret markers
    const reloaded = await PDFDocument.load(exported.bytes, { updateMetadata: false });
    const uncompressed = new TextDecoder("latin1").decode(
      await reloaded.save({ useObjectStreams: false })
    );
    for (const marker of [
      "COMMENT_SECRET_MARKER",
      "ATTACHED_SECRET_FILE_CONTENT",
      "JS_SECRET_MARKER",
      "PIECEINFO_SECRET_MARKER",
      "FORM_SECRET_999",
      "IPTC_MARKER_SECRET",
      "JPEG_COMMENT_SECRET",
      "XMP_TOOL_MARKER",
    ]) {
      expect(uncompressed, `marker ${marker}`).not.toContain(marker);
    }
  });

  it("finds 3 revisions in xray-incremental-3.pdf and opens version 1 with original text", async () => {
    const bytes = fixtureBytes("xray-incremental-3.pdf");
    const rep = await scanPdf("inc", bytes);
    expect(rep.revisions).toHaveLength(3);
    expect(rep.findings.some((f) => f.id === "history.revisions")).toBe(true);

    const rev1Bytes = bytes.slice(0, rep.revisions[0].byteLength);
    const pdfJs = await pdfjsLib.getDocument({ data: rev1Bytes, verbosity: 0 }).promise;
    const text = (await (await pdfJs.getPage(1)).getTextContent()).items
      .map((it) => ("str" in it ? it.str : ""))
      .join(" ");
    expect(text).toContain("Version One Original Text");
    await pdfJs.loadingTask?.destroy();
  });

  it("detects changedAfterSigning on xray-signed-then-edited.pdf", async () => {
    const bytes = fixtureBytes("xray-signed-then-edited.pdf");
    const rep = await scanPdf("sig", bytes);
    expect(rep.signatures).toHaveLength(1);
    expect(rep.signatures[0].changedAfterSigning).toBe(true);
    expect(rep.signatures[0].signerName).toBe("J. Smith");
    expect(rep.findings.some((f) => f.id === "history.changedAfterSigning")).toBe(true);
  });

  it("reports exactly 1 revision for edge-linearized.pdf (Checkpoint #4)", async () => {
    const bytes = fixtureBytes("edge-linearized.pdf");
    const rep = await scanPdf("lin", bytes);
    expect(rep.revisions).toHaveLength(1);
  });

  it("default metadata policy keeps Title/Author and sets Producer to pdfDoco", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([612, 792]);
    doc.setTitle("Annual Report 2026");
    doc.setAuthor("Alice Example");
    doc.setCreator("Writer App");
    doc.setProducer("Old Producer");
    const srcBytes = await doc.save();

    const src = makeSource("s1", "report.pdf", srcBytes);
    const group: DocGroup = {
      id: "g1",
      name: "report",
      colorToken: "#2A4BD7",
      pages: [{ id: "p1", sourceId: "s1", sourcePageIndex: 0, rotation: 0, redactions: [] }],
    };

    const exported = await exportGroupsToPdfBytes([group], { s1: src });
    const outDoc = await PDFDocument.load(exported.bytes, { updateMetadata: false });
    expect(outDoc.getTitle()).toBe("Annual Report 2026");
    expect(outDoc.getAuthor()).toBe("Alice Example");
    expect(outDoc.getCreator()).toBe("Writer App");
    expect(outDoc.getProducer()).toBe("pdfDoco");
  });
});
