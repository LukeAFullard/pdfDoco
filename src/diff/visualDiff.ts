import pixelmatch from "pixelmatch";

export interface VisualDiffResult {
  diffCanvas: HTMLCanvasElement;
  diffPixels: number;
  totalPixels: number;
}

function drawOntoSize(
  source: HTMLCanvasElement,
  width: number,
  height: number
): ImageData {
  const tmp = document.createElement("canvas");
  tmp.width = width;
  tmp.height = height;
  const ctx = tmp.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(source, 0, 0);
  const data = ctx.getImageData(0, 0, width, height);
  tmp.width = 0;
  tmp.height = 0;
  return data;
}

/**
 * Compares two rendered page canvases using pixelmatch (ISC), highlighting visual
 * differences (scans, diagrams, signatures, stamps, layout shifts) in crisp red.
 */
export function computeVisualDiffCanvas(
  canvasA: HTMLCanvasElement,
  canvasB: HTMLCanvasElement
): VisualDiffResult {
  const width = Math.max(1, canvasA.width, canvasB.width);
  const height = Math.max(1, canvasA.height, canvasB.height);

  const imgA = drawOntoSize(canvasA, width, height);
  const imgB = drawOntoSize(canvasB, width, height);

  const diffCanvas = document.createElement("canvas");
  diffCanvas.width = width;
  diffCanvas.height = height;
  const diffCtx = diffCanvas.getContext("2d")!;
  const diffData = diffCtx.createImageData(width, height);

  const diffPixels = pixelmatch(imgA.data, imgB.data, diffData.data, width, height, {
    threshold: 0.12,
    alpha: 0.25,
    diffColor: [185, 58, 43],
    diffColorAlt: [30, 127, 87],
  });

  diffCtx.putImageData(diffData, 0, 0);
  return { diffCanvas, diffPixels, totalPixels: width * height };
}
