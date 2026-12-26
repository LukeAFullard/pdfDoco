import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import { expect, test } from "./csp-guard";

const fixture = (name: string) => join(process.cwd(), "tests/fixtures", name);

// Valid 24x12 RGBA PNG: dark ink stroke on opaque white paper (exercises paper background removal too)
const TINY_DARK_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAABgAAAAMCAYAAAB4MH11AAAAJElEQVR4nGP49evHf1pihlELBp8FInJGFOGBt2Dox8GoBegYAIB/F51A5SIhAAAAAElFTkSuQmCC",
  "base64"
);

async function readPdfTextAndAnnots(bytes: Uint8Array) {
  const doc = await pdfjsLib.getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
  try {
    const page = await doc.getPage(1);
    const tc = await page.getTextContent();
    const text = tc.items.map((it) => ("str" in it ? it.str : "")).join(" ");
    const annots = await page.getAnnotations();
    return { text, annotCount: annots.length };
  } finally {
    await doc.loadingTask?.destroy();
  }
}

test.describe("pdfDoco Fill & Sign", () => {
  test("draws a stylus signature, adds text and checkmark, exports PDF, and stores nothing in IndexedDB by default", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.goto("/app/");
    await page.locator('input[type="file"]').setInputFiles(fixture("geom-mixed-sizes.pdf"));
    await expect(page.getByText("geom-mixed-sizes")).toBeVisible();

    // Select page 1 and open Fill & Sign via S keyboard shortcut
    await page.locator("[data-page-id]").first().click();
    await page.keyboard.press("s");
    const studio = page.getByRole("dialog", { name: "Page Studio" });
    await expect(studio.getByRole("button", { name: "Fill & Sign", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true"
    );

    // Click Signature tool -> opens native Add signature dialog
    await studio.getByRole("button", { name: "Signature" }).click();
    const sigDialog = page.getByRole("dialog", { name: "Add signature" });
    await expect(sigDialog).toBeVisible();
    const pad = sigDialog.getByLabel("Draw your signature");
    const padBox = (await pad.boundingBox())!;

    // Dispatch real stylus (pointerType: "pen") stroke with variable pressure
    await pad.evaluate(
      (el, box) => {
        const send = (type: string, x: number, y: number, pressure: number) => {
          el.dispatchEvent(
            new PointerEvent(type, {
              bubbles: true,
              cancelable: true,
              pointerId: 42,
              pointerType: "pen",
              isPrimary: true,
              button: type === "pointerup" ? 0 : 0,
              buttons: type === "pointerup" ? 0 : 1,
              clientX: box.x + x,
              clientY: box.y + y,
              pressure,
            })
          );
        };
        send("pointerdown", 60, 120, 0.3);
        send("pointermove", 140, 80, 0.8);
        send("pointermove", 240, 130, 0.5);
        send("pointermove", 320, 75, 0.9);
        send("pointerup", 320, 75, 0);
      },
      padBox
    );

    // Remember checkbox must default to unchecked
    await expect(sigDialog.getByRole("checkbox", { name: /Remember on this device/i })).not.toBeChecked();
    await sigDialog.getByRole("button", { name: "Use signature" }).click();
    await expect(sigDialog).toHaveCount(0);

    // Place signature on the page
    const frame = page.locator("[data-page-frame]");
    const frameBox = (await frame.boundingBox())!;
    await frame.click({ position: { x: frameBox.width * 0.45, y: frameBox.height * 0.72 } });
    await expect(frame.getByRole("group", { name: /^Signature\./ })).toBeVisible();

    // Add freeform text
    await studio.getByRole("button", { name: "Text" }).click();
    await frame.click({ position: { x: frameBox.width * 0.35, y: frameBox.height * 0.55 } });
    const textInput = frame.getByLabel("Placed text");
    await expect(textInput).toBeFocused();
    await textInput.fill("Approved by Jane");

    // Add checkmark
    await studio.getByRole("button", { name: "Checkmark" }).click();
    await frame.click({ position: { x: frameBox.width * 0.25, y: frameBox.height * 0.45 } });
    await expect(frame.getByRole("group", { name: /^Checkmark\./ })).toBeVisible();

    // Export and verify exported PDF text & zero persisted signature database
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      studio.getByRole("button", { name: "Download signed PDF" }).click(),
    ]);
    const outPath = await download.path();
    expect(outPath).toBeTruthy();
    const { text } = await readPdfTextAndAnnots(new Uint8Array(readFileSync(outPath!)));
    expect(text).toContain("Approved by Jane");

    const dbNames = await page.evaluate(async () =>
      (await indexedDB.databases()).map((d) => d.name)
    );
    expect(dbNames).not.toContain("pdfdoco-signatures");
    expect(errors).toEqual([]);
  });

  test("opens AcroForm from Fillable form badge, fills fields, uploads image signature, and exports flattened PDF", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.goto("/app/");
    await page.locator('input[type="file"]').setInputFiles(fixture("forms-a.pdf"));
    await expect(page.getByText("forms-a")).toBeVisible();

    // Click the Fillable form badge in GroupHeader
    await page.getByRole("button", { name: "Fillable form" }).click();
    const studio = page.getByRole("dialog", { name: "Page Studio" });
    await expect(studio.getByRole("button", { name: "Fill & Sign", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true"
    );

    const frame = page.locator("[data-page-frame]");
    const nameField = frame.getByLabel("full_name");
    await expect(nameField).toHaveValue("Alice Smith");
    await nameField.fill("Jordan Taylor");

    const agreeBox = frame.getByRole("checkbox", { name: "agree" });
    await agreeBox.click();
    await expect(agreeBox).toHaveAttribute("aria-checked", "true");

    // Create a signature from an uploaded PNG image
    await studio.getByRole("button", { name: "Signature" }).click();
    const sigDialog = page.getByRole("dialog", { name: "Add signature" });
    await sigDialog.getByRole("tab", { name: "Image" }).click();
    await sigDialog.locator('input[type="file"]').setInputFiles({
      name: "sig.png",
      mimeType: "image/png",
      buffer: TINY_DARK_PNG,
    });
    await expect(sigDialog.getByAltText("Processed signature preview")).toBeVisible();
    await sigDialog.getByRole("button", { name: "Use signature" }).click();

    const frameBox = (await frame.boundingBox())!;
    await frame.click({ position: { x: frameBox.width * 0.5, y: frameBox.height * 0.78 } });
    await expect(frame.getByAltText("Placed signature")).toBeVisible();

    // Default export flattens form fields into the PDF
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      studio.getByRole("button", { name: "Download signed PDF" }).click(),
    ]);
    const outPath = await download.path();
    const { text, annotCount } = await readPdfTextAndAnnots(new Uint8Array(readFileSync(outPath!)));
    expect(text).toContain("Jordan Taylor");
    expect(annotCount).toBe(0);
    expect(errors).toEqual([]);
  });
});
