// Vendored from ppu-paddle-ocr@6.12.0 (MIT) — see ../LICENSE

import type { Box } from "../../interface.js";
import type { FloatOutput } from "../document/image-tensor.js";
/** One cell of a table: where it sits in the grid and on the page. */
export type TableCellSlot = {
    /** First row of the cell, from 0. */
    row: number;
    /** First column of the cell, from 0. */
    column: number;
    rowSpan: number;
    columnSpan: number;
    /** True when the cell is in the table's header. */
    header: boolean;
    box: Box;
};
/** The structure the model read, before any text is placed in it. */
export type TableStructure = {
    cells: TableCellSlot[];
    /**
     * Mean score of the structure tokens (0-1). For a table found from the
     * positions of its words, the share of its lines with text in several columns.
     */
    score: number;
};
/**
 * Decode SLANet's two outputs: an 8-number corner polygon and the class
 * scores, one of each per output step.
 *
 * @param longSide - Longest side of the table image, in pixels. The model
 *   sees that side scaled to its input size, so it is the unit of the corners.
 */
export declare function decodeTableStructure(corners: FloatOutput, scores: FloatOutput, longSide: number): TableStructure;
