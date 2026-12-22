import { createHash } from "node:crypto";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildFlipbookJs } from "../flipbook/playerTemplate";

/**
 * public/_headers allows inline scripts by hash only. These hashes must match the inline
 * theme scripts in the HTML pages and the flipbook player that the builder's live preview
 * inlines (srcdoc frames inherit the app's CSP). If this fails after you change one of
 * them, paste the script-src line printed below into public/_headers.
 */
const ROOT = join(__dirname, "../..");
const sha = (text: string) => `'sha256-${createHash("sha256").update(text, "utf8").digest("base64")}'`;

function htmlEntries(): string[] {
  const pages = ["index.html"];
  for (const dir of readdirSync(ROOT, { withFileTypes: true })) {
    if (!dir.isDirectory() || ["node_modules", "dist", "public", "src", "tests"].includes(dir.name)) continue;
    if (existsSync(join(ROOT, dir.name, "index.html"))) pages.push(`${dir.name}/index.html`);
  }
  return pages;
}

function requiredHashes(): string[] {
  const hashes = new Set<string>();
  for (const page of htmlEntries()) {
    const html = readFileSync(join(ROOT, page), "utf8");
    for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) hashes.add(sha(m[1]));
  }
  // Must match createFlipbookIndexHtml's inline <script> exactly
  hashes.add(sha(buildFlipbookJs().replace(/<\/script>/gi, "<\\/script>")));
  return [...hashes];
}

describe("Content-Security-Policy", () => {
  const headers = readFileSync(join(ROOT, "public/_headers"), "utf8");
  const csp = headers.match(/^\s+Content-Security-Policy:\s*(.+)$/m)?.[1] ?? "";
  const scriptSrc = csp.match(/script-src([^;]*)/)?.[1] ?? "";

  it("is set, strict, and same-origin only", () => {
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'self'");
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-(inline|eval)'/);
    // Models are self-hosted: no third party is ever contacted
    expect(csp.match(/connect-src([^;]*)/)?.[1].trim()).toBe("'self'");
  });

  it("allows exactly the inline scripts pdfDoco ships", () => {
    const expected = requiredHashes();
    const listed = scriptSrc.match(/'sha256-[^']+'/g) ?? [];
    const line = `script-src 'self' 'wasm-unsafe-eval' ${expected.join(" ")}`;
    expect(listed.sort(), `Update public/_headers to:\n  ${line}\n`).toEqual(expected.sort());
  });
});
