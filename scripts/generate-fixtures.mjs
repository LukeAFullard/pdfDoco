import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { zlibSync } from "fflate";
import {
  PDFDocument,
  PDFName,
  PDFString,
  PDFArray,
  StandardFonts,
  degrees,
  rgb,
} from "@cantoo/pdf-lib";

const OUT_DIR = join(process.cwd(), "tests", "fixtures");
mkdirSync(OUT_DIR, { recursive: true });

function save(name, bytes) {
  writeFileSync(join(OUT_DIR, name), bytes);
  console.log(`  generated ${name} (${bytes.length} bytes)`);
}

/** Tiny pure-JS PNG encoder (solid color RGB) so fixtures require zero image deps. */
function makeSolidPng(width, height, r, g, b) {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const typeBuf = Buffer.from(type, "ascii");
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([typeBuf, data]);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([lenBuf, body, crcBuf]);
  };

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  // Draw a subtle border + diagonal stripe pattern so pages are visually distinct
  const raw = new Uint8Array((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (width * 3 + 1);
    raw[rowStart] = 0; // filter none
    for (let x = 0; x < width; x++) {
      const idx = rowStart + 1 + x * 3;
      const isBorder = x < 8 || y < 8 || x >= width - 8 || y >= height - 8;
      const isBar = y > height * 0.2 && y < height * 0.25 && x > 40 && x < width - 40;
      const isBar2 = y > height * 0.35 && y < height * 0.38 && x > 40 && x < width * 0.7;
      if (isBorder || isBar || isBar2) {
        raw[idx] = 40;
        raw[idx + 1] = 50;
        raw[idx + 2] = 65;
      } else {
        raw[idx] = r;
        raw[idx + 1] = g;
        raw[idx + 2] = b;
      }
    }
  }
  const idat = Buffer.from(zlibSync(raw));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function drawMarkers(page, font, box) {
  const { x, y, width, height } = box;
  page.drawText("TOPLEFT", { x: x + 36, y: y + height - 54, size: 14, font, color: rgb(0, 0, 0) });
  page.drawText("CENTER", {
    x: x + width / 2 - 28,
    y: y + height / 2,
    size: 14,
    font,
    color: rgb(0, 0, 0),
  });
  page.drawText("BOTRIGHT", { x: x + width - 110, y: y + 40, size: 14, font, color: rgb(0, 0, 0) });
}

async function generateGeomFixtures() {
  // 1. geom-rotations.pdf
  {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (const rot of [0, 90, 180, 270]) {
      const page = doc.addPage([600, 800]);
      drawMarkers(page, font, { x: 0, y: 0, width: 600, height: 800 });
      page.drawText(`ROT_${rot}`, { x: 250, y: 700, size: 16, font });
      page.setRotation(degrees(rot));
    }
    save("geom-rotations.pdf", await doc.save());
  }

  // 2. geom-nonzero-origin.pdf
  {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([600, 800]);
    page.setMediaBox(50, 100, 600, 800); // [50, 100, 650, 900]
    drawMarkers(page, font, { x: 50, y: 100, width: 600, height: 800 });
    save("geom-nonzero-origin.pdf", await doc.save());
  }

  // 3. geom-cropped.pdf
  {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([612, 792]);
    page.setMediaBox(0, 0, 612, 792);
    page.setCropBox(72, 72, 468, 648); // [72, 72, 540, 720]
    page.drawText("INSIDE_TL", { x: 100, y: 690, size: 14, font });
    page.drawText("CENTER", { x: 270, y: 396, size: 14, font });
    page.drawText("INSIDE_BR", { x: 430, y: 100, size: 14, font });
    page.drawText("OUTSIDE_MARGIN", { x: 16, y: 755, size: 12, font, color: rgb(0.7, 0.2, 0.2) });
    save("geom-cropped.pdf", await doc.save());
  }

  // 4. geom-cropped-rotated.pdf
  {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([600, 800]);
    page.setMediaBox(40, 60, 600, 800); // [40, 60, 640, 860]
    page.setCropBox(100, 140, 480, 640); // [100, 140, 580, 780]
    page.drawText("INSIDE_TL", { x: 130, y: 730, size: 14, font });
    page.drawText("CENTER", { x: 310, y: 460, size: 14, font });
    page.drawText("INSIDE_BR", { x: 460, y: 170, size: 14, font });
    page.drawText("OUTSIDE_MARGIN", { x: 50, y: 820, size: 12, font });
    page.setRotation(degrees(90));
    save("geom-cropped-rotated.pdf", await doc.save());
  }

  // 5. geom-mixed-sizes.pdf
  {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p1 = doc.addPage([612, 792]);
    p1.drawText("Letter Portrait (612x792)", { x: 72, y: 700, size: 18, font });
    const p2 = doc.addPage([842, 595]);
    p2.drawText("A4 Landscape (842x595)", { x: 72, y: 500, size: 18, font });
    const p3 = doc.addPage([300, 400]);
    p3.drawText("Card (300x400)", { x: 40, y: 340, size: 14, font });
    save("geom-mixed-sizes.pdf", await doc.save());
  }
}

async function generateContentFixtures() {
  // 6. content-multipage-headers.pdf (with internal link p1 -> p5 and PDF outline bookmarks)
  {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const pages = [];

    for (let i = 1; i <= 8; i++) {
      const page = doc.addPage([612, 792]);
      pages.push(page);
      // Running header & footer
      page.drawText("Quarterly Report 2026", { x: 72, y: 750, size: 10, font, color: rgb(0.4, 0.4, 0.4) });
      page.drawText(`Page ${i} of 8`, { x: 275, y: 36, size: 10, font, color: rgb(0.4, 0.4, 0.4) });

      page.drawText(`Section ${i}: Overview`, { x: 72, y: 690, size: 18, font: bold });
      page.drawText(
        `This is body paragraph content on page ${i}. Keyword marker: alpha-${i}.`,
        { x: 72, y: 650, size: 12, font }
      );
      if (i === 1) {
        page.drawText("Jump to Section 5 (internal link)", {
          x: 72,
          y: 610,
          size: 12,
          font,
          color: rgb(0.16, 0.29, 0.84),
        });
      }
      if (i === 5) {
        page.drawText("Target milestone reached on page five. Invoice #402.", {
          x: 72,
          y: 610,
          size: 12,
          font,
        });
      }
    }

    // Internal GoTo link annotation on page 1 -> page 5
    const linkAnnot = doc.context.obj({
      Type: "Annot",
      Subtype: "Link",
      Rect: [72, 606, 280, 626],
      Border: [0, 0, 0],
      Dest: [pages[4].ref, PDFName.of("Fit")],
    });
    const linkRef = doc.context.register(linkAnnot);
    pages[0].node.set(PDFName.of("Annots"), doc.context.obj([linkRef]));

    // External URI link annotation on page 1
    const extAnnot = doc.context.obj({
      Type: "Annot",
      Subtype: "Link",
      Rect: [72, 570, 260, 590],
      Border: [0, 0, 0],
      A: {
        S: "URI",
        URI: PDFString.of("https://example.com/report"),
      },
    });
    pages[0].node.lookup(PDFName.of("Annots"), PDFArray).push(doc.context.register(extAnnot));
    pages[0].drawText("External report link", {
      x: 72,
      y: 575,
      size: 12,
      font,
      color: rgb(0.16, 0.29, 0.84),
    });

    // PDF Outlines (bookmarks: Section 1, Section 5, Section 8)
    const itemRefs = [];
    const outlineTargets = [
      { title: "Introduction (Section 1)", pageRef: pages[0].ref },
      { title: "Financials (Section 5)", pageRef: pages[4].ref },
      { title: "Appendix (Section 8)", pageRef: pages[7].ref },
    ];
    const outlineDict = doc.context.obj({ Type: "Outlines", Count: outlineTargets.length });
    const outlineRef = doc.context.register(outlineDict);

    for (const target of outlineTargets) {
      const itemDict = doc.context.obj({
        Title: PDFString.of(target.title),
        Parent: outlineRef,
        Dest: [target.pageRef, PDFName.of("Fit")],
      });
      itemRefs.push(doc.context.register(itemDict));
    }
    for (let i = 0; i < itemRefs.length; i++) {
      const dict = doc.context.lookup(itemRefs[i]);
      if (i > 0) dict.set(PDFName.of("Prev"), itemRefs[i - 1]);
      if (i < itemRefs.length - 1) dict.set(PDFName.of("Next"), itemRefs[i + 1]);
    }
    outlineDict.set(PDFName.of("First"), itemRefs[0]);
    outlineDict.set(PDFName.of("Last"), itemRefs[itemRefs.length - 1]);
    doc.catalog.set(PDFName.of("Outlines"), outlineRef);

    save("content-multipage-headers.pdf", await doc.save());
  }

  // 7. content-scan-only.pdf
  {
    const doc = await PDFDocument.create();
    const img1 = await doc.embedPng(makeSolidPng(300, 400, 244, 244, 240));
    const img2 = await doc.embedPng(makeSolidPng(300, 400, 238, 240, 245));
    const p1 = doc.addPage([600, 800]);
    p1.drawImage(img1, { x: 0, y: 0, width: 600, height: 800 });
    const p2 = doc.addPage([600, 800]);
    p2.drawImage(img2, { x: 0, y: 0, width: 600, height: 800 });
    save("content-scan-only.pdf", await doc.save());
  }
}

async function generateSecurityFixtures() {
  // 8. security-user-pw.pdf (AES-256 user password "secret123")
  {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([612, 792]);
    page.drawText("Confidential content protected by user password.", { x: 72, y: 700, size: 16, font });
    doc.encrypt({
      userPassword: "secret123",
      ownerPassword: "ownerPassword456",
      permissions: { printing: "lowResolution", modifying: false, copying: false },
    });
    save("security-user-pw.pdf", await doc.save());
  }

  // 9. security-owner-only.pdf (empty user password, owner password "owner123")
  {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([612, 792]);
    page.drawText("Readable without prompt, restricted permissions.", { x: 72, y: 700, size: 16, font });
    doc.encrypt({
      userPassword: "",
      ownerPassword: "owner123",
      permissions: { printing: "lowResolution", modifying: false, copying: false },
    });
    save("security-owner-only.pdf", await doc.save());
  }
}

async function generateFormFixture(fileName, label, defaultName) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  const form = doc.getForm();

  page.drawText(label, { x: 72, y: 730, size: 18, font });

  page.drawText("Full Name:", { x: 72, y: 675, size: 12, font });
  const nameField = form.createTextField("full_name");
  nameField.setText(defaultName);
  nameField.addToPage(page, { x: 160, y: 665, width: 220, height: 26 });

  page.drawText("I agree:", { x: 72, y: 625, size: 12, font });
  const agreeBox = form.createCheckBox("agree");
  agreeBox.check();
  agreeBox.addToPage(page, { x: 160, y: 620, width: 20, height: 20 });

  page.drawText("Tier:", { x: 72, y: 575, size: 12, font });
  const radio = form.createRadioGroup("tier");
  radio.addOptionToPage("basic", page, { x: 160, y: 570, width: 18, height: 18 });
  page.drawText("Basic", { x: 186, y: 574, size: 11, font });
  radio.addOptionToPage("pro", page, { x: 250, y: 570, width: 18, height: 18 });
  page.drawText("Pro", { x: 276, y: 574, size: 11, font });
  radio.select("pro");

  // Ensure NeedsAppearances is set consistently
  form.acroForm.dict.set(PDFName.of("NeedAppearances"), doc.context.obj(true));
  doc.catalog.set(PDFName.of("Pages"), doc.catalog.lookup(PDFName.of("Pages")));
  save(fileName, await doc.save());
}

async function generateExpandedFixtures() {
  // 10. content-table.pdf (5-row x 4-column table with rules)
  {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const page = doc.addPage([612, 792]);

    const xCols = [72, 232, 332, 432, 532];
    const yRows = [680, 650, 620, 590, 560, 530];
    const data = [
      ["Item", "Q1", "Q2", "Total"],
      ["Widgets", "120", "140", "260"],
      ["Gadgets", "85", "95", "180"],
      ["Services", "210", "240", "450"],
      ["Totals", "415", "475", "890"],
    ];

    page.drawText("Quarterly Sales Summary", { x: 72, y: 715, size: 16, font: bold });
    for (const y of yRows) {
      page.drawLine({
        start: { x: xCols[0], y },
        end: { x: xCols[xCols.length - 1], y },
        thickness: 1,
        color: rgb(0.2, 0.2, 0.2),
      });
    }
    for (const x of xCols) {
      page.drawLine({
        start: { x, y: yRows[0] },
        end: { x, y: yRows[yRows.length - 1] },
        thickness: 1,
        color: rgb(0.2, 0.2, 0.2),
      });
    }
    for (let r = 0; r < data.length; r++) {
      const f = r === 0 || r === data.length - 1 ? bold : font;
      for (let c = 0; c < data[r].length; c++) {
        page.drawText(data[r][c], {
          x: xCols[c] + 10,
          y: yRows[r + 1] + 10,
          size: 11,
          font: f,
        });
      }
    }
    save("content-table.pdf", await doc.save());
  }

  // 11. content-math.pdf
  {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const mono = await doc.embedFont(StandardFonts.Courier);
    const page = doc.addPage([612, 792]);
    page.drawText("Physics and Calculus Notes", { x: 72, y: 720, size: 16, font });
    page.drawText("E = mc^2", { x: 72, y: 660, size: 14, font: mono });
    page.drawText("f(x) = (a + b) / c", { x: 72, y: 620, size: 14, font: mono });
    page.drawText("sum_{i=1}^n x_i = 1", { x: 72, y: 580, size: 14, font: mono });
    save("content-math.pdf", await doc.save());
  }

  // 12. content-cjk.pdf (minimal glyphless Type0 Identity-H font + /ToUnicode CMap)
  {
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    const text = "東京都の報告書 2026年 売上合計";
    const uniqueCps = [...new Set([...text].map((ch) => ch.codePointAt(0)))];
    const cidByCp = new Map();
    const mappings = [];
    let cid = 1;
    for (const cp of uniqueCps) {
      cidByCp.set(cp, cid);
      const cidHex = cid.toString(16).toUpperCase().padStart(4, "0");
      const uniHex = cp.toString(16).toUpperCase().padStart(4, "0");
      mappings.push(`<${cidHex}> <${uniHex}>`);
      cid++;
    }
    const cmap = [
      "/CIDInit /ProcSet findresource begin",
      "12 dict begin",
      "begincmap",
      "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
      "/CMapName /Adobe-Identity-UCS def",
      "/CMapType 2 def",
      "1 begincodespacerange",
      "<0000> <FFFF>",
      "endcodespacerange",
      `${mappings.length} beginbfchar`,
      ...mappings,
      "endbfchar",
      "endcmap",
      "CMapName currentdict /CMap defineresource pop",
      "end",
      "end",
    ].join("\n");

    const toUnicodeRef = doc.context.register(doc.context.flateStream(cmap));
    const fontDescRef = doc.context.register(
      doc.context.obj({
        Type: "FontDescriptor",
        FontName: "FixtureCJK",
        Flags: 4,
        FontBBox: [0, 0, 1000, 1000],
        ItalicAngle: 0,
        Ascent: 800,
        Descent: -200,
        CapHeight: 700,
        StemV: 80,
      })
    );
    const descendantRef = doc.context.register(
      doc.context.obj({
        Type: "Font",
        Subtype: "CIDFontType2",
        BaseFont: "FixtureCJK",
        CIDSystemInfo: doc.context.obj({
          Registry: "Adobe",
          Ordering: "Identity",
          Supplement: 0,
        }),
        FontDescriptor: fontDescRef,
        DW: 1000,
        CIDToGIDMap: "Identity",
      })
    );
    const type0Ref = doc.context.register(
      doc.context.obj({
        Type: "Font",
        Subtype: "Type0",
        BaseFont: "FixtureCJK",
        Encoding: "Identity-H",
        DescendantFonts: doc.context.obj([descendantRef]),
        ToUnicode: toUnicodeRef,
      })
    );
    const fontKey = page.node.newFontDictionary("FixtureCJK", type0Ref);
    const hex = [...text]
      .map((ch) => cidByCp.get(ch.codePointAt(0)).toString(16).toUpperCase().padStart(4, "0"))
      .join("");
    const contentStream = doc.context.flateStream(
      `BT /${fontKey.decodeText()} 16 Tf 1 0 0 1 72 700 Tm <${hex}> Tj ET`
    );
    page.node.set(PDFName.of("Contents"), doc.context.register(contentStream));
    save("content-cjk.pdf", await doc.save());
  }

  // 13. content-scan-with-text.pdf (full-page image + invisible 3 Tr scanner text layer)
  {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const img = await doc.embedPng(makeSolidPng(300, 400, 246, 246, 242));
    const page = doc.addPage([600, 800]);
    page.drawImage(img, { x: 0, y: 0, width: 600, height: 800 });
    const fontKey = page.node.newFontDictionary("FScan", font.ref);
    const invStream = doc.context.flateStream(
      [
        "q BT 3 Tr",
        `/${fontKey.decodeText()} 12 Tf`,
        "1 0 0 1 72 700 Tm (Scanned Invoice 90210 billed to Acme Corporation for quarterly services.) Tj",
        "1 0 0 1 72 678 Tm (Total amount due is 1450.00 dollars payable within thirty days.) Tj",
        "ET Q",
      ].join(" ")
    );
    page.node.addContentStream(doc.context.register(invStream));
    save("content-scan-with-text.pdf", await doc.save());
  }

  // 14. security-signed.pdf (/FT /Sig signature widget + /SigFlags 3)
  {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([612, 792]);
    page.drawText("Digitally Signed Agreement", { x: 72, y: 700, size: 18, font });
    page.drawText("Signed by: Example Authority", { x: 72, y: 660, size: 12, font });

    const sigDict = doc.context.obj({
      Type: "Sig",
      Filter: "Adobe.PPKLite",
      SubFilter: "adbe.pkcs7.detached",
      Name: PDFString.of("Example Authority"),
      M: PDFString.of("D:20260101000000Z"),
      ByteRange: [0, 100, 200, 100],
      Contents: PDFString.of("000000"),
    });
    const sigRef = doc.context.register(sigDict);
    const widgetDict = doc.context.obj({
      Type: "Annot",
      Subtype: "Widget",
      FT: "Sig",
      T: PDFString.of("Signature1"),
      Rect: [72, 580, 260, 625],
      F: 132,
      P: page.ref,
      V: sigRef,
    });
    const widgetRef = doc.context.register(widgetDict);
    page.node.set(PDFName.of("Annots"), doc.context.obj([widgetRef]));
    const acroForm = doc.context.obj({
      Fields: doc.context.obj([widgetRef]),
      SigFlags: 3,
    });
    doc.catalog.set(PDFName.of("AcroForm"), doc.context.register(acroForm));
    save("security-signed.pdf", await doc.save());
  }

  // 15. edge-incremental.pdf (two-revision incremental PDF with %%EOF twice)
  {
    const rev1Body = "BT /Helvetica 18 Tf 72 700 Td (OLD_SECRET_REV1) Tj ET\n";
    const rev2Body = "BT /Helvetica 18 Tf 72 700 Td (PUBLIC_REV2_TEXT) Tj ET\n";
    const objs = [
      `1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`,
      `2 0 obj\n<< /Type /Pages /Kids [ 3 0 R ] /Count 1 >>\nendobj\n`,
      `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [ 0 0 612 792 ] /Resources << /Font << /Helvetica 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`,
      `4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`,
      `5 0 obj\n<< /Length ${rev1Body.length} >>\nstream\n${rev1Body}endstream\nendobj\n`,
    ];
    let rev1 = "%PDF-1.6\n";
    const offsets = [0];
    for (const o of objs) {
      offsets.push(Buffer.byteLength(rev1, "latin1"));
      rev1 += o;
    }
    const xref1 = Buffer.byteLength(rev1, "latin1");
    rev1 += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
    for (let i = 1; i < offsets.length; i++) {
      rev1 += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
    }
    rev1 += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref1}\n%%EOF\n`;

    const offsetPage2 = Buffer.byteLength(rev1, "latin1");
    const page2Obj = `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [ 0 0 612 792 ] /Resources << /Font << /Helvetica 4 0 R >> >> /Contents 6 0 R >>\nendobj\n`;
    const offsetContents2 = offsetPage2 + Buffer.byteLength(page2Obj, "latin1");
    const contents2Obj = `6 0 obj\n<< /Length ${rev2Body.length} >>\nstream\n${rev2Body}endstream\nendobj\n`;
    const xref2 = offsetContents2 + Buffer.byteLength(contents2Obj, "latin1");
    const pad10 = (n) => String(n).padStart(10, "0");

    const rev2 =
      page2Obj +
      contents2Obj +
      `xref\n3 1\n${pad10(offsetPage2)} 00000 n \n6 1\n${pad10(offsetContents2)} 00000 n \n` +
      `trailer\n<< /Size 7 /Root 1 0 R /Prev ${xref1} >>\nstartxref\n${xref2}\n%%EOF\n`;

    save("edge-incremental.pdf", Buffer.from(rev1 + rev2, "latin1"));
  }

  // 16. edge-broken-xref.pdf (startxref offset shifted by +17 bytes)
  {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([612, 792]);
    page.drawText("Recovered after broken xref", { x: 72, y: 700, size: 16, font });
    const clean = await doc.save({ useObjectStreams: false });
    const text = Buffer.from(clean).toString("latin1");
    const broken = text.replace(
      /startxref\s+(\d+)(\s+%%EOF\s*)$/,
      (_, offset, tail) => `startxref\n${Number(offset) + 17}${tail}`
    );
    save("edge-broken-xref.pdf", Buffer.from(broken, "latin1"));
  }

  // 17. edge-linearized.pdf (valid minimal PDF with /Linearized 1 header object)
  {
    const objs = [
      `1 0 obj\n<< /Linearized 1 /L 0 /H [ 0 0 ] /O 4 /E 0 /N 1 /T 0 >>\nendobj\n`,
      `2 0 obj\n<< /Type /Catalog /Pages 3 0 R >>\nendobj\n`,
      `3 0 obj\n<< /Type /Pages /Kids [ 4 0 R ] /Count 1 >>\nendobj\n`,
      `4 0 obj\n<< /Type /Page /Parent 3 0 R /MediaBox [ 0 0 612 792 ] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>\nendobj\n`,
      `5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`,
      (() => {
        const s = "BT /F1 16 Tf 72 700 Td (Linearized Document Sample) Tj ET\n";
        return `6 0 obj\n<< /Length ${s.length} >>\nstream\n${s}endstream\nendobj\n`;
      })(),
    ];
    let pdf = "%PDF-1.6\n";
    const offsets = [0];
    for (const o of objs) {
      offsets.push(Buffer.byteLength(pdf, "latin1"));
      pdf += o;
    }
    const xrefPos = Buffer.byteLength(pdf, "latin1");
    pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
    for (let i = 1; i < offsets.length; i++) {
      pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
    }
    pdf += `trailer\n<< /Size ${offsets.length} /Root 2 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
    save("edge-linearized.pdf", Buffer.from(pdf, "latin1"));
  }

  // 18. forms-calculated.pdf (AcroForm with /CO calculation order + /AA /C JS action)
  {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([612, 792]);
    const form = doc.getForm();

    page.drawText("Calculated Invoice Form", { x: 72, y: 730, size: 18, font });
    const qty = form.createTextField("qty");
    qty.setText("6");
    qty.addToPage(page, { x: 160, y: 660, width: 100, height: 24 });
    page.drawText("Qty:", { x: 72, y: 668, size: 12, font });

    const price = form.createTextField("price");
    price.setText("7");
    price.addToPage(page, { x: 160, y: 620, width: 100, height: 24 });
    page.drawText("Price:", { x: 72, y: 628, size: 12, font });

    const total = form.createTextField("total");
    total.setText("42");
    total.addToPage(page, { x: 160, y: 580, width: 100, height: 24 });
    page.drawText("Total:", { x: 72, y: 588, size: 12, font });

    total.acroField.dict.set(
      PDFName.of("AA"),
      doc.context.obj({
        C: {
          S: "JavaScript",
          JS: PDFString.of(
            'event.value = Number(this.getField("qty").value) * Number(this.getField("price").value);'
          ),
        },
      })
    );
    form.acroForm.dict.set(PDFName.of("CO"), doc.context.obj([total.acroField.ref]));
    form.acroForm.dict.set(PDFName.of("NeedAppearances"), doc.context.obj(true));
    save("forms-calculated.pdf", await doc.save());
  }
}

console.log("Generating pdfDoco test fixtures...");
await generateGeomFixtures();
await generateContentFixtures();
await generateSecurityFixtures();
await generateFormFixture("forms-a.pdf", "Form A — Applicant Details", "Alice Smith");
await generateFormFixture("forms-b.pdf", "Form B — Co-Applicant Details", "Bob Jones");
await generateExpandedFixtures();
console.log("Done.");
