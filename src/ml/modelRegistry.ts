/**
 * Exact pinned ML model packs matched to ppu-paddle-ocr@6.12.0 model-catalogue.js.
 * Optional VITE_MODEL_MIRROR_URL overrides the default Hugging Face mirror base URL
 * so deployments can serve weights from an InYourOwnBrowser-controlled R2 / HF mirror.
 */
const DEFAULT_BASE_URL = "https://huggingface.co/snowfluke/ppu-paddle-ocr-models/resolve/main";
const BASE_URL = (import.meta.env.VITE_MODEL_MIRROR_URL || DEFAULT_BASE_URL).replace(/\/+$/, "");

export type ModelPackId =
  | "pp-ocrv6-tiny"
  | "pp-ocrv5-cyrillic"
  | "pp-ocrv5-arabic"
  | "pp-ocrv5-korean"
  | "pp-ocrv5-devanagari"
  | "slanet-plus"
  | "pix2text-mfr-int8";

export interface ModelAssetSpec {
  key: string;
  url: string;
  /** Optional pinned SHA-256 hex digest (verified before writing to browser cache). */
  sha256?: string;
}

export interface ModelPackSpec {
  id: ModelPackId;
  name: string;
  category: "ocr" | "table" | "formula";
  license: string;
  attribution: string;
  approxBytes: number;
  approxLabel: string;
  description: string;
  assets: ModelAssetSpec[];
}

export const MODEL_REGISTRY: Record<ModelPackId, ModelPackSpec> = {
  "pp-ocrv6-tiny": {
    id: "pp-ocrv6-tiny",
    name: "PP-OCRv6 tiny (50+ languages)",
    category: "ocr",
    license: "Apache-2.0",
    attribution: "PaddlePaddle / PaddleOCR Authors",
    approxBytes: 6_150_000,
    approxLabel: "~6.15 MB",
    description: "Fast unified OCR model for Latin, accented, CJK, and 50+ languages.",
    assets: [
      { key: "det", url: `${BASE_URL}/detection/ort/PP-OCRv6_tiny_det.ort` },
      { key: "rec", url: `${BASE_URL}/recognition/ort/PP-OCRv6_tiny_rec.ort` },
      { key: "dict", url: `${BASE_URL}/recognition/ppocrv6_tiny_dict.txt` },
    ],
  },
  "pp-ocrv5-cyrillic": {
    id: "pp-ocrv5-cyrillic",
    name: "PP-OCRv5 Cyrillic script pack",
    category: "ocr",
    license: "Apache-2.0",
    attribution: "PaddlePaddle / PaddleOCR Authors",
    approxBytes: 12_000_000,
    approxLabel: "~12 MB",
    description: "Specialized recognizer for Russian, Ukrainian, Bulgarian, and Cyrillic scans.",
    assets: [
      { key: "det", url: `${BASE_URL}/detection/PP-OCRv5_mobile_det_infer.onnx` },
      {
        key: "rec",
        url: `${BASE_URL}/recognition/multi/cyrillic/v5/cyrillic_PP-OCRv5_mobile_rec_infer.onnx`,
      },
      { key: "dict", url: `${BASE_URL}/recognition/multi/cyrillic/v5/ppocrv5_cyrillic_dict.txt` },
    ],
  },
  "pp-ocrv5-arabic": {
    id: "pp-ocrv5-arabic",
    name: "PP-OCRv5 Arabic script pack",
    category: "ocr",
    license: "Apache-2.0",
    attribution: "PaddlePaddle / PaddleOCR Authors",
    approxBytes: 12_000_000,
    approxLabel: "~12 MB",
    description: "Specialized recognizer for Arabic and Persian scanned pages.",
    assets: [
      { key: "det", url: `${BASE_URL}/detection/PP-OCRv5_mobile_det_infer.onnx` },
      {
        key: "rec",
        url: `${BASE_URL}/recognition/multi/arabic/v5/arabic_PP-OCRv5_mobile_rec_infer.onnx`,
      },
      { key: "dict", url: `${BASE_URL}/recognition/multi/arabic/v5/ppocrv5_arabic_dict.txt` },
    ],
  },
  "pp-ocrv5-korean": {
    id: "pp-ocrv5-korean",
    name: "PP-OCRv5 Korean script pack",
    category: "ocr",
    license: "Apache-2.0",
    attribution: "PaddlePaddle / PaddleOCR Authors",
    approxBytes: 12_000_000,
    approxLabel: "~12 MB",
    description: "Specialized recognizer for Korean Hangul scanned pages.",
    assets: [
      { key: "det", url: `${BASE_URL}/detection/PP-OCRv5_mobile_det_infer.onnx` },
      {
        key: "rec",
        url: `${BASE_URL}/recognition/multi/korean/v5/korean_PP-OCRv5_mobile_rec_infer.onnx`,
      },
      { key: "dict", url: `${BASE_URL}/recognition/multi/korean/v5/ppocrv5_korean_dict.txt` },
    ],
  },
  "pp-ocrv5-devanagari": {
    id: "pp-ocrv5-devanagari",
    name: "PP-OCRv5 Devanagari script pack",
    category: "ocr",
    license: "Apache-2.0",
    attribution: "PaddlePaddle / PaddleOCR Authors",
    approxBytes: 12_000_000,
    approxLabel: "~12 MB",
    description: "Specialized recognizer for Hindi, Marathi, and Sanskrit scanned pages.",
    assets: [
      { key: "det", url: `${BASE_URL}/detection/PP-OCRv5_mobile_det_infer.onnx` },
      {
        key: "rec",
        url: `${BASE_URL}/recognition/multi/devanagari/v5/devanagari_PP-OCRv5_mobile_rec_infer.onnx`,
      },
      {
        key: "dict",
        url: `${BASE_URL}/recognition/multi/devanagari/v5/ppocrv5_devanagari_dict.txt`,
      },
    ],
  },
  "slanet-plus": {
    id: "slanet-plus",
    name: "SLANet_plus (Table Structure)",
    category: "table",
    license: "Apache-2.0",
    attribution: "PaddlePaddle / PaddleOCR Authors",
    approxBytes: 8_000_000,
    approxLabel: "~8 MB",
    description:
      "Reconstructs borderless or scanned table rows, columns, and cell boxes locally (pinned official export).",
    assets: [
      // Exact official export pinned by ppu-paddle-ocr@6.12.0 TABLE_MODEL_URL (avoids ShapeInferenceError)
      { key: "table", url: `${BASE_URL}/table/SLANet_plus_official.onnx` },
    ],
  },
  "pix2text-mfr-int8": {
    id: "pix2text-mfr-int8",
    name: "pix2text-mfr-int8 (Equation OCR)",
    category: "formula",
    license: "MIT",
    attribution: "Copyright (c) 2024 Breezedeus & Microsoft Corporation (TrOCR initial weights)",
    approxBytes: 41_000_000,
    approxLabel: "~41 MB",
    description: "Converts cropped math formulas directly into LaTeX locally.",
    assets: [
      { key: "encoder", url: `${BASE_URL}/formula/pix2text-mfr-int8_encoder.onnx` },
      { key: "decoder", url: `${BASE_URL}/formula/pix2text-mfr-int8_decoder.onnx` },
      {
        key: "decoderWithPast",
        url: `${BASE_URL}/formula/pix2text-mfr-int8_decoder_with_past.onnx`,
      },
      { key: "tokenizer", url: `${BASE_URL}/formula/pix2text-mfr_tokenizer.json` },
    ],
  },
};

export const OCR_PACK_IDS: ModelPackId[] = [
  "pp-ocrv6-tiny",
  "pp-ocrv5-cyrillic",
  "pp-ocrv5-arabic",
  "pp-ocrv5-korean",
  "pp-ocrv5-devanagari",
];
