import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "./csp-guard";

const FIXTURES = join(process.cwd(), "tests", "fixtures");
const MULTIPAGE_PDF = join(FIXTURES, "content-multipage-headers.pdf");
const SCAN_PDF = join(FIXTURES, "content-scan-only.pdf");

function trackNetworkAndErrors(page: Page) {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const externalRequests: string[] = [];
  const liteParseWasmRequests: string[] = [];

  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("request", (req) => {
    const url = req.url();
    if (!url.startsWith("http://localhost:4175") && !url.startsWith("blob:") && !url.startsWith("data:")) {
      externalRequests.push(url);
    }
    if (url.includes("liteparse_wasm_bg") && url.includes(".wasm")) {
      liteParseWasmRequests.push(url);
    }
  });

  return { consoleErrors, pageErrors, externalRequests, liteParseWasmRequests };
}

test.describe("pdfDoco E2E smoke suite", () => {
  test("boots isolated with multi-threaded WASM, zero external requests, and accessible Space key", async ({
    page,
  }) => {
    const tracked = trackNetworkAndErrors(page);
    await page.goto("/app/");

    // Verify COOP/COEP cross-origin isolation for multi-threaded WASM
    const isolation = await page.evaluate(() => ({
      crossOriginIsolated: window.crossOriginIsolated,
      hasSharedArrayBuffer: typeof SharedArrayBuffer === "function",
    }));
    expect(isolation.crossOriginIsolated).toBe(true);
    expect(isolation.hasSharedArrayBuffer).toBe(true);

    // Space on a focused button activates the button instead of opening Quick Peek
    const themeBefore = await page.evaluate(() => document.documentElement.dataset.theme);
    const themeBtn = page.getByRole("button", { name: /Switch to (dark|light) mode/i });
    await themeBtn.focus();
    await page.keyboard.press("Space");
    await expect
      .poll(() => page.evaluate(() => document.documentElement.dataset.theme))
      .not.toBe(themeBefore);
    await expect(page.getByRole("dialog", { name: "Page Studio" })).toHaveCount(0);

    // Open Privacy & licenses modal and verify multi-threaded WASM runtime label
    await page.getByRole("button", { name: "Privacy & licenses" }).click();
    const aboutDialog = page.getByRole("dialog", { name: "Privacy and licenses" });
    await expect(aboutDialog).toBeVisible();
    await expect(aboutDialog).toContainText("Multi-threaded WASM");
    await aboutDialog.getByRole("button", { name: "Close" }).first().click();
    await expect(aboutDialog).toHaveCount(0);

    expect(tracked.externalRequests).toEqual([]);
    expect(tracked.consoleErrors).toEqual([]);
    expect(tracked.pageErrors).toEqual([]);
  });

  test("uploads PDFs lazily without loading LiteParse, then searches, checks OCR consent, and opens Studio/Compare/Flipbook", async ({
    page,
  }) => {
    const tracked = trackNetworkAndErrors(page);
    await page.goto("/app/");

    // Upload multipage + scan PDFs via the hidden file input
    const fileInput = page.locator('input[type="file"]');
    await fileInput.setInputFiles([MULTIPAGE_PDF, SCAN_PDF]);

    // Both document groups and scan badges appear immediately via cheap pdf.js signals
    await expect(page.getByRole("button", { name: "content-multipage-headers", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "content-scan-only", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /Clean scans \(2\)/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Make searchable \(2\)/i })).toBeVisible();

    // Wait a tick to ensure no background LiteParse WASM fetch fired on drop
    await page.waitForTimeout(500);
    expect(tracked.liteParseWasmRequests).toEqual([]);

    // Space on a focused button while pages exist still activates the button (no Quick Peek hijack)
    const themeBefore = await page.evaluate(() => document.documentElement.dataset.theme);
    await page.getByRole("button", { name: /Switch to (dark|light) mode/i }).focus();
    await page.keyboard.press("Space");
    await expect
      .poll(() => page.evaluate(() => document.documentElement.dataset.theme))
      .not.toBe(themeBefore);
    await expect(page.getByRole("dialog", { name: "Page Studio" })).toHaveCount(0);

    // Search triggers lazy LiteParse WASM load on demand and returns matches + snippet
    const searchInput = page.getByRole("textbox", { name: "Search across all documents" });
    await searchInput.click();
    await searchInput.fill("Invoice #402");
    await expect(page.getByText(/2 matches · 1 page/i)).toBeVisible({ timeout: 25_000 });
    await expect(page.getByText(/Target milestone reached on page five/i)).toBeVisible();
    await expect(page.getByText(/2 scanned pages weren't searched/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /Make searchable \(8\)/i })).toHaveCount(0);
    expect(tracked.liteParseWasmRequests.length).toBeGreaterThan(0);

    // Clear search
    await page.getByRole("button", { name: "Clear search" }).click();

    // Click Make searchable -> consent modal opens naming PP-OCRv6 tiny -> Cancel without downloading
    await page.getByRole("button", { name: /Make searchable \(2\)/i }).click();
    const consentDialog = page.getByRole("dialog", { name: "Download local AI model" });
    await expect(consentDialog).toBeVisible();
    await expect(consentDialog).toContainText(/PP-OCRv6/i);
    await consentDialog.getByRole("button", { name: "Cancel model download" }).click();
    await expect(consentDialog).toHaveCount(0);

    // Open Page Studio from the page's right-click menu and switch across modes
    await page.locator("[data-page-id]").first().click({ button: "right" });
    await page.getByRole("menuitem", { name: /^Open/ }).click();
    const studio = page.getByRole("dialog", { name: "Page Studio" });
    await expect(studio).toBeVisible();
    for (const label of ["Fill & Sign", "Magic Copy", "Smart Crop", "Redact", "Clean Scan"]) {
      await studio.getByRole("button", { name: label, exact: true }).click();
    }
    await studio.getByRole("button", { name: "Close preview" }).click();
    await expect(studio).toHaveCount(0);

    // Switch to Compare view and back to Organize
    const viewNav = page.getByRole("navigation", { name: "Workspace view" });
    await viewNav.getByRole("button", { name: /Compare/i }).click();
    await expect(page.getByText(/No text differences|Comparing|words|visual|differences/i).first()).toBeVisible({
      timeout: 15_000,
    });
    await viewNav.getByRole("button", { name: /Organize/i }).click();

    // Open Flipbook modal and close it
    await page.getByRole("button", { name: /Flipbook/i }).first().click();
    const flipbookDialog = page.getByRole("dialog").filter({ hasText: /Flipbook/i });
    await expect(flipbookDialog).toBeVisible();
    await flipbookDialog.getByRole("button", { name: /Close/i }).first().click();
    await expect(flipbookDialog).toHaveCount(0);

    expect(tracked.externalRequests).toEqual([]);
    expect(tracked.consoleErrors).toEqual([]);
    expect(tracked.pageErrors).toEqual([]);
  });
});
