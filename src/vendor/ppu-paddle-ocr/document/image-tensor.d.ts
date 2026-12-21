// Vendored from ppu-paddle-ocr@6.12.0 (MIT) — see ../LICENSE

import type { InferenceSession } from "onnxruntime-common";
import type { Box } from "../../interface.js";
import type { CoreCanvas, PlatformProvider } from "../platform.js";
/** How a model expects its input pixels: channel order, then per-channel mean and deviation. */
export type PixelFormat = {
    /** Order of the three channel planes. */
    order: "rgb" | "bgr";
    /** Subtracted from each 0..1 value, by plane position (not by colour). */
    mean: readonly [number, number, number];
    /** Divides each value after the mean, by plane position. */
    std: readonly [number, number, number];
};
/** PaddlePaddle's ImageNet statistics, applied by plane position. */
export declare const IMAGENET_MEAN: readonly [number, number, number];
export declare const IMAGENET_STD: readonly [number, number, number];
/** Draw `region` of `source` onto a new canvas of the given size. */
export declare function resizeRegion(platform: PlatformProvider, source: CoreCanvas, region: Box, width: number, height: number): CoreCanvas;
/**
 * Write a canvas into the top-left corner of one CHW image inside `tensor`.
 *
 * `planeWidth` x `planeHeight` is the model's input size. When the canvas is
 * smaller, the rest of each plane keeps its zeros, which is how PaddleX pads.
 */
export declare function writeCanvasToTensor(canvas: CoreCanvas, format: PixelFormat, tensor: Float32Array, planeWidth: number, planeHeight: number, imageIndex?: number): void;
/** Float output of a model, copied out of the runtime. */
export type FloatOutput = {
    data: Float32Array;
    dims: readonly number[];
};
/** Copy a named float32 output and release the runtime's tensor. */
export declare function takeFloatOutput(results: InferenceSession.OnnxValueMapType, name: string | undefined, model: string): FloatOutput;
/** Run a session that takes one image batch, and release the input afterwards. */
export declare function runImageBatch(platform: PlatformProvider, session: InferenceSession, tensor: Float32Array, dims: readonly number[], model: string): Promise<InferenceSession.OnnxValueMapType>;
