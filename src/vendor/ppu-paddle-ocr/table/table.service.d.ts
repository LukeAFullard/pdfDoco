// Vendored from ppu-paddle-ocr@6.12.0 (MIT) — see ../LICENSE

import type { InferenceSession } from "onnxruntime-common";
import type { Box } from "../../interface.js";
import type { CoreCanvas, PlatformProvider } from "../platform.js";
import type { TableStructure } from "./structure.js";
/** Input size of SLANet and SLANet_plus, in pixels. */
export declare const SLANET_SIZE = 488;
/** Input size of SLANeXt, in pixels. */
export declare const SLANEXT_SIZE = 512;
/** Reads the structure of a table. */
export type TableReader = {
    /** Structure of the table in `region`, with cell boxes in the pixels of `canvas`. */
    run: (canvas: CoreCanvas, region: Box) => Promise<TableStructure>;
};
/** Reads the rows, columns and spans of a table with a SLANet model. */
export declare class TableService implements TableReader {
    private readonly platform;
    private readonly session;
    private readonly inputSize;
    constructor(platform: PlatformProvider, session: InferenceSession, inputSize: number);
    run(canvas: CoreCanvas, region: Box): Promise<TableStructure>;
}
