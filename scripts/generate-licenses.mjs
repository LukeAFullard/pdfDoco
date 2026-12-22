#!/usr/bin/env node
/**
 * Writes dist/third-party-licenses.txt: the licence texts and copyright notices of every
 * open-source package, font and model that pdfDoco sends to visitors' browsers. MIT, ISC,
 * BSD and Apache-2.0 all require these notices to accompany copies of the code, and the
 * site serves such copies on every visit. Linked from the landing footer and the app's
 * Privacy & licenses dialog. Runs as part of `npm run build`.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist");
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const rule = "=".repeat(78);

const lock = JSON.parse(read("package-lock.json"));
const ownName = lock.name;
// Production dependencies only (what can end up in the bundle), without platform binaries
const packages = Object.entries(lock.packages)
  .filter(([path, meta]) => path.startsWith("node_modules/") && !meta.dev && !meta.optional && !meta.devOptional)
  .map(([path, meta]) => ({ path, name: path.slice(path.lastIndexOf("node_modules/") + 13), meta }))
  .filter((p) => existsSync(join(ROOT, p.path)) && p.name !== ownName && !p.name.startsWith("@types/"))
  .sort((a, b) => a.name.localeCompare(b.name));

const APACHE_TEXT = read("node_modules/pdfjs-dist/LICENSE");
const OFL_TEXT = read("node_modules/@fontsource/ibm-plex-sans/LICENSE");
const mitText = (holder) => `MIT License

Copyright (c) ${holder}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;
const iscText = (holder) => `ISC License

Copyright (c) ${holder}

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.`;

// Copyright holders for packages that ship no licence file of their own
const HOLDERS = {
  "onnxruntime-web": "Microsoft Corporation",
  "onnxruntime-common": "Microsoft Corporation",
  "@llamaindex/liteparse-wasm": "LlamaIndex, Inc. (bundles PDFium, Copyright The PDFium Authors, BSD-3-Clause / Apache-2.0)",
};

function personName(author) {
  if (!author) return "";
  const raw = typeof author === "string" ? author : author.name ?? "";
  return raw.replace(/\s*[<(][^>)]*[>)]/g, "").trim();
}

function licenceFor(pkg) {
  const dir = join(ROOT, pkg.path);
  const files = readdirSync(dir)
    .filter((f) => /^(licen[cs]e|copying|notice)/i.test(f))
    .sort((a, b) => (/notice/i.test(a) ? 1 : 0) - (/notice/i.test(b) ? 1 : 0));
  if (files.length > 0) return files.map((f) => readFileSync(join(dir, f), "utf8").trim()).join("\n\n");
  const pj = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const holder = HOLDERS[pkg.name] ?? (personName(pj.author) || `the ${pkg.name} authors`);
  const spdx = pkg.meta.license ?? pj.license;
  if (spdx === "MIT") return mitText(holder);
  if (spdx === "ISC") return iscText(holder);
  if (spdx === "Apache-2.0") return `Copyright ${holder}\n\n${APACHE_TEXT.trim()}`;
  throw new Error(`generate-licenses: ${pkg.name} (${spdx}) has no licence file and no template`);
}

const sections = [];
const add = (title, licence, text) => sections.push(`${rule}\n${title}\nLicense: ${licence}\n${rule}\n\n${text.trim()}\n`);

for (const pkg of packages) {
  add(`${pkg.name} ${pkg.meta.version ?? ""}`.trim(), pkg.meta.license ?? "see below", licenceFor(pkg));
}

add(
  "ppu-paddle-ocr formula and table services (vendored in src/vendor/ppu-paddle-ocr)",
  "MIT",
  read("src/vendor/ppu-paddle-ocr/LICENSE")
);
add(
  "Liberation Sans (fonts/LiberationSans-Regular.ttf)",
  "OFL-1.1",
  `Digitized data copyright (c) 2010 Google Corporation.\nCopyright (c) 2012 Red Hat, Inc.\n\nThe SIL Open Font License text follows (as reproduced with IBM Plex above).\n\n${OFL_TEXT.replace(/^[\s\S]*?(SIL OPEN FONT LICENSE)/i, "$1")}`
);

// AI models served from /models/<commit>/ (downloaded only after the user agrees)
const registry = read("src/ml/modelRegistry.ts");
const commit = registry.match(/PINNED_MODEL_COMMIT\s*=\s*"([0-9a-f]{40})"/)?.[1];
const modelDir = commit ? join(ROOT, "public/models", commit) : "";
const modelLicence = (rel) => (modelDir && existsSync(join(modelDir, rel)) ? readFileSync(join(modelDir, rel), "utf8") : null);
const paddle = modelLicence("LICENSE");
const pix2text = modelLicence("formula/LICENSE-pix2text-mfr");
if (paddle) {
  add(
    "PP-OCRv6 tiny, PP-OCRv5 and SLANet_plus models (PaddlePaddle / PaddleOCR Authors; ONNX conversions by ppu-paddle-ocr-models)",
    "Apache-2.0",
    paddle
  );
}
if (pix2text) add("pix2text-mfr formula model (Breezedeus)", "MIT", pix2text);

const ownCopyright = read("LICENSE").match(/^Copyright.*$/m)?.[0] ?? "";
const header = `pdfDoco: third-party licences
${rule}

pdfDoco is free software under the MIT License (${ownCopyright}).
Your browser receives the open-source components below when you use pdfDoco. Their
copyright notices and licence texts are reproduced here as those licences require.

Source code: https://github.com/LukeAFullard/pdfDoco
Generated at build time by scripts/generate-licenses.mjs from the installed packages.

Contents
--------
${sections.map((s) => `  - ${s.split("\n")[1]}`).join("\n")}

`;

if (!existsSync(DIST)) {
  console.error("generate-licenses: dist/ not found; run after vite build");
  process.exit(1);
}
writeFileSync(join(DIST, "third-party-licenses.txt"), header + sections.join("\n"));
console.log(`generate-licenses: wrote dist/third-party-licenses.txt (${sections.length} components).`);
