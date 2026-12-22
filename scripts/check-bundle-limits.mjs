import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { gzipSync } from "node:zlib";

const DIST_DIR = join(process.cwd(), "dist");
const CF_PAGES_LIMIT = 25 * 1024 * 1024; // 25 MiB
const MAIN_RAW_BUDGET = 1024 * 1024; // 1.0 MiB
const MAIN_GZIP_BUDGET = 320 * 1024; // 320 KiB

function walk(dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walk(full));
    } else if (entry.isFile()) {
      results.push({ path: relative(DIST_DIR, full), bytes: statSync(full).size });
    }
  }
  return results;
}

const files = walk(DIST_DIR).sort((a, b) => b.bytes - a.bytes);
const mb = (b) => `${(b / (1024 * 1024)).toFixed(2)} MiB`;
const kib = (b) => `${(b / 1024).toFixed(1)} KiB`;

console.log("\n=== Bundle Size Report (largest files) ===");
for (const f of files.slice(0, 12)) {
  const flag = f.bytes > CF_PAGES_LIMIT ? " [EXCEEDS 25 MiB CF PAGES LIMIT]" : "";
  console.log(`  ${mb(f.bytes).padStart(10)}  ${f.path}${flag}`);
}

const wasmFiles = files.filter((f) => f.path.endsWith(".wasm"));
if (wasmFiles.length > 0) {
  console.log("\n=== WASM Assets ===");
  for (const w of wasmFiles) {
    console.log(`  ${mb(w.bytes).padStart(10)}  ${w.path}`);
  }
}

const errors = [];

const oversized = files.filter((f) => f.bytes > CF_PAGES_LIMIT);
if (oversized.length > 0) {
  errors.push(
    `File(s) exceed Cloudflare Pages 25 MiB per-file limit: ${oversized.map((f) => `${f.path} (${mb(f.bytes)})`).join(", ")}`
  );
}

// Main entry chunk budget (raw < 1.0 MiB, gzip < 320 KiB)
const mainEntry = files.find((f) => /^assets\/app-.*\.js$/.test(f.path.replace(/\\/g, "/")));
if (!mainEntry) {
  errors.push("Main entry chunk (assets/app-*.js) not found in dist/");
} else {
  const rawBytes = readFileSync(join(DIST_DIR, mainEntry.path));
  const gzipBytes = gzipSync(rawBytes).byteLength;
  console.log(
    `\n=== Main Entry Budget ===\n  ${mainEntry.path}: ${mb(mainEntry.bytes)} raw (limit ${mb(MAIN_RAW_BUDGET)}), ${kib(gzipBytes)} gzip (limit ${kib(MAIN_GZIP_BUDGET)})`
  );
  if (mainEntry.bytes >= MAIN_RAW_BUDGET) {
    errors.push(`Main entry raw size ${mb(mainEntry.bytes)} exceeds ${mb(MAIN_RAW_BUDGET)} budget`);
  }
  if (gzipBytes >= MAIN_GZIP_BUDGET) {
    errors.push(`Main entry gzip size ${kib(gzipBytes)} exceeds ${kib(MAIN_GZIP_BUDGET)} budget`);
  }
}

// COOP/COEP headers required for multi-threaded WASM (SharedArrayBuffer)
const headersPath = join(DIST_DIR, "_headers");
if (!existsSync(headersPath)) {
  errors.push("dist/_headers is missing (required for COOP/COEP multi-threaded WASM)");
} else {
  const headers = readFileSync(headersPath, "utf8");
  if (!/Cross-Origin-Opener-Policy:\s*same-origin/i.test(headers)) {
    errors.push("dist/_headers is missing 'Cross-Origin-Opener-Policy: same-origin'");
  }
  if (!/Cross-Origin-Embedder-Policy:\s*require-corp/i.test(headers)) {
    errors.push("dist/_headers is missing 'Cross-Origin-Embedder-Policy: require-corp'");
  }
  // Every inline <script> in a built page must be allowed by hash, or the live site would
  // block it (src/security/csp.test.ts also covers the flipbook preview's player script).
  const csp = headers.match(/^\s+Content-Security-Policy:\s*(.+)$/m)?.[1];
  if (!csp) {
    errors.push("dist/_headers is missing a Content-Security-Policy");
  } else {
    for (const f of files.filter((x) => x.path.endsWith(".html") && !x.path.startsWith("models/"))) {
      const html = readFileSync(join(DIST_DIR, f.path), "utf8");
      for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
        const hash = `'sha256-${createHash("sha256").update(m[1], "utf8").digest("base64")}'`;
        if (!csp.includes(hash)) {
          errors.push(`CSP in dist/_headers does not allow the inline script in ${f.path} (add ${hash})`);
        }
      }
    }
  }
}

// Service Worker precache manifest checks
const swPath = join(DIST_DIR, "sw.js");
if (!existsSync(swPath)) {
  errors.push("dist/sw.js is missing");
} else {
  const sw = readFileSync(swPath, "utf8");
  const manifestMatch = sw.match(/precacheAndRoute\(\s*(\[[\s\S]*?\])\s*,/);
  if (!manifestMatch) {
    errors.push("Could not find precacheAndRoute([...]) manifest in dist/sw.js");
  } else {
    const manifest = manifestMatch[1];
    if (!manifest.includes("pdf.worker.min-")) {
      errors.push("dist/sw.js precache manifest is missing pdf.worker.min-*.mjs");
    }
    if (!manifest.includes("ort-wasm-simd-threaded-")) {
      errors.push("dist/sw.js precache manifest is missing ort-wasm-simd-threaded-*.mjs");
    }
    if (/\.wasm["']/.test(manifest)) {
      errors.push("dist/sw.js precache manifest must NOT include .wasm files");
    }
    if (manifest.includes("_headers")) {
      errors.push("dist/sw.js precache manifest must NOT include _headers");
    }
    // The worker controls /app/ only: the landing, blog, privacy and terms pages are not its to cache
    const extraPages = [...manifest.matchAll(/"([^"]+\.html)"/g)].map((m) => m[1]).filter((u) => u !== "app/index.html");
    if (extraPages.length > 0) {
      errors.push(`dist/sw.js precache manifest must only include app/index.html, not: ${extraPages.join(", ")}`);
    }
    if (manifest.includes("models/")) {
      errors.push("dist/sw.js precache manifest must NOT include model files (they download on consent)");
    }
  }
}

// Licence notices that must accompany the shipped open-source code (scripts/generate-licenses.mjs)
if (!existsSync(join(DIST_DIR, "third-party-licenses.txt"))) {
  errors.push("dist/third-party-licenses.txt is missing (run scripts/generate-licenses.mjs after vite build)");
}

// Self-hosted model files (scripts/fetch-models.mjs): the site must serve every pinned file
// itself, or OCR would fail and the privacy page's "no other company" promise would be untested.
{
  const registrySrc = readFileSync(join(process.cwd(), "src/ml/modelRegistry.ts"), "utf8");
  const modelCommit = registrySrc.match(/PINNED_MODEL_COMMIT\s*=\s*"([0-9a-f]{40})"/)?.[1];
  const modelPaths = [
    ...new Set([...registrySrc.matchAll(/url:\s*`\$\{BASE_URL\}(\/[^`]+)`/g)].map((m) => m[1])),
    "/LICENSE",
    "/formula/LICENSE-pix2text-mfr",
  ];
  if (process.env.PDFDOCO_SKIP_MODELS === "1") {
    console.warn("\nWARNING: built without model files (PDFDOCO_SKIP_MODELS=1); OCR downloads will fail.");
  } else if (!modelCommit) {
    errors.push("Could not read PINNED_MODEL_COMMIT from src/ml/modelRegistry.ts");
  } else {
    const missing = modelPaths.filter((p) => !existsSync(join(DIST_DIR, "models", modelCommit, p)));
    if (missing.length > 0) {
      errors.push(`dist/models/${modelCommit.slice(0, 7)}… is missing ${missing.length} file(s): ${missing.join(", ")}`);
    }
  }
}

if (errors.length > 0) {
  console.error("\nERROR: Bundle/deployment budget checks failed:");
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log(
  "\nOK: All dist/ files, main-chunk budgets, _headers, SW precache and self-hosted model checks passed."
);
