/**
 * Exact pinned ML model packs matched to ppu-paddle-ocr@6.12.0 model-catalogue.js,
 * pinned to immutable upstream commit b703cc4d45acb2fd6efa0f1de1abc2c6d2938730 with
 * mandatory SHA-256 verification on every asset before committing to browser cache.
 *
 * The files are served by pdfDoco's own host from `<base>/models/<commit>/`, so visitors'
 * browsers never contact a third party. `scripts/fetch-models.mjs` copies them there from
 * the upstream commit (verifying each digest) before every build.
 * VITE_MODEL_MIRROR_URL can point somewhere else, e.g. an R2 bucket; update the CSP
 * `connect-src` in public/_headers and the privacy page if you do.
 */
export const PINNED_MODEL_COMMIT = "b703cc4d45acb2fd6efa0f1de1abc2c6d2938730";
/** Where scripts/fetch-models.mjs downloads the pinned files from at build time. */
export const UPSTREAM_MODEL_BASE_URL = `https://huggingface.co/snowfluke/ppu-paddle-ocr-models/resolve/${PINNED_MODEL_COMMIT}`;
const DEFAULT_BASE_URL = `${import.meta.env.BASE_URL}models/${PINNED_MODEL_COMMIT}`;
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
  /** Required pinned SHA-256 hex digest (verified before writing to browser cache). */
  sha256: string;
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
      {
        key: "det",
        url: `${BASE_URL}/detection/ort/PP-OCRv6_tiny_det.ort`,
        sha256: "2816e82d26a09d6af722492f80f3059d458377c084eca88f34d84ddf9b385580",
      },
      {
        key: "rec",
        url: `${BASE_URL}/recognition/ort/PP-OCRv6_tiny_rec.ort`,
        sha256: "efc46adf1bde1e05b58748268abb0e71791bfa8616c435676bbca13d1ea47767",
      },
      {
        key: "dict",
        url: `${BASE_URL}/recognition/ppocrv6_tiny_dict.txt`,
        sha256: "2f3717bbd530b681b6db3be35cc485e8a41a932b9558b833986bf0894eb21f2d",
      },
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
      {
        key: "det",
        url: `${BASE_URL}/detection/PP-OCRv5_mobile_det_infer.onnx`,
        sha256: "d7fe3ea74652890722c0f4d02458b7261d9f5ae6c92904d05707c9eb155c7924",
      },
      {
        key: "rec",
        url: `${BASE_URL}/recognition/multi/cyrillic/v5/cyrillic_PP-OCRv5_mobile_rec_infer.onnx`,
        sha256: "0d91040605ef7bdca6868fad6cad1664840d031e9f6d40d54607df5b50fa280a",
      },
      {
        key: "dict",
        url: `${BASE_URL}/recognition/multi/cyrillic/v5/ppocrv5_cyrillic_dict.txt`,
        sha256: "90822a96058eb83f8e637ace75f90cbd36c41253f9dbdfb88fcf5a2bdd50d669",
      },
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
      {
        key: "det",
        url: `${BASE_URL}/detection/PP-OCRv5_mobile_det_infer.onnx`,
        sha256: "d7fe3ea74652890722c0f4d02458b7261d9f5ae6c92904d05707c9eb155c7924",
      },
      {
        key: "rec",
        url: `${BASE_URL}/recognition/multi/arabic/v5/arabic_PP-OCRv5_mobile_rec_infer.onnx`,
        sha256: "b58f7d1cc7200566aae1d56ac26c17942881958ed100ac5a07d9a6e67150cbef",
      },
      {
        key: "dict",
        url: `${BASE_URL}/recognition/multi/arabic/v5/ppocrv5_arabic_dict.txt`,
        sha256: "f6b5baf1335408e6e1fb5cc6e8268a26769f549c2bb37268e72a6804fe269b4c",
      },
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
      {
        key: "det",
        url: `${BASE_URL}/detection/PP-OCRv5_mobile_det_infer.onnx`,
        sha256: "d7fe3ea74652890722c0f4d02458b7261d9f5ae6c92904d05707c9eb155c7924",
      },
      {
        key: "rec",
        url: `${BASE_URL}/recognition/multi/korean/v5/korean_PP-OCRv5_mobile_rec_infer.onnx`,
        sha256: "ee0dfde503d787c91fd0455daae2eb85311b4b5bdcddf85a54d8c1e0adc157de",
      },
      {
        key: "dict",
        url: `${BASE_URL}/recognition/multi/korean/v5/ppocrv5_korean_dict.txt`,
        sha256: "a3792cbb41215a43e555e16ff4a7f7b18db5dd80cd058637098f0d872f2dd9d6",
      },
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
      {
        key: "det",
        url: `${BASE_URL}/detection/PP-OCRv5_mobile_det_infer.onnx`,
        sha256: "d7fe3ea74652890722c0f4d02458b7261d9f5ae6c92904d05707c9eb155c7924",
      },
      {
        key: "rec",
        url: `${BASE_URL}/recognition/multi/devanagari/v5/devanagari_PP-OCRv5_mobile_rec_infer.onnx`,
        sha256: "932e2d53fafdfd929131c4e20133f49901288e8ec1ba03b18317a4780b21f3ce",
      },
      {
        key: "dict",
        url: `${BASE_URL}/recognition/multi/devanagari/v5/ppocrv5_devanagari_dict.txt`,
        sha256: "4bfb5fc511c24da3b1f3a582ae4e07ecd16601997b70b864bb34e111fc646cfe",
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
      {
        key: "table",
        url: `${BASE_URL}/table/SLANet_plus_official.onnx`,
        sha256: "7790c0c13ce064782c9d22ebeb16b4da8216f83d3ba576da962c106ef58386da",
      },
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
      {
        key: "encoder",
        url: `${BASE_URL}/formula/pix2text-mfr-int8_encoder.onnx`,
        sha256: "7a1a0b2152f4b2fc0ab86ca1de47224724e4198ba237f3d75650175427184d12",
      },
      {
        key: "decoder",
        url: `${BASE_URL}/formula/pix2text-mfr-int8_decoder.onnx`,
        sha256: "e13b85a47701d8a45754a92109eea0e064d167808f34b64e3ee4a58d672d106d",
      },
      {
        key: "decoderWithPast",
        url: `${BASE_URL}/formula/pix2text-mfr-int8_decoder_with_past.onnx`,
        sha256: "8c872acc11d0d8dbb7a07f1da49942456c5cdd5c2fda90fdea2b56c7a35af8e1",
      },
      {
        key: "tokenizer",
        url: `${BASE_URL}/formula/pix2text-mfr_tokenizer.json`,
        sha256: "3e2ab757277d22639bec28c9d7972e352d3d1dba223051fa674002dc5ab64df3",
      },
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
