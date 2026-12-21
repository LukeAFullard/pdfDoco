// Local type shim for vendored ppu-paddle-ocr@6.12.0 (MIT) files.
import type * as ort from "onnxruntime-web";

export interface CoreCanvas {
  width: number;
  height: number;
  getContext(type: "2d"): CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
}

export interface PlatformProvider {
  ort: typeof ort;
  createCanvas(width: number, height: number): CoreCanvas;
}
