import type { Page } from "@playwright/test";
import { expect, test } from "./csp-guard";

function trackErrors(page: Page) {
  const errors: string[] = [];
  const external: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("request", (req) => {
    const url = req.url();
    if (!url.startsWith("http://localhost:4175") && !url.startsWith("blob:") && !url.startsWith("data:")) {
      external.push(url);
    }
  });
  return { errors, external };
}

async function loadSamples(page: Page) {
  await page.goto("/app/");
  await page.getByRole("button", { name: /Try it with sample files/ }).click();
  await expect(page.locator("[data-page-id]")).toHaveCount(14, { timeout: 20_000 });
}

test.describe("pdfDoco organizer", () => {
  test("sample files load, documents collapse, and thumbnail size persists", async ({ page }) => {
    const tracked = trackErrors(page);
    await loadSamples(page);
    await expect(page.getByText("3 documents")).toBeVisible();

    // Collapse every document, then open just one
    await page.getByRole("button", { name: "Collapse all" }).click();
    await expect(page.locator("[data-page-id]")).toHaveCount(0);
    await page.getByRole("button", { name: "Expand Sample report" }).click();
    await expect(page.locator("[data-page-id]")).toHaveCount(6);
    await page.getByRole("button", { name: "Collapse all" }).click();
    await expect(page.locator("[data-page-id]")).toHaveCount(0);
    await page.getByRole("button", { name: "Expand all" }).click();
    await expect(page.locator("[data-page-id]")).toHaveCount(14);

    // Bigger thumbnails make wider cards, and the size is remembered
    const card = page.locator("[data-page-id]").first();
    const before = (await card.boundingBox())!.width;
    await page.getByLabel("Thumbnail size").fill("300");
    await expect.poll(async () => (await card.boundingBox())!.width).toBeGreaterThan(before + 80);
    expect(await page.evaluate(() => localStorage.getItem("pdfdoco-thumb-size"))).toBe("300");

    expect(tracked.external).toEqual([]);
    expect(tracked.errors).toEqual([]);
  });

  test("page tools are reachable without opening the page first", async ({ page }) => {
    const tracked = trackErrors(page);
    await loadSamples(page);
    const studio = page.getByRole("dialog", { name: "Page Studio" });

    // From the Tools menu, aimed at the selected page
    await page.locator("[data-page-id]").nth(1).click();
    await page.getByRole("button", { name: "Tools", exact: true }).click();
    await expect(page.getByText(/Page tools · p\. 2 of Sample lease/)).toBeVisible();
    await page.getByRole("menuitem", { name: /Magic Copy/ }).click();
    await expect(studio).toBeVisible();
    await expect(studio.getByRole("button", { name: "Magic Copy", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    await page.keyboard.press("Escape");
    await expect(studio).toHaveCount(0);

    // From the page's right-click menu
    await page.locator("[data-page-id]").nth(4).click({ button: "right" });
    await page.getByRole("menuitem", { name: /Smart Crop/ }).click();
    await expect(studio.getByRole("button", { name: "Smart Crop", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    await page.keyboard.press("Escape");

    // From the selection bar
    await page.locator("[data-page-id]").nth(9).click();
    await page.getByRole("toolbar", { name: "Selected pages actions" }).getByRole("button", { name: "Redact" }).click();
    await expect(studio.getByRole("button", { name: "Redact", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Escape");

    // The C shortcut opens Smart Crop for the selected page
    await page.locator("[data-page-id]").nth(0).click();
    await page.keyboard.press("c");
    await expect(studio.getByRole("button", { name: "Smart Crop", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    await page.keyboard.press("Escape");

    expect(tracked.errors).toEqual([]);
  });

  test("blank pages sheet selects results without a render loop", async ({ page }) => {
    const tracked = trackErrors(page);
    await loadSamples(page);
    await page.getByRole("button", { name: "Tools", exact: true }).click();
    await page.getByRole("menuitem", { name: /Remove blank pages/ }).click();
    const sheet = page.getByRole("dialog", { name: "Remove blank pages" });
    await expect(sheet.getByText("No blank pages found.")).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(500);
    await sheet.getByRole("button", { name: "Close", exact: true }).click();
    expect(tracked.errors.filter((e) => /Maximum update depth/.test(e))).toEqual([]);
    expect(tracked.errors).toEqual([]);
  });

  test("Compare opens at the first change", async ({ page }) => {
    await loadSamples(page);
    const viewNav = page.getByRole("navigation", { name: "Workspace view" });
    await viewNav.getByRole("button", { name: /Compare/i }).click();
    await expect(page.getByText(/1 of 1 changes/)).toBeVisible({ timeout: 20_000 });
    // The only change is on page 2 of the revised lease, so the panes scroll down to it
    await expect
      .poll(() =>
        page.evaluate(() =>
          Math.max(
            ...Array.from(document.querySelectorAll<HTMLElement>(".overflow-auto")).map((el) => el.scrollTop)
          )
        )
      )
      .toBeGreaterThan(300);
  });

  test("Flipbook shows two-page spreads, zooms, searches and jumps from Contents", async ({ page }) => {
    const tracked = trackErrors(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadSamples(page);
    await page.getByRole("button", { name: "Flipbook" }).nth(2).click();
    const book = page.frameLocator('iframe[title="Flipbook live preview"]');
    const pageNumber = book.locator("#fb-page-input");
    await expect(pageNumber).toHaveValue("1", { timeout: 20_000 });

    // Phrase search finds every page with the words (the preview gets text once it's extracted)
    await expect(async () => {
      await book.getByRole("searchbox", { name: "Search this flipbook" }).fill("the tenant");
      await expect(book.locator("#fb-search-count")).toHaveText(/of 5 pages/, { timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await book.getByRole("button", { name: "Clear search" }).click();
    await pageNumber.fill("1");
    await pageNumber.press("Enter");
    await expect(pageNumber).toHaveValue("1");

    // Wide screens open as a book: the cover alone, then two pages side by side
    await book.getByRole("button", { name: "Next page" }).click();
    await expect(pageNumber).toHaveValue("2–3");
    await book.getByRole("button", { name: "Two-page view" }).click();
    await expect(pageNumber).toHaveValue("2");
    await book.getByRole("button", { name: "Two-page view" }).click();
    await expect(pageNumber).toHaveValue("2–3");

    // Zoom in, then Esc returns to fit without closing the builder
    await book.getByRole("button", { name: "Zoom in" }).click();
    await expect(book.locator("#fb-zoom-reset")).toHaveText("125%");
    await expect(book.locator("#fb-zoom-layer")).toHaveAttribute("style", /scale\(1\.25\)/);
    await page.keyboard.press("Escape");
    await expect(book.locator("#fb-zoom-reset")).toHaveText("100%");
    await expect(page.locator("dialog[open]")).toHaveCount(1);

    // Contents come from the PDF's bookmarks
    await book.getByRole("button", { name: "Contents" }).click();
    await book.getByRole("button", { name: /Forecast model/ }).click();
    await expect(pageNumber).toHaveValue("6");

    // Type a page number to go there
    await pageNumber.fill("4");
    await pageNumber.press("Enter");
    await expect(pageNumber).toHaveValue("4–5");

    // The preview is sandboxed away from the app (no same-origin access), so it tells the
    // builder about Esc by message: with nothing to undo inside the book, Esc closes it
    await expect(page.locator('iframe[title="Flipbook live preview"]')).toHaveAttribute("sandbox", "allow-scripts");
    await pageNumber.click();
    await page.keyboard.press("Escape"); // first leaves the page box
    await expect(pageNumber).not.toBeFocused();
    await expect(page.locator("dialog[open]")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);

    expect(tracked.errors).toEqual([]);
  });

  test("privacy, terms and blog pages are linked from the landing page and the app", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 3, name: "Fill and sign" })).toBeVisible();
    await page.getByRole("contentinfo").getByRole("link", { name: "Privacy" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Privacy" })).toBeVisible();
    await expect(page.getByRole("link", { name: "hello@timedoco.com" })).toBeVisible();
    await page.getByRole("contentinfo").getByRole("link", { name: "Terms" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Terms of use" })).toBeVisible();
    await page.getByRole("contentinfo").getByRole("link", { name: "Blog" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Blog" })).toBeVisible();
    await page.getByRole("link", { name: /Introducing pdfDoco/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: /Introducing pdfDoco/ })).toBeVisible();
    await expect(page.getByRole("heading", { level: 3, name: "Fill and sign" })).toBeVisible();
    for (const img of await page.locator("article img").all()) {
      await img.scrollIntoViewIfNeeded();
      await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBeGreaterThan(0);
    }
    await page.getByRole("link", { name: "Open pdfDoco" }).last().click();
    await expect(page).toHaveURL(/\/app\/$/);
    const licences = await page.request.get("/third-party-licenses.txt");
    expect(licences.ok()).toBe(true);
    expect(await licences.text()).toContain("pdfjs-dist");

    await page.goto("/app/");
    await page.getByRole("button", { name: "Privacy & licenses" }).first().click();
    await expect(page.getByRole("link", { name: "Privacy policy" })).toHaveAttribute("href", "/privacy/");
    await expect(page.getByRole("link", { name: "Full licence texts" })).toHaveAttribute("href", "/third-party-licenses.txt");
  });

  test("moves pages across documents and to front/back/page number without dragging", async ({ page }) => {
    const tracked = trackErrors(page);
    await loadSamples(page);

    // Sticky jump strip lists all 3 sample documents and expands a collapsed document when clicked
    const jumpNav = page.getByRole("navigation", { name: "Jump to document" });
    await expect(jumpNav).toBeVisible();
    await page.getByRole("button", { name: "Collapse Sample report" }).click();
    await expect(page.getByRole("button", { name: "Expand Sample report" })).toBeVisible();
    await jumpNav.getByRole("button", { name: /Sample report/ }).click();
    await expect(page.getByRole("button", { name: "Collapse Sample report" })).toBeVisible();

    const leaseSection = page.locator("section[data-group-id]").first();
    const firstLeasePageId = await leaseSection.locator("[data-page-id]").nth(0).getAttribute("data-page-id");
    const secondLeasePageId = await leaseSection.locator("[data-page-id]").nth(1).getAttribute("data-page-id");
    expect(firstLeasePageId).toBeTruthy();
    expect(secondLeasePageId).toBeTruthy();

    // Right-click page 1 -> Move to back
    await leaseSection.locator("[data-page-id]").nth(0).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Move to back" }).click();
    await expect(leaseSection.locator("[data-page-id]").last()).toHaveAttribute("data-page-id", firstLeasePageId!);

    // Move that page back to page 1 via Move to page / document… dialog
    await leaseSection.locator("[data-page-id]").last().click({ button: "right" });
    await page.getByRole("menuitem", { name: "Move to page / document…" }).click();
    const moveDialog = page.getByRole("dialog", { name: "Move pages" });
    await expect(moveDialog).toBeVisible();
    await moveDialog.getByLabel("Page number").fill("1");
    await moveDialog.getByRole("button", { name: /^Move page/ }).click();
    await expect(moveDialog).toHaveCount(0);
    await expect(leaseSection.locator("[data-page-id]").first()).toHaveAttribute("data-page-id", firstLeasePageId!);

    // Select page 1 of Sample lease, then right-click page 1 of Sample report -> Move 1 selected after this page
    await leaseSection.locator("[data-page-id]").first().click();
    const reportSection = page.locator("section[data-group-id]").nth(2);
    const reportCountBefore = await reportSection.locator("[data-page-id]").count();
    await reportSection.locator("[data-page-id]").first().click({ button: "right" });
    await page.getByRole("menuitem", { name: "Move 1 selected after this page" }).click();
    await expect(reportSection.locator("[data-page-id]")).toHaveCount(reportCountBefore + 1);
    await expect(reportSection.locator("[data-page-id]").nth(1)).toHaveAttribute("data-page-id", firstLeasePageId!);

    expect(tracked.errors).toEqual([]);
  });
});
