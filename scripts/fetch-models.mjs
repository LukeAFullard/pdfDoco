#!/usr/bin/env node
/**
 * Puts the pinned OCR / table / equation model files into public/models/<commit>/ so the
 * site serves them itself. Visitors' browsers then never contact a third party, and the
 * privacy page can say so.
 *
 * Paths and SHA-256 digests are read from src/ml/modelRegistry.ts (single source of truth).
 * Files already present with the right digest are kept; anything else is downloaded from
 * the pinned upstream commit and verified before it is written. The build fails rather
 * than ship a model it could not verify.
 *
 *   npm run models                 fetch or verify (runs automatically before `npm run build`)
 *   PDFDOCO_SKIP_MODELS=1          skip, e.g. offline; OCR, tables and equations won't download
 *
 * Behind an HTTPS proxy on Node 22, run with NODE_USE_ENV_PROXY=1.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const registry = readFileSync(join(ROOT, "src/ml/modelRegistry.ts"), "utf8");

const commit = registry.match(/PINNED_MODEL_COMMIT\s*=\s*"([0-9a-f]{40})"/)?.[1];
const upstream = registry.match(/UPSTREAM_MODEL_BASE_URL\s*=\s*`([^`$]+)\$\{PINNED_MODEL_COMMIT\}`/)?.[1];
if (!commit || !upstream) {
  console.error("fetch-models: could not read PINNED_MODEL_COMMIT / UPSTREAM_MODEL_BASE_URL from modelRegistry.ts");
  process.exit(1);
}
const upstreamBase = `${upstream}${commit}`;

/** @type {Map<string, string>} path -> sha256 */
const files = new Map();
for (const m of registry.matchAll(/url:\s*`\$\{BASE_URL\}(\/[^`]+)`,\s*sha256:\s*"([0-9a-f]{64})"/g)) {
  const [, path, sha] = m;
  if (files.has(path) && files.get(path) !== sha) {
    console.error(`fetch-models: ${path} is listed with two different digests`);
    process.exit(1);
  }
  files.set(path, sha);
}
const assetCount = (registry.match(/\bsha256:\s*"/g) ?? []).length;
const parsedCount = [...registry.matchAll(/url:\s*`\$\{BASE_URL\}\/[^`]+`,\s*sha256:/g)].length;
if (files.size === 0 || parsedCount !== assetCount) {
  console.error(`fetch-models: parsed ${parsedCount} of ${assetCount} registry assets; update the pattern`);
  process.exit(1);
}
// Licences that must travel with the weights (Apache-2.0 for PaddleOCR, MIT for pix2text-mfr)
files.set("/LICENSE", "c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4");
files.set("/formula/LICENSE-pix2text-mfr", "416a9f7130fa7f1800ab3d766e3e9535a8e8951eee7abbffd2974b8e9947e47b");

const modelsRoot = join(ROOT, "public/models");
const outDir = join(modelsRoot, commit);

if (process.env.PDFDOCO_SKIP_MODELS === "1") {
  console.warn(
    "fetch-models: SKIPPED (PDFDOCO_SKIP_MODELS=1). This build will not be able to download OCR, table or equation models."
  );
  process.exit(0);
}

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const mib = (n) => `${(n / 1024 / 1024).toFixed(1)} MiB`;

let downloaded = 0;
let kept = 0;
let bytes = 0;
for (const [path, expected] of files) {
  const target = join(outDir, path);
  if (existsSync(target) && sha256(readFileSync(target)) === expected) {
    kept++;
    continue;
  }
  const url = `${upstreamBase}${path}`;
  let buf;
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      buf = Buffer.from(await res.arrayBuffer());
      break;
    } catch (err) {
      if (attempt >= 4) {
        console.error(`fetch-models: could not download ${url}: ${err.message}`);
        console.error("Set PDFDOCO_SKIP_MODELS=1 to build without models (OCR downloads will fail).");
        process.exit(1);
      }
      await new Promise((r) => setTimeout(r, attempt * 2000));
    }
  }
  const actual = sha256(buf);
  if (actual !== expected) {
    console.error(`fetch-models: integrity check failed for ${path}\n  expected ${expected}\n  received ${actual}`);
    process.exit(1);
  }
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(`${target}.part`, buf);
  renameSync(`${target}.part`, target);
  downloaded++;
  bytes += buf.length;
  console.log(`  ✓ ${path} (${mib(buf.length)})`);
}

// Drop files from older pinned commits so they aren't deployed
if (existsSync(modelsRoot)) {
  for (const entry of readdirSync(modelsRoot)) {
    if (entry !== commit) rmSync(join(modelsRoot, entry), { recursive: true, force: true });
  }
}

console.log(
  `fetch-models: ${files.size} files verified for commit ${commit.slice(0, 7)} ` +
    `(${kept} already present, ${downloaded} downloaded${downloaded ? `, ${mib(bytes)}` : ""}).`
);
