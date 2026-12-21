import type { SrcRect } from "../state/types";

export type CleanScanPreset = "auto" | "bw" | "color";

export interface CleanScanOptions {
  preset: CleanScanPreset;
  deskew: boolean;
  /** Optional explicit angle override (skip auto-detection when provided). */
  angleDeg?: number;
}

export interface CleanScanResult {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  angleDeg: number;
}

/**
 * Rotates a normalized [0..1] rect around the page center (0.5, 0.5) by `-angleDeg`
 * (matching the deskew transform) so scanner-made text layers stay aligned.
 */
export function rotateRectAroundCenter(rect: SrcRect, angleDeg: number): SrcRect {
  if (!angleDeg || Math.abs(angleDeg) < 0.01) return { ...rect };
  const rad = (-angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const corners = [
    { x: rect.x, y: rect.y },
    { x: rect.x + rect.width, y: rect.y },
    { x: rect.x + rect.width, y: rect.y + rect.height },
    { x: rect.x, y: rect.y + rect.height },
  ].map(({ x, y }) => {
    const dx = x - 0.5;
    const dy = y - 0.5;
    return {
      x: 0.5 + dx * cos - dy * sin,
      y: 0.5 + dx * sin + dy * cos,
    };
  });

  const minX = Math.max(0, Math.min(...corners.map((c) => c.x)));
  const maxX = Math.min(1, Math.max(...corners.map((c) => c.x)));
  const minY = Math.max(0, Math.min(...corners.map((c) => c.y)));
  const maxY = Math.min(1, Math.max(...corners.map((c) => c.y)));

  return {
    x: minX,
    y: minY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  };
}

function toGrayscale(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const n = width * height;
  const gray = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    gray[i] = Math.round(0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2]);
  }
  return gray;
}

function downsampleGray(
  gray: Uint8Array,
  w: number,
  h: number,
  maxDim: number
): { gray: Uint8Array; w: number; h: number } {
  const scale = Math.min(1, maxDim / Math.max(w, h));
  if (scale >= 0.99) return { gray, w, h };
  const nw = Math.max(16, Math.round(w * scale));
  const nh = Math.max(16, Math.round(h * scale));
  const out = new Uint8Array(nw * nh);
  for (let y = 0; y < nh; y++) {
    const sy = Math.min(h - 1, Math.floor(y / scale));
    const sRow = sy * w;
    for (let x = 0; x < nw; x++) {
      const sx = Math.min(w - 1, Math.floor(x / scale));
      out[y * nw + x] = gray[sRow + sx];
    }
  }
  return { gray: out, w: nw, h: nh };
}

function projectionVarianceAtAngle(
  inkY: Int32Array,
  inkX: Int32Array,
  inkCount: number,
  cy: number,
  h: number,
  angleDeg: number
): number {
  const rad = (-angleDeg * Math.PI) / 180;
  const sin = Math.sin(rad);
  const cos = Math.cos(rad);
  const bins = h + 16;
  const hist = new Int32Array(bins);
  const yOffset = cy + 8;

  for (let i = 0; i < inkCount; i++) {
    const ry = Math.round(inkX[i] * sin + inkY[i] * cos + yOffset);
    if (ry >= 0 && ry < bins) hist[ry]++;
  }

  let sumSq = 0;
  let sum = 0;
  for (let i = 0; i < bins; i++) {
    const v = hist[i];
    sum += v;
    sumSq += v * v;
  }
  const mean = sum / bins;
  return sumSq / bins - mean * mean;
}

/**
 * Estimates page skew angle in degrees (-10..+10) via coarse-to-fine
 * horizontal projection-profile variance on dark ink pixels.
 * Returns positive angle when text lines tilt clockwise (down toward right),
 * so deskewing rotates by `-angleDeg` to straighten them.
 */
export function detectSkewAngle(gray: Uint8Array, width: number, height: number): number {
  const small = downsampleGray(gray, width, height, 420);
  const { gray: g, w, h } = small;

  // Estimate global background brightness via 16-bin histogram to pick adaptive ink threshold
  let sum = 0;
  for (let i = 0; i < g.length; i++) sum += g[i];
  const mean = sum / Math.max(1, g.length);
  const threshold = Math.max(40, Math.min(200, mean * 0.78));

  // Ignore extreme 4% outer border (dark scanner edges would bias the projection profile)
  const mx = Math.floor(w * 0.04);
  const my = Math.floor(h * 0.04);
  const cx = w / 2;
  const cy = h / 2;

  const xs: number[] = [];
  const ys: number[] = [];
  for (let y = my; y < h - my; y++) {
    const row = y * w;
    for (let x = mx; x < w - mx; x++) {
      if (g[row + x] < threshold) {
        xs.push(x - cx);
        ys.push(y - cy);
      }
    }
  }
  if (xs.length < 40) return 0;

  // Subsample evenly if very dense so skew search stays fast (<30ms)
  const step = Math.max(1, Math.floor(xs.length / 12000));
  const count = Math.ceil(xs.length / step);
  const inkX = new Int32Array(count);
  const inkY = new Int32Array(count);
  let k = 0;
  for (let i = 0; i < xs.length; i += step) {
    inkX[k] = xs[i];
    inkY[k] = ys[i];
    k++;
  }

  let bestAngle = 0;
  let bestScore = -1;
  // Coarse sweep: -10°..+10° in 1.0° steps
  for (let a = -10; a <= 10; a += 1) {
    const score = projectionVarianceAtAngle(inkY, inkX, k, cy, h, a);
    if (score > bestScore) {
      bestScore = score;
      bestAngle = a;
    }
  }

  // Fine sweep around best coarse angle: ±1.4° in 0.2° steps
  const center = bestAngle;
  for (let a = center - 1.4; a <= center + 1.401; a += 0.2) {
    if (a < -10 || a > 10) continue;
    const score = projectionVarianceAtAngle(inkY, inkX, k, cy, h, a);
    if (score > bestScore) {
      bestScore = score;
      bestAngle = a;
    }
  }

  const rounded = Math.round(bestAngle * 10) / 10;
  return Math.abs(rounded) < 0.25 ? 0 : rounded;
}

function rotateRgbaBilinear(
  src: Uint8ClampedArray,
  w: number,
  h: number,
  angleDeg: number
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  const rad = (angleDeg * Math.PI) / 180; // inverse mapping to rotate image by -angleDeg
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;

  for (let y = 0; y < h; y++) {
    const dy = y - cy;
    for (let x = 0; x < w; x++) {
      const dx = x - cx;
      const sx = dx * cos - dy * sin + cx;
      const sy = dx * sin + dy * cos + cy;
      const oi = (y * w + x) * 4;

      if (sx < 0 || sy < 0 || sx >= w - 1 || sy >= h - 1) {
        out[oi] = 255;
        out[oi + 1] = 255;
        out[oi + 2] = 255;
        out[oi + 3] = 255;
        continue;
      }

      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const fx = sx - x0;
      const fy = sy - y0;
      const i00 = (y0 * w + x0) * 4;
      const i10 = i00 + 4;
      const i01 = i00 + w * 4;
      const i11 = i01 + 4;

      for (let c = 0; c < 3; c++) {
        const top = src[i00 + c] + (src[i10 + c] - src[i00 + c]) * fx;
        const bot = src[i01 + c] + (src[i11 + c] - src[i01 + c]) * fx;
        out[oi + c] = Math.round(top + (bot - top) * fy);
      }
      out[oi + 3] = 255;
    }
  }
  return out;
}

/**
 * A block that lies wholly inside a dark object (a photo, a black banner, a filled box)
 * holds no paper, so its brightest pixel is the object itself. Dividing by that would
 * bleach the object to white. Shadows dim paper gradually and rarely below about half
 * of the brightest paper, so any block well below that is treated as content: its
 * background is filled in from the surrounding paper blocks instead.
 */
function fillContentBlocks(grid: Float32Array, gw: number, gh: number): void {
  const sorted = Array.from(grid).sort((a, b) => a - b);
  const paper = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))];
  const minPaper = paper * 0.5;
  const valid = new Uint8Array(grid.length);
  let invalid = 0;
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] >= minPaper) valid[i] = 1;
    else invalid++;
  }
  if (invalid === 0) return;
  if (invalid === grid.length) {
    grid.fill(paper);
    return;
  }
  // Grow the paper estimate inwards, one ring of blocks per pass.
  while (invalid > 0) {
    const next: Array<[number, number]> = [];
    for (let by = 0; by < gh; by++) {
      for (let bx = 0; bx < gw; bx++) {
        const i = by * gw + bx;
        if (valid[i]) continue;
        let sum = 0;
        let count = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = by + dy;
          if (ny < 0 || ny >= gh) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = bx + dx;
            if (nx < 0 || nx >= gw) continue;
            const j = ny * gw + nx;
            if (valid[j]) {
              sum += grid[j];
              count++;
            }
          }
        }
        if (count > 0) next.push([i, sum / count]);
      }
    }
    if (next.length === 0) break;
    for (const [i, v] of next) {
      grid[i] = v;
      valid[i] = 1;
    }
    invalid -= next.length;
  }
}

/**
 * Estimates local background illumination via a fast downsampled max-filter
 * followed by bilinear upsampling — cancels shadows & uneven lighting cleanly.
 */
function estimateBackgroundLuminance(gray: Uint8Array, w: number, h: number): Float32Array {
  const block = Math.max(8, Math.round(Math.max(w, h) / 48));
  const gw = Math.max(1, Math.ceil(w / block));
  const gh = Math.max(1, Math.ceil(h / block));
  const grid = new Float32Array(gw * gh);

  for (let by = 0; by < gh; by++) {
    const yStart = by * block;
    const yEnd = Math.min(h, yStart + block);
    for (let bx = 0; bx < gw; bx++) {
      const xStart = bx * block;
      const xEnd = Math.min(w, xStart + block);
      // Use the ~90th percentile brightness proxy (max minus gentle margin)
      let maxVal = 0;
      for (let y = yStart; y < yEnd; y += 2) {
        const row = y * w;
        for (let x = xStart; x < xEnd; x += 2) {
          const v = gray[row + x];
          if (v > maxVal) maxVal = v;
        }
      }
      grid[by * gw + bx] = Math.max(48, maxVal);
    }
  }

  fillContentBlocks(grid, gw, gh);

  // Smooth the coarse background grid with a 3x3 box pass
  const smooth = new Float32Array(gw * gh);
  for (let by = 0; by < gh; by++) {
    for (let bx = 0; bx < gw; bx++) {
      let sum = 0;
      let count = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = by + dy;
        if (ny < 0 || ny >= gh) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = bx + dx;
          if (nx < 0 || nx >= gw) continue;
          sum += grid[ny * gw + nx];
          count++;
        }
      }
      smooth[by * gw + bx] = sum / count;
    }
  }

  // Upsample bilinearly to full width x height
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const gy = Math.min(gh - 1, Math.max(0, (y + 0.5) / block - 0.5));
    const y0 = Math.floor(gy);
    const y1 = Math.min(gh - 1, y0 + 1);
    const fy = gy - y0;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const gx = Math.min(gw - 1, Math.max(0, (x + 0.5) / block - 0.5));
      const x0 = Math.floor(gx);
      const x1 = Math.min(gw - 1, x0 + 1);
      const fx = gx - x0;

      const top = smooth[y0 * gw + x0] + (smooth[y0 * gw + x1] - smooth[y0 * gw + x0]) * fx;
      const bot = smooth[y1 * gw + x0] + (smooth[y1 * gw + x1] - smooth[y1 * gw + x0]) * fx;
      out[row + x] = top + (bot - top) * fy;
    }
  }
  return out;
}

const clamp255 = (v: number) => (v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v));

/**
 * Cleans a scanned RGBA image buffer: optional auto-deskew + local illumination
 * whitening under one of 3 presets (`auto`, `bw`, `color`).
 */
export function cleanScanImageData(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: CleanScanOptions
): CleanScanResult {
  let working: Uint8ClampedArray = new Uint8ClampedArray(rgba);
  let angleDeg = 0;

  if (options.deskew) {
    if (options.angleDeg !== undefined) {
      angleDeg = options.angleDeg;
    } else {
      const gray = toGrayscale(working, width, height);
      angleDeg = detectSkewAngle(gray, width, height);
    }
    if (Math.abs(angleDeg) >= 0.25) {
      working = rotateRgbaBilinear(working, width, height, angleDeg);
    }
  }

  const grayAfter = toGrayscale(working, width, height);
  const bg = estimateBackgroundLuminance(grayAfter, width, height);
  const n = width * height;

  if (options.preset === "bw") {
    // Crisp high-contrast B&W with soft anti-aliased edge transition
    for (let i = 0; i < n; i++) {
      const norm = grayAfter[i] / bg[i];
      let v: number;
      if (norm >= 0.84) {
        v = 255;
      } else if (norm <= 0.62) {
        v = 0;
      } else {
        v = Math.round(((norm - 0.62) / (0.84 - 0.62)) * 255);
      }
      const o = i * 4;
      working[o] = v;
      working[o + 1] = v;
      working[o + 2] = v;
      working[o + 3] = 255;
    }
  } else if (options.preset === "auto") {
    // Whiten shadows to pure white while preserving color stamps, logos, and blue ink
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      const r = working[o];
      const g = working[o + 1];
      const b = working[o + 2];
      const gain = Math.min(2.6, 255 / bg[i]);

      let nr = r * gain;
      let ng = g * gain;
      let nb = b * gain;

      const maxC = Math.max(nr, ng, nb);
      const minC = Math.min(nr, ng, nb);
      const chroma = maxC - minC;
      const lum = 0.299 * nr + 0.587 * ng + 0.114 * nb;

      if (lum > 224 && chroma < 24) {
        // Snap near-white neutral paper to clean white
        nr = 255;
        ng = 255;
        nb = 255;
      } else if (chroma < 18) {
        // Slightly deepen grey text strokes for readability
        const stretched = (lum - 16) * (255 / 228);
        nr = ng = nb = stretched;
      } else {
        // Keep colored ink/stamps vivid against whitened paper
        nr = (nr - 10) * 1.04;
        ng = (ng - 10) * 1.04;
        nb = (nb - 10) * 1.04;
      }

      working[o] = clamp255(nr);
      working[o + 1] = clamp255(ng);
      working[o + 2] = clamp255(nb);
      working[o + 3] = 255;
    }
  } else {
    // Color Enhanced: gentle shadow lift preserving full color fidelity
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      const gain = Math.min(2.0, 248 / bg[i]);
      working[o] = clamp255(working[o] * gain);
      working[o + 1] = clamp255(working[o + 1] * gain);
      working[o + 2] = clamp255(working[o + 2] * gain);
      working[o + 3] = 255;
    }
  }

  return { data: working, width, height, angleDeg };
}
