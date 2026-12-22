import { expect, test as base } from "@playwright/test";

/**
 * Playwright `test` that fails if the browser blocks anything under the site's
 * Content-Security-Policy. `vite preview` serves the production headers from public/_headers,
 * so a violation here means the live site would break the same way.
 */
export const test = base.extend<{ cspGuard: void }>({
  cspGuard: [
    async ({ page }, use) => {
      const violations: string[] = [];
      page.on("console", (msg) => {
        const text = msg.text();
        if (/Content Security Policy/i.test(text)) violations.push(text);
      });
      await use();
      expect(violations, "Content-Security-Policy violations").toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
