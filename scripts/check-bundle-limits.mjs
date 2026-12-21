import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const DIST_DIR = join(process.cwd(), "dist");
const CF_PAGES_LIMIT = 25 * 1024 * 1024; // 25 MiB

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

const oversized = files.filter((f) => f.bytes > CF_PAGES_LIMIT);
if (oversized.length > 0) {
  console.error("\nERROR: File(s) exceed Cloudflare Pages 25 MiB per-file limit:");
  for (const f of oversized) console.error(`  - ${f.path} (${mb(f.bytes)})`);
  process.exit(1);
}
console.log("\nOK: All dist/ files are within the 25 MiB Cloudflare Pages limit.");
