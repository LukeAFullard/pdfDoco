import { describe, expect, it } from "vitest";
import { PDFDocument, PDFName, PDFRawStream, PDFString } from "@cantoo/pdf-lib";
import { sweepUnreachableObjects, writeFreshTrailerId } from "./pdfObjectWalk";

describe("pdfObjectWalk", () => {
  it("sweeps orphaned /PieceInfo stream objects so marker text is absent from bytes", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([200, 200]);

    const marker = "ORPHAN_PIECEINFO_SECRET_MARKER_987654";
    const payload = new TextEncoder().encode(marker);
    const pieceStream = PDFRawStream.of(doc.context.obj({}), payload);
    const pieceRef = doc.context.register(pieceStream);
    doc.catalog.set(
      PDFName.of("PieceInfo"),
      doc.context.obj({ MyApp: doc.context.obj({ Private: pieceRef }) })
    );

    // Confirm marker is present before removing key & sweeping
    const beforeBytes = await doc.save({ useObjectStreams: false });
    expect(new TextDecoder("latin1").decode(beforeBytes)).toContain(marker);

    // Deleting only the key leaves the orphan indirect object unless swept
    doc.catalog.delete(PDFName.of("PieceInfo"));
    const unsweptBytes = await doc.save({ useObjectStreams: false });
    expect(new TextDecoder("latin1").decode(unsweptBytes)).toContain(marker);

    // Sweep removes the unreachable object cleanly
    const removed = sweepUnreachableObjects(doc);
    expect(removed).toBeGreaterThanOrEqual(1);
    const sweptBytes = await doc.save({ useObjectStreams: false });
    expect(new TextDecoder("latin1").decode(sweptBytes)).not.toContain(marker);
  });

  it("writes a fresh random 16-byte trailer /ID pair", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([200, 200]);
    doc.catalog.set(PDFName.of("Lang"), PDFString.of("en-GB"));

    writeFreshTrailerId(doc);
    const id1 = doc.context.trailerInfo.ID;
    expect(id1).toBeDefined();

    const saved = await doc.save({ useObjectStreams: false });
    const text = new TextDecoder("latin1").decode(saved);
    const match = text.match(/\/ID\s*\[\s*<([0-9A-Fa-f]{32})>\s*<([0-9A-Fa-f]{32})>\s*\]/);
    expect(match).not.toBeNull();
    expect(match![1]).toBe(match![2]);

    // Writing again produces a different random ID
    writeFreshTrailerId(doc);
    const id2 = doc.context.trailerInfo.ID;
    const saved2 = await doc.save({ useObjectStreams: false });
    const text2 = new TextDecoder("latin1").decode(saved2);
    const match2 = text2.match(/\/ID\s*\[\s*<([0-9A-Fa-f]{32})>\s*<([0-9A-Fa-f]{32})>\s*\]/);
    expect(match2).not.toBeNull();
    expect(match2![1]).not.toBe(match![1]);
    expect(id2).toBeDefined();
    expect(id2).not.toBe(id1);
  });
});
