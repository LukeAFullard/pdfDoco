import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFString } from "@cantoo/pdf-lib";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import { scanPdf } from "./scanPdf";
import { ALL_CLEAN_KEYS, cleanHiddenData } from "./cleanPdf";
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

  // --- Audit #2: Encrypted PDFs ---
  it("inspects owner-password-only encrypted PDFs and finds pathLeak & identity", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([612, 792]);
    doc.setTitle("C:\\Users\\jdoe\\Secret Plan.docx");
    doc.setAuthor("Jane Doe");
    await doc.encrypt({
      ownerPassword: "owner-secret-password",
      permissions: { printing: "highResolution" },
    });
    const encBytes = await doc.save();

    const rep = await scanPdf("owner-enc", encBytes);
    expect(rep.unreadable).toBeFalsy();
    const ids = new Set(rep.findings.map((f) => f.id));
    expect(ids.has("info.pathLeak")).toBe(true);
    expect(ids.has("info.identity")).toBe(true);
    expect(rep.info.Author).toBe("Jane Doe");

    // Also verify fixture decrypts cleanly rather than returning empty info
    const fixtureRep = await scanPdf("fix-owner", fixtureBytes("security-owner-only.pdf"));
    expect(fixtureRep.unreadable).toBeFalsy();
    expect(fixtureRep.pageCount).toBeGreaterThan(0);
    expect(fixtureRep.info.Producer).toBeTruthy();
    expect(fixtureRep.findings.some((f) => f.id === "info.identity")).toBe(true);
  });

  it("inspects user-password PDF with password and returns unreadable without it", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([612, 792]);
    doc.setTitle("C:\\Users\\jdoe\\Secret Plan.docx");
    doc.setAuthor("Jane Doe");
    await doc.encrypt({
      userPassword: "open-me",
      ownerPassword: "owner-secret",
    });
    const encBytes = await doc.save();

    const readable = await scanPdf("user-enc", encBytes, { password: "open-me" });
    expect(readable.unreadable).toBeFalsy();
    expect(readable.findings.some((f) => f.id === "info.pathLeak")).toBe(true);
    expect(readable.findings.some((f) => f.id === "info.identity")).toBe(true);

    const unreadable = await scanPdf("user-enc-locked", encBytes);
    expect(unreadable.unreadable).toBe(true);
    expect(unreadable.unreadableReason).toContain("encrypted");
    expect(unreadable.findings).toEqual([]);
  });

  // --- Audit #3: Post-signature revision classification ---
  function toLatin1Bytes(s: string): Uint8Array {
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
    return out;
  }

  function appendIncrementalUpdate(
    base: Uint8Array,
    updates: Array<{ objNum: number; gen?: number; body: string }>,
    prevXrefOffset: number,
    rootRef: string,
    size: number
  ): { bytes: Uint8Array; xrefOffset: number } {
    const parts: string[] = ["\n"];
    let cursor = base.byteLength + 1;
    const entries: Array<{ objNum: number; gen: number; offset: number }> = [];

    for (const u of updates) {
      const gen = u.gen ?? 0;
      const chunk = `${u.objNum} ${gen} obj\n${u.body}\nendobj\n`;
      entries.push({ objNum: u.objNum, gen, offset: cursor });
      parts.push(chunk);
      cursor += chunk.length;
    }

    const xrefOffset = cursor;
    parts.push("xref\n");
    for (const e of entries) {
      parts.push(`${e.objNum} 1\n${String(e.offset).padStart(10, "0")} ${String(e.gen).padStart(5, "0")} n \n`);
    }
    parts.push(`trailer\n<< /Size ${size} /Root ${rootRef} /Prev ${prevXrefOffset} >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

    const tail = toLatin1Bytes(parts.join(""));
    const out = new Uint8Array(base.byteLength + tail.length);
    out.set(base, 0);
    out.set(tail, base.byteLength);
    return { bytes: out, xrefOffset };
  }

  function findLastStartXref(bytes: Uint8Array): number {
    const tail = new TextDecoder("latin1").decode(bytes.subarray(Math.max(0, bytes.length - 128)));
    const m = tail.match(/startxref\s+(\d+)\s*%%EOF\s*$/);
    if (!m) throw new Error("startxref not found");
    return Number(m[1]);
  }

  function getCatalogObjNum(doc: PDFDocument): number {
    const r = doc.context.trailerInfo.Root;
    if (!r || !("objectNumber" in r)) throw new Error("missing Root ref");
    return (r as { objectNumber: number }).objectNumber;
  }

  async function buildBaseSignedPdf(): Promise<{
    bytes: Uint8Array;
    rootObjNum: number;
    sig1FieldObjNum: number;
    nextObjNum: number;
    xrefOffset: number;
  }> {
    const doc = await PDFDocument.create();
    doc.addPage([300, 300]);
    const sig1VRef = doc.context.register(
      doc.context.obj({
        Type: PDFName.of("Sig"),
        Name: PDFString.of("Alice"),
        M: PDFString.of("D:20260101120000Z"),
        ByteRange: [0, 100, 200, 999999],
      })
    );
    const sig1FieldRef = doc.context.register(
      doc.context.obj({
        FT: PDFName.of("Sig"),
        T: PDFString.of("Sig1"),
        V: sig1VRef,
      })
    );
    doc.catalog.set(
      PDFName.of("AcroForm"),
      doc.context.register(doc.context.obj({ Fields: [sig1FieldRef] }))
    );

    const raw = await doc.save({ useObjectStreams: false });
    const text = new TextDecoder("latin1").decode(raw);
    const sig1TailLen = String(raw.byteLength - 200).padStart(6, "0");
    const finalBytes = toLatin1Bytes(text.replace("999999", sig1TailLen));

    const xrefOffset = findLastStartXref(finalBytes);
    const rootObjNum = getCatalogObjNum(doc);
    const maxObjNum = Math.max(
      ...[...doc.context.enumerateIndirectObjects()].map(([r]) => r.objectNumber)
    );
    return {
      bytes: finalBytes,
      rootObjNum,
      sig1FieldObjNum: sig1FieldRef.objectNumber,
      nextObjNum: maxObjNum + 1,
      xrefOffset,
    };
  }

  it("does not flag a double-signed PDF (countersignature) as changed after signing", async () => {
    const base = await buildBaseSignedPdf();
    const reloaded = await PDFDocument.load(base.bytes, { updateMetadata: false });
    const pagesRef = reloaded.catalog.get(PDFName.of("Pages"))!.toString();
    const sig2VNum = base.nextObjNum;
    const sig2FieldNum = base.nextObjNum + 1;
    const acroNum = base.nextObjNum + 2;

    const placeholderLen = "000000";
    const inc1 = appendIncrementalUpdate(
      base.bytes,
      [
        {
          objNum: sig2VNum,
          body: `<< /Type /Sig /Name (Bob) /M (D:20260102120000Z) /ByteRange [0 100 200 ${placeholderLen}] >>`,
        },
        {
          objNum: sig2FieldNum,
          body: `<< /FT /Sig /T (Sig2) /V ${sig2VNum} 0 R >>`,
        },
        {
          objNum: acroNum,
          body: `<< /Fields [${base.sig1FieldObjNum} 0 R ${sig2FieldNum} 0 R] >>`,
        },
        {
          objNum: base.rootObjNum,
          body: `<< /Type /Catalog /Pages ${pagesRef} /AcroForm ${acroNum} 0 R >>`,
        },
      ],
      base.xrefOffset,
      `${base.rootObjNum} 0 R`,
      acroNum + 1
    );

    const inc1Text = new TextDecoder("latin1").decode(inc1.bytes);
    const sig2TailLen = String(inc1.bytes.byteLength - 200).padStart(placeholderLen.length, "0");
    const finalBytes = toLatin1Bytes(
      inc1Text.replace(`[0 100 200 ${placeholderLen}]`, `[0 100 200 ${sig2TailLen}]`)
    );

    const rep = await scanPdf("double-signed", finalBytes);
    expect(rep.signatures).toHaveLength(2);
    expect(rep.signatures.every((s) => !s.changedAfterSigning)).toBe(true);
    expect(rep.findings.some((f) => f.id === "history.changedAfterSigning")).toBe(false);
    expect(
      rep.findings.some(
        (f) => f.id === "history.signatureEvents" && f.evidence.some((e) => e.includes("Signed again"))
      )
    ).toBe(true);
  });

  it("does not flag a signed PDF with a /DSS-only validation-data update", async () => {
    const base = await buildBaseSignedPdf();
    const dssNum = base.nextObjNum;
    const vriNum = base.nextObjNum + 1;

    const reloaded = await PDFDocument.load(base.bytes, { updateMetadata: false });
    const pagesRef = reloaded.catalog.get(PDFName.of("Pages"))!.toString();
    const acroRef = reloaded.catalog.get(PDFName.of("AcroForm"))!.toString();

    const inc = appendIncrementalUpdate(
      base.bytes,
      [
        { objNum: vriNum, body: `<< >>` },
        { objNum: dssNum, body: `<< /Type /DSS /VRI ${vriNum} 0 R >>` },
        {
          objNum: base.rootObjNum,
          body: `<< /Type /Catalog /Pages ${pagesRef} /AcroForm ${acroRef} /DSS ${dssNum} 0 R >>`,
        },
      ],
      base.xrefOffset,
      `${base.rootObjNum} 0 R`,
      vriNum + 1
    );

    const rep = await scanPdf("dss-updated", inc.bytes);
    expect(rep.signatures).toHaveLength(1);
    expect(rep.signatures[0].changedAfterSigning).toBe(false);
    expect(rep.findings.some((f) => f.id === "history.changedAfterSigning")).toBe(false);
    expect(
      rep.findings.some(
        (f) =>
          f.id === "history.signatureEvents" &&
          f.evidence.some((e) => e.includes("Validation data added"))
      )
    ).toBe(true);
  });

  async function buildSignedBaseWithAmount() {
    const doc = await PDFDocument.create();
    doc.addPage([300, 300]);
    const sig1VRef = doc.context.register(
      doc.context.obj({
        Type: PDFName.of("Sig"),
        Name: PDFString.of("Alice"),
        M: PDFString.of("D:20260101120000Z"),
        ByteRange: [0, 100, 200, 999999],
      })
    );
    const sig1FieldRef = doc.context.register(
      doc.context.obj({
        FT: PDFName.of("Sig"),
        T: PDFString.of("Sig1"),
        V: sig1VRef,
      })
    );
    const amountFieldRef = doc.context.register(
      doc.context.obj({
        FT: PDFName.of("Tx"),
        T: PDFString.of("Amount"),
        V: PDFString.of("100"),
      })
    );
    const acroRef = doc.context.register(
      doc.context.obj({ Fields: [sig1FieldRef, amountFieldRef] })
    );
    doc.catalog.set(PDFName.of("AcroForm"), acroRef);

    const raw = await doc.save({ useObjectStreams: false });
    const text = new TextDecoder("latin1").decode(raw);
    const sig1TailLen = String(raw.byteLength - 200).padStart(6, "0");
    const bytes = toLatin1Bytes(text.replace("999999", sig1TailLen));

    const maxObjNum = Math.max(
      ...[...doc.context.enumerateIndirectObjects()].map(([r]) => r.objectNumber)
    );
    return {
      bytes,
      rootObjNum: getCatalogObjNum(doc),
      acroObjNum: acroRef.objectNumber,
      sig1FieldObjNum: sig1FieldRef.objectNumber,
      amountFieldObjNum: amountFieldRef.objectNumber,
      nextObjNum: maxObjNum + 1,
      xrefOffset: findLastStartXref(bytes),
    };
  }

  it("flags edits packed inside an /ObjStm after signing as changed after signing (3a)", async () => {
    const base = await buildSignedBaseWithAmount();
    const incDoc = await PDFDocument.load(base.bytes, {
      forIncrementalUpdate: true,
      updateMetadata: false,
    });
    const acro = incDoc.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict)!;
    const fields = acro.lookupMaybe(PDFName.of("Fields"), PDFArray)!;
    const amount = incDoc.context.lookupMaybe(fields.get(1), PDFDict)!;
    amount.set(PDFName.of("V"), PDFString.of("999999"));
    const updatedBytes = await incDoc.commit({ useObjectStreams: true });

    const rep = await scanPdf("objstm-edit", updatedBytes);
    expect(rep.signatures).toHaveLength(1);
    expect(rep.signatures[0].changedAfterSigning).toBe(true);
    expect(rep.signatures[0].postSignEvents?.some((e) => e.kind === "content-changed")).toBe(true);
    expect(rep.findings.some((f) => f.id === "history.changedAfterSigning")).toBe(true);
  });

  it("flags a countersignature revision that also modifies a form field (3b)", async () => {
    const base = await buildSignedBaseWithAmount();
    const reloaded = await PDFDocument.load(base.bytes, { updateMetadata: false });
    const pagesRef = reloaded.catalog.get(PDFName.of("Pages"))!.toString();

    const sig2VNum = base.nextObjNum;
    const sig2FieldNum = base.nextObjNum + 1;
    const placeholderLen = "000000";

    const inc = appendIncrementalUpdate(
      base.bytes,
      [
        {
          objNum: base.amountFieldObjNum,
          body: `<< /FT /Tx /T (Amount) /V (999999) >>`,
        },
        {
          objNum: sig2VNum,
          body: `<< /Type /Sig /Name (Bob) /M (D:20260102120000Z) /ByteRange [0 100 200 ${placeholderLen}] >>`,
        },
        {
          objNum: sig2FieldNum,
          body: `<< /FT /Sig /T (Sig2) /V ${sig2VNum} 0 R >>`,
        },
        {
          objNum: base.acroObjNum,
          body: `<< /Fields [${base.sig1FieldObjNum} 0 R ${base.amountFieldObjNum} 0 R ${sig2FieldNum} 0 R] >>`,
        },
        {
          objNum: base.rootObjNum,
          body: `<< /Type /Catalog /Pages ${pagesRef} /AcroForm ${base.acroObjNum} 0 R >>`,
        },
      ],
      base.xrefOffset,
      `${base.rootObjNum} 0 R`,
      sig2FieldNum + 1
    );

    const incText = new TextDecoder("latin1").decode(inc.bytes);
    const sig2TailLen = String(inc.bytes.byteLength - 200).padStart(placeholderLen.length, "0");
    const finalBytes = toLatin1Bytes(
      incText.replace(`[0 100 200 ${placeholderLen}]`, `[0 100 200 ${sig2TailLen}]`)
    );

    const rep = await scanPdf("countersig-plus-edit", finalBytes);
    expect(rep.signatures).toHaveLength(2);
    const alice = rep.signatures.find((s) => s.signerName === "Alice");
    expect(alice).toBeDefined();
    expect(alice!.changedAfterSigning).toBe(true);
    expect(alice!.postSignEvents?.some((e) => e.kind === "content-changed")).toBe(true);
    expect(rep.findings.some((f) => f.id === "history.changedAfterSigning")).toBe(true);
  });

  // --- Audit #4: Preserve visible markup annotations ---
  it("removes sticky notes but keeps visible Ink and Stamp annotations without author metadata", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([300, 300]);

    const stickyRef = doc.context.register(
      doc.context.obj({
        Type: PDFName.of("Annot"),
        Subtype: PDFName.of("Text"),
        Rect: [10, 10, 30, 30],
        T: PDFString.of("Reviewer Alice"),
        Contents: PDFString.of("Confidential sticky note"),
      })
    );
    const apStream = doc.context.register(
      PDFRawStream.of(
        doc.context.obj({
          Type: PDFName.of("XObject"),
          Subtype: PDFName.of("Form"),
          BBox: [0, 0, 50, 20],
        }),
        new TextEncoder().encode("q 1 0 0 rg 0 0 50 20 re f Q")
      )
    );
    const stampRef = doc.context.register(
      doc.context.obj({
        Type: PDFName.of("Annot"),
        Subtype: PDFName.of("Stamp"),
        Rect: [50, 50, 150, 90],
        Name: PDFName.of("Approved"),
        T: PDFString.of("Approver Bob"),
        Contents: PDFString.of("Approved internally"),
        RC: PDFString.of("<p>Rich text</p>"),
        CreationDate: PDFString.of("D:20260101000000Z"),
        M: PDFString.of("D:20260102000000Z"),
        NM: PDFString.of("stamp-1"),
        AP: doc.context.obj({ N: apStream }),
      })
    );
    const inkRef = doc.context.register(
      doc.context.obj({
        Type: PDFName.of("Annot"),
        Subtype: PDFName.of("Ink"),
        Rect: [10, 100, 120, 140],
        InkList: [[10, 100, 60, 120, 120, 140]],
        T: PDFString.of("Signer Carol"),
        Contents: PDFString.of("Hand-drawn signature"),
        AP: doc.context.obj({ N: apStream }),
      })
    );
    page.node.set(PDFName.of("Annots"), doc.context.obj([stickyRef, stampRef, inkRef]));

    const srcBytes = await doc.save();
    const before = await scanPdf("before-markup", srcBytes);
    expect(before.commentsCount).toBe(1);
    expect(before.markAuthorsCount).toBe(2);

    const src = makeSource("s1", "markup.pdf", srcBytes);
    const group: DocGroup = {
      id: "g1",
      name: "markup-clean",
      colorToken: "#2A4BD7",
      pages: [{ id: "p1", sourceId: "s1", sourcePageIndex: 0, rotation: 0, redactions: [] }],
    };
    const exported = await exportGroupsToPdfBytes([group], { s1: src }, { clean: { comments: true } });

    const outDoc = await PDFDocument.load(exported.bytes, { updateMetadata: false });
    const outAnnots = outDoc.getPage(0).node.lookupMaybe(PDFName.of("Annots"), PDFArray)!;
    expect(outAnnots.size()).toBe(2);

    const subtypes: string[] = [];
    for (let i = 0; i < outAnnots.size(); i++) {
      const d = outDoc.context.lookupMaybe(outAnnots.get(i), PDFDict)!;
      const st = d.get(PDFName.of("Subtype"))!.toString();
      subtypes.push(st);
      expect(d.has(PDFName.of("AP"))).toBe(true);
      for (const stripped of ["T", "Contents", "RC", "Popup", "CreationDate", "M", "NM"]) {
        expect(d.has(PDFName.of(stripped))).toBe(false);
      }
      if (st === "/Stamp") expect(d.get(PDFName.of("Name"))).toBe(PDFName.of("Approved"));
      if (st === "/Ink") expect(d.has(PDFName.of("InkList"))).toBe(true);
    }
    expect(subtypes.sort()).toEqual(["/Ink", "/Stamp"]);

    const after = await scanPdf("after-markup", exported.bytes);
    expect(after.commentsCount).toBe(0);
    expect(after.markAuthorsCount).toBe(0);
  });

  // --- Audit #6: Chained /Next actions & javascript: URIs ---
  it("detects and removes chained /Next JavaScript actions and javascript: URIs", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([300, 300]);

    const jsNext = doc.context.register(
      doc.context.obj({
        S: PDFName.of("JavaScript"),
        JS: PDFString.of("app.alert('boom')"),
      })
    );
    const goToLink = doc.context.register(
      doc.context.obj({
        Type: PDFName.of("Annot"),
        Subtype: PDFName.of("Link"),
        Rect: [10, 10, 100, 30],
        A: doc.context.obj({
          S: PDFName.of("GoTo"),
          D: [page.ref, PDFName.of("Fit")],
          Next: jsNext,
        }),
      })
    );
    const jsUriLink = doc.context.register(
      doc.context.obj({
        Type: PDFName.of("Annot"),
        Subtype: PDFName.of("Link"),
        Rect: [10, 50, 100, 70],
        A: doc.context.obj({
          S: PDFName.of("URI"),
          URI: PDFString.of("  JavaScript:alert(1)"),
        }),
      })
    );
    page.node.set(PDFName.of("Annots"), doc.context.obj([goToLink, jsUriLink]));

    const beforeBytes = await doc.save();
    const before = await scanPdf("js-chain", beforeBytes);
    expect(before.hasJavascript).toBe(true);

    cleanHiddenData(doc, { javascript: true });
    const goToDict = doc.context.lookupMaybe(goToLink, PDFDict)!;
    const goToAction = goToDict.lookupMaybe(PDFName.of("A"), PDFDict)!;
    expect(goToAction.get(PDFName.of("S"))).toBe(PDFName.of("GoTo"));
    expect(goToAction.has(PDFName.of("Next"))).toBe(false);

    const jsUriDict = doc.context.lookupMaybe(jsUriLink, PDFDict)!;
    expect(jsUriDict.has(PDFName.of("A"))).toBe(false);

    const after = await scanPdf("js-chain-clean", await doc.save());
    expect(after.hasJavascript).toBe(false);
  });
});
