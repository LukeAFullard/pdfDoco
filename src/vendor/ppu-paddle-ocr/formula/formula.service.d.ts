// Vendored from ppu-paddle-ocr@6.12.0 (MIT) — see ../LICENSE

import type { InferenceSession } from "onnxruntime-common";
import type { Box } from "../../interface.js";
import type { CoreCanvas, PlatformProvider } from "../platform.js";
import type { FormulaTokenizer } from "./tokenizer.js";
/**
 * How the decoder runs. `"full"` is one graph that reads every token so far on
 * each step. `"cached"` is a first step that also returns the key and value
 * cache, and a step that reads one token and the cache.
 */
export type FormulaDecoder = {
    kind: "full";
    session: InferenceSession;
} | {
    kind: "cached";
    first: InferenceSession;
    next: InferenceSession;
};
/** A formula read from the page. */
export type FormulaResult = {
    latex: string;
    /** Mean probability of the chosen tokens (0-1). */
    confidence: number;
};
/** Reads a formula image as LaTeX with an encoder and a greedy decoder. */
export declare class FormulaService {
    private readonly platform;
    private readonly encoder;
    private readonly decoder;
    private readonly tokenizer;
    constructor(platform: PlatformProvider, encoder: InferenceSession, decoder: FormulaDecoder, tokenizer: FormulaTokenizer);
    /** The formula in `region`; `latex` is empty when it is blank or too long to read. */
    run(canvas: CoreCanvas, region: Box): Promise<FormulaResult>;
    private decode;
    /**
     * One decoder step. The full decoder reads every token so far; the cached
     * one reads the last token and `cache`, whose replaced tensors it releases.
     */
    private nextToken;
}
