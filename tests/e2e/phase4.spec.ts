import { join } from "node:path";
import { expect, test } from "./csp-guard";

const fixture = (name: string) => join(process.cwd(), "tests/fixtures", name);

test.describe("pdfDoco Phase 4 E2E", () => {
  test("Privacy X-Ray finds hidden data, cleans all, downloads, and shows Verified toast", async ({ page }) => {
    const errors: string[] = [];
    const externalRequests: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("request", (req) => {
      const url = req.url();
      if (!url.startsWith("http://127.0.0.1") && !url.startsWith("http://localhost") && !url.startsWith("blob:") && !url.startsWith("data:")) {
        externalRequests.push(url);
      }
    });

    await page.goto("/app/");
    await page.locator('input[type="file"]').setInputFiles(fixture("xray-everything.pdf"));
    await expect(page.getByText("xray-everything")).toBeVisible();

    // Open Tools menu with keyboard navigation
    const toolsBtn = page.getByRole("button", { name: "Tools" });
    await toolsBtn.click();
    await expect(page.getByRole("menu", { name: "Tools" })).toBeVisible();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.getByRole("menuitem", { name: "Privacy X-Ray…" }).click();

    const xraySheet = page.getByRole("dialog", { name: "Privacy X-Ray" });
    await expect(xraySheet).toBeVisible();
    await expect(xraySheet.getByText(/file path or username/i)).toBeVisible({ timeout: 10000 });
    await expect(xraySheet.getByText(/GPS location/i)).toBeVisible();

    await xraySheet.getByRole("button", { name: "Remove all hidden data" }).click();
    await xraySheet.getByRole("button", { name: "Close Privacy X-Ray" }).click();

    // Download PDF and assert Verified toast from post-export X-Ray scan
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: /Download PDF/i }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toContain(".pdf");

    await expect(page.getByText(/Verified: hidden data removed/i)).toBeVisible({ timeout: 10000 });
    expect(errors).toEqual([]);
    expect(externalRequests).toEqual([]);
  });

  test("Opt-in autosave persists rotation across reload and restores via banner", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.goto("/app/");
    await page.locator('input[type="file"]').setInputFiles(fixture("geom-mixed-sizes.pdf"));
    await expect(page.getByText("geom-mixed-sizes")).toBeVisible();

    // Enable autosave via Tools menu
    await page.getByRole("button", { name: "Tools" }).click();
    await page.getByRole("menuitemcheckbox", { name: /Keep my workspace/i }).click();
    await expect(page.getByRole("dialog", { name: /Keep workspace in this browser/i })).toBeVisible();
    await page.getByRole("button", { name: "Keep workspace" }).click();
    await expect(page.getByText("Workspace autosave is on.")).toBeVisible();

    // Rotate page 1 (reveal hover toolbar first) and wait for debounced autosave (1 s + idle margin)
    await page.locator("[data-page-id]").first().hover();
    await page.getByRole("button", { name: "Rotate page 1", exact: true }).click();
    await expect(page.getByText("90°").first()).toBeVisible();
    await page.waitForTimeout(3200);

    // Reload and verify restore banner appears
    await page.reload();
    const banner = page.getByRole("region", { name: "Restore saved workspace" });
    await expect(banner).toBeVisible({ timeout: 10000 });
    await banner.getByRole("button", { name: "Restore" }).click();

    await expect(page.getByText("geom-mixed-sizes")).toBeVisible({ timeout: 10000 });
    await expect(page.getByText("90°").first()).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("Tools menu opens Page numbers & Bates and Remove blank pages sheets cleanly", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.goto("/app/");
    await page.locator('input[type="file"]').setInputFiles(fixture("blank-mixed.pdf"));
    await expect(page.getByText("blank-mixed")).toBeVisible();

    // Open Stamps sheet
    await page.getByRole("button", { name: "Tools" }).click();
    await page.getByRole("menuitem", { name: "Page numbers & Bates…" }).click();
    const stampsSheet = page.getByRole("dialog", { name: "Page numbers & Bates" });
    await expect(stampsSheet).toBeVisible();
    await stampsSheet.getByRole("button", { name: "Bates numbers" }).click();
    await stampsSheet.getByRole("button", { name: "Apply to downloads" }).click();
    await expect(page.getByText(/Bates DOC000001/i)).toBeVisible();

    // Open Blank Pages sheet
    await page.getByRole("button", { name: "Tools" }).click();
    await page.getByRole("menuitem", { name: "Remove blank pages…" }).click();
    const blankSheet = page.getByRole("dialog", { name: "Remove blank pages" });
    await expect(blankSheet).toBeVisible();
    await expect(blankSheet.getByText(/Also select nearly blank pages/i)).toBeVisible({ timeout: 15000 });
    await expect(blankSheet.getByRole("button", { name: "Delete 3 blank pages" })).toBeVisible();
    await blankSheet.getByLabel(/Also select nearly blank pages/i).check();
    await expect(blankSheet.getByRole("button", { name: "Delete 5 blank pages" })).toBeVisible();
    await blankSheet.getByRole("button", { name: "Close Remove blank pages" }).click();

    expect(errors).toEqual([]);
  });
});
