// Vendored from ppu-paddle-ocr@6.12.0 (MIT) — see ../LICENSE

/** Turns the formula model's token ids back into LaTeX. */
export type FormulaTokenizer = {
    /** Id that starts and ends a formula. */
    boundary: number;
    decode: (ids: readonly number[]) => string;
};
/** Read a Hugging Face `tokenizer.json` with a byte-level BPE vocabulary. */
export declare function parseFormulaTokenizer(source: ArrayBuffer): FormulaTokenizer;
