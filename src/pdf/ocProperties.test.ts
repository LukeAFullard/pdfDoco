import { describe, expect, it } from "vitest";
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFRawStream,
  PDFRef,
  PDFString,
} from "@cantoo/pdf-lib";
import { preserveOcProperties, tagSourceOcgs } from "./ocProperties";

function decodeName(dict: PDFDict): string {
  const n = dict.get(PDFName.of("Name"));
  if (n instanceof PDFString || n instanceof PDFHexString) return n.decodeText();
  return "";
}

function getOcgStateMap(doc: PDFDocument): Array<{ name: string; state: "OFF" | "ON" | "UNSET" }> {
  const ocProps = doc.catalog.lookupMaybe(PDFName.of("OCProperties"), PDFDict);
  expect(ocProps).toBeDefined();
  const ocgs = ocProps!.lookupMaybe(PDFName.of("OCGs"), PDFArray);
  expect(ocgs).toBeDefined();
  const d = ocProps!.lookupMaybe(PDFName.of("D"), PDFDict);
  const offKeys = new Set<string>();
  const onKeys = new Set<string>();
  const offArr = d?.lookupMaybe(PDFName.of("OFF"), PDFArray);
  if (offArr) {
    for (let i = 0; i < offArr.size(); i++) {
      const r = offArr.get(i);
      if (r instanceof PDFRef) offKeys.add(r.toString());
    }
  }
  const onArr = d?.lookupMaybe(PDFName.of("ON"), PDFArray);
  if (onArr) {
    for (let i = 0; i < onArr.size(); i++) {
      const r = onArr.get(i);
      if (r instanceof PDFRef) onKeys.add(r.toString());
    }
  }

  const out: Array<{ name: string; state: "OFF" | "ON" | "UNSET" }> = [];
  for (let i = 0; i < ocgs!.size(); i++) {
    const r = ocgs!.get(i);
    if (!(r instanceof PDFRef)) continue;
    const dict = doc.context.lookupMaybe(r, PDFDict);
    if (!dict) continue;
    const key = r.toString();
    out.push({
      name: decodeName(dict),
      state: offKeys.has(key) ? "OFF" : onKeys.has(key) ? "ON" : "UNSET",
    });
  }
  return out;
}

describe("ocProperties object-identity preservation", () => {
  it("keeps a hidden OCG inside a Form XObject OFF after copyPages", async () => {
    const src = await PDFDocument.create();
    const page = src.addPage([200, 200]);

    const ocgRef = src.context.register(
      src.context.obj({
        Type: PDFName.of("OCG"),
        Name: PDFString.of("FormLayer"),
      })
    );
    const formDict = src.context.obj({
      Type: PDFName.of("XObject"),
      Subtype: PDFName.of("Form"),
      BBox: [0, 0, 100, 100],
      Resources: src.context.obj({
        Properties: src.context.obj({ MC0: ocgRef }),
      }),
    });
    const formStream = PDFRawStream.of(
      formDict,
      new TextEncoder().encode("/OC /MC0 BDC EMC")
    );
    const formRef = src.context.register(formStream);

    page.node.set(
      PDFName.of("Resources"),
      src.context.obj({
        XObject: src.context.obj({ Fm1: formRef }),
      })
    );
    src.catalog.set(
      PDFName.of("OCProperties"),
      src.context.obj({
        OCGs: [ocgRef],
        D: src.context.obj({ BaseState: PDFName.of("ON"), OFF: [ocgRef] }),
      })
    );

    const out = await PDFDocument.create();
    tagSourceOcgs(src, "src-form");
    const [copied] = await out.copyPages(src, [0]);
    out.addPage(copied);
    preserveOcProperties(out);

    const states = getOcgStateMap(out);
    expect(states).toEqual([{ name: "FormLayer", state: "OFF" }]);

    const bytes = await out.save({ useObjectStreams: false });
    expect(new TextDecoder().decode(bytes)).not.toContain("PDFDocoOC");
  });

  it("keeps an image XObject with /OC -> OFF hidden after copyPages", async () => {
    const src = await PDFDocument.create();
    const page = src.addPage([200, 200]);

    const ocgRef = src.context.register(
      src.context.obj({
        Type: PDFName.of("OCG"),
        Name: PDFString.of("SecretImageLayer"),
      })
    );
    const imgDict = src.context.obj({
      Type: PDFName.of("XObject"),
      Subtype: PDFName.of("Image"),
      Width: 1,
      Height: 1,
      ColorSpace: PDFName.of("DeviceRGB"),
      BitsPerComponent: 8,
      OC: ocgRef,
    });
    const imgRef = src.context.register(
      PDFRawStream.of(imgDict, new Uint8Array([255, 0, 0]))
    );
    page.node.set(
      PDFName.of("Resources"),
      src.context.obj({
        XObject: src.context.obj({ Im1: imgRef }),
      })
    );
    src.catalog.set(
      PDFName.of("OCProperties"),
      src.context.obj({
        OCGs: [ocgRef],
        D: src.context.obj({ BaseState: PDFName.of("ON"), OFF: [ocgRef] }),
      })
    );

    const out = await PDFDocument.create();
    tagSourceOcgs(src, "src-img");
    const [copied] = await out.copyPages(src, [0]);
    out.addPage(copied);
    preserveOcProperties(out);

    expect(getOcgStateMap(out)).toEqual([{ name: "SecretImageLayer", state: "OFF" }]);

    const bytes = await out.save({ useObjectStreams: false });
    expect(new TextDecoder().decode(bytes)).not.toContain("PDFDocoOC");
  });

  it("preserves independent states when merging two sources with same-named layers", async () => {
    const makeSource = async (state: "OFF" | "ON") => {
      const doc = await PDFDocument.create();
      const page = doc.addPage([200, 200]);
      const ocgRef = doc.context.register(
        doc.context.obj({
          Type: PDFName.of("OCG"),
          Name: PDFString.of("Notes"),
        })
      );
      page.node.set(
        PDFName.of("Resources"),
        doc.context.obj({
          Properties: doc.context.obj({ MC0: ocgRef }),
        })
      );
      const dDict = doc.context.obj(
        state === "OFF"
          ? { BaseState: PDFName.of("ON"), OFF: [ocgRef] }
          : { BaseState: PDFName.of("ON"), ON: [ocgRef] }
      );
      doc.catalog.set(
        PDFName.of("OCProperties"),
        doc.context.obj({
          OCGs: [ocgRef],
          D: dDict,
        })
      );
      return doc;
    };

    const srcA = await makeSource("OFF");
    const srcB = await makeSource("ON");

    const out = await PDFDocument.create();
    tagSourceOcgs(srcA, "src-a");
    const [pA] = await out.copyPages(srcA, [0]);
    out.addPage(pA);

    tagSourceOcgs(srcB, "src-b");
    const [pB] = await out.copyPages(srcB, [0]);
    out.addPage(pB);

    preserveOcProperties(out);

    const states = getOcgStateMap(out);
    expect(states).toHaveLength(2);
    expect(states.filter((s) => s.name === "Notes" && s.state === "OFF")).toHaveLength(1);
    expect(states.filter((s) => s.name === "Notes" && s.state === "ON")).toHaveLength(1);

    const bytes = await out.save({ useObjectStreams: false });
    expect(new TextDecoder().decode(bytes)).not.toContain("PDFDocoOC");
  });

  it("handles /BaseState /OFF and /OCMD references and strips markers everywhere", async () => {
    const src = await PDFDocument.create();
    const page = src.addPage([200, 200]);

    const hiddenRef = src.context.register(
      src.context.obj({ Type: PDFName.of("OCG"), Name: PDFString.of("DefaultOff") })
    );
    const shownRef = src.context.register(
      src.context.obj({ Type: PDFName.of("OCG"), Name: PDFString.of("ExplicitOn") })
    );
    const ocmdRef = src.context.register(
      src.context.obj({
        Type: PDFName.of("OCMD"),
        OCGs: [hiddenRef, shownRef],
      })
    );
    page.node.set(
      PDFName.of("Resources"),
      src.context.obj({
        Properties: src.context.obj({ M0: ocmdRef }),
      })
    );
    src.catalog.set(
      PDFName.of("OCProperties"),
      src.context.obj({
        OCGs: [hiddenRef, shownRef],
        D: src.context.obj({ BaseState: PDFName.of("OFF"), ON: [shownRef] }),
      })
    );

    const out = await PDFDocument.create();
    tagSourceOcgs(src, "src-ocmd");
    const [copied] = await out.copyPages(src, [0]);
    out.addPage(copied);

    // Also add an unreachable tagged dict to verify markers are deleted even if unreachable
    const orphanRef = out.context.register(
      out.context.obj({
        Type: PDFName.of("OCG"),
        Name: PDFString.of("Orphan"),
        PDFDocoOC: PDFString.of("orphan:1:OFF"),
      })
    );
    expect(orphanRef).toBeDefined();

    preserveOcProperties(out);

    const states = getOcgStateMap(out);
    expect(states.find((s) => s.name === "DefaultOff")?.state).toBe("OFF");
    expect(states.find((s) => s.name === "ExplicitOn")?.state).toBe("ON");

    const bytes = await out.save({ useObjectStreams: false });
    expect(new TextDecoder().decode(bytes)).not.toContain("PDFDocoOC");
  });
});
