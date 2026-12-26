import type { CDPSession, Page } from "@playwright/test";
import { expect, test } from "./csp-guard";

// A phone held upright, driven with real touch events (Chrome DevTools Protocol), so the
// browser's own touch handling (scrolling, touch-action, pointer capture) is what's tested.
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

type Pt = [number, number];

async function touch(page: Page) {
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const send = (type: string, pts: Pt[]) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: pts.map(([x, y], id) => ({ x, y, id, radiusX: 4, radiusY: 4, force: 1 })),
    });
  /** Moves fingers from `from` to `to` in `steps` steps (one array entry per finger). */
  const gesture = async (from: Pt[], to: Pt[], opts: { steps?: number; holdMs?: number } = {}) => {
    const steps = opts.steps ?? 12;
    await send("touchStart", from);
    if (opts.holdMs) await page.waitForTimeout(opts.holdMs);
    for (let i = 1; i <= steps; i++) {
      const f = i / steps;
      await send(
        "touchMove",
        from.map(([x, y], k) => [x + (to[k][0] - x) * f, y + (to[k][1] - y) * f] as Pt)
      );
      await page.waitForTimeout(16);
    }
    await send("touchEnd", []);
    await page.waitForTimeout(300);
  };
  const pinch = (c: Pt, fromGap: number, toGap: number) =>
    gesture(
      [
        [c[0] - fromGap / 2, c[1]],
        [c[0] + fromGap / 2, c[1]],
      ],
      [
        [c[0] - toGap / 2, c[1]],
        [c[0] + toGap / 2, c[1]],
      ]
    );
  return { gesture, pinch };
}

async function loadSamples(page: Page) {
  await page.goto("/app/");
  await page.getByRole("button", { name: /Try it with sample files/ }).click();
  await expect(page.locator("[data-page-id]")).toHaveCount(14, { timeout: 20_000 });
}

async function openTool(page: Page, tool: "Magic Copy" | "Redact") {
  await page.locator("[data-page-id]").first().click();
  await page.getByRole("toolbar", { name: "Selected pages actions" }).getByRole("button", { name: tool }).click();
  const studio = page.getByRole("dialog", { name: "Page Studio" });
  await expect(studio.getByRole("button", { name: tool, exact: true })).toHaveAttribute("aria-pressed", "true");
  return studio;
}

const scrollerState = (page: Page) =>
  page.evaluate(() => {
    const s = document.querySelector<HTMLElement>("[data-page-scroller]")!;
    const f = document.querySelector<HTMLElement>("[data-page-frame]")!;
    return {
      top: s.scrollTop,
      left: s.scrollLeft,
      frameWidth: f.getBoundingClientRect().width,
      appZoom: window.visualViewport?.scale ?? 1,
    };
  });

test.describe("pdfDoco on a phone", () => {
  test("Redact: one finger draws, two fingers zoom and move, Move mode scrolls", async ({ page }) => {
    await loadSamples(page);
    const studio = await openTool(page, "Redact");
    const t = await touch(page);

    // The page opens fitted to the screen and the toolbar fits without scrolling sideways.
    const start = await scrollerState(page);
    expect(start.frameWidth).toBeLessThanOrEqual(390);
    expect(start.frameWidth).toBeGreaterThan(330);
    const toolbarOverflow = await studio.evaluate((el) => {
      const bar = el.firstElementChild as HTMLElement;
      return bar.scrollWidth - bar.clientWidth;
    });
    expect(toolbarOverflow).toBe(0);

    const frame = (await page.locator("[data-page-frame]").boundingBox())!;
    await t.gesture([[frame.x + 40, frame.y + 200]], [[frame.x + 200, frame.y + 240]]);
    await expect(studio.getByRole("button", { name: /Export redacted PDF \(1\)/ })).toBeVisible();
    await expect(studio.getByRole("button", { name: "Remove redaction box" })).toBeVisible();

    // Pinch: the page itself gets bigger (not the whole app), and no box is drawn.
    await t.pinch([195, 450], 60, 180);
    await expect.poll(async () => (await scrollerState(page)).frameWidth).toBeGreaterThan(start.frameWidth * 2.5);
    const zoomed = await scrollerState(page);
    expect(zoomed.appZoom).toBe(1);

    // Two fingers move the page.
    await t.gesture(
      [
        [150, 650],
        [250, 650],
      ],
      [
        [100, 400],
        [200, 400],
      ]
    );
    const panned = await scrollerState(page);
    expect(panned.top).toBeGreaterThan(zoomed.top + 150);
    expect(panned.left).toBeGreaterThan(zoomed.left + 20);
    await expect(studio.getByRole("button", { name: /Export redacted PDF \(1\)/ })).toBeVisible();
    // The box drawn earlier stays selected through the gestures.
    await expect(studio.getByRole("button", { name: "Remove redaction box" })).toBeVisible();

    // Move: one finger scrolls instead of drawing.
    await studio.getByRole("button", { name: "Move", exact: true }).click();
    await t.gesture([[200, 650]], [[200, 400]]);
    await expect.poll(async () => (await scrollerState(page)).top).toBeGreaterThan(panned.top + 100);
    await expect(studio.getByRole("button", { name: /Export redacted PDF \(1\)/ })).toBeVisible();
  });

  test("Magic Copy: a one-finger box opens the copy panel as a bottom sheet", async ({ page }) => {
    await loadSamples(page);
    const studio = await openTool(page, "Magic Copy");
    const t = await touch(page);
    const frame = (await page.locator("[data-page-frame]").boundingBox())!;
    await t.gesture([[frame.x + 30, frame.y + 150]], [[frame.x + 300, frame.y + 220]]);
    const sheet = page.locator("[data-magic-popover]");
    await expect(sheet).toBeVisible();
    const box = (await sheet.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.y + box.height).toBeLessThanOrEqual(844);
    await expect(sheet.getByRole("button", { name: /Copy text/ })).toBeVisible();

    // Two fingers zoom without throwing the selection away.
    const width = (await scrollerState(page)).frameWidth;
    await t.pinch([195, 400], 60, 160);
    await expect.poll(async () => (await scrollerState(page)).frameWidth).toBeGreaterThan(width * 2);
    await expect(sheet).toBeVisible();

    // Move: one finger no longer draws, so the panel stays as it was.
    await studio.getByRole("button", { name: "Move", exact: true }).click();
    await t.gesture([[200, 300]], [[120, 200]]);
    await expect(sheet).toBeVisible();
  });

  test("organizer: a swipe scrolls, press and hold then drag reorders pages", async ({ page }) => {
    await loadSamples(page);
    const t = await touch(page);
    const ids = () =>
      page.locator("[data-page-id]").evaluateAll((els) => els.slice(0, 3).map((e) => e.getAttribute("data-page-id")));
    const before = await ids();
    const first = (await page.locator("[data-page-id]").nth(0).boundingBox())!;
    const second = (await page.locator("[data-page-id]").nth(1).boundingBox())!;

    // A quick swipe up over the thumbnails scrolls the page and moves nothing.
    await t.gesture([[first.x + 60, first.y + 160]], [[first.x + 60, first.y + 10]], { steps: 10 });
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(50);
    expect(await ids()).toEqual(before);

    // Press and hold, then drag page 1 onto page 2: they swap.
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(200);
    await t.gesture(
      [[first.x + 60, first.y + 120]],
      [[second.x + 60, second.y + 120]],
      { holdMs: 450, steps: 20 }
    );
    await expect.poll(ids).toEqual([before[1], before[0], before[2]]);
    await expect(page.getByRole("menu")).toHaveCount(0);
  });

  test("page menu: tapping ⋯ opens actions and splits a document", async ({ page }) => {
    await loadSamples(page);
    await expect(page.getByText(/^3 documents/)).toBeVisible();
    const moreBtn = page.getByRole("button", { name: "More actions for page 1" }).first();
    await expect(moreBtn).toBeVisible();
    await moreBtn.tap();
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    await menu.getByRole("menuitem", { name: "Split after this page" }).tap();
    await expect(page.getByText(/^4 documents/)).toBeVisible();
  });
});
