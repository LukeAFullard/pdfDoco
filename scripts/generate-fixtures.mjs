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

console.log("Generating pdfDoco test fixtures...");
await generateGeomFixtures();
await generateContentFixtures();
await generateSecurityFixtures();
await generateFormFixture("forms-a.pdf", "Form A — Applicant Details", "Alice Smith");
await generateFormFixture("forms-b.pdf", "Form B — Co-Applicant Details", "Bob Jones");
console.log("Done.");
