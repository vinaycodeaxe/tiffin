import { ENGINE } from '@tiffin/tools/lib/engine';

/**
 * What an engine adds to a tool's first download, as tiffin.tools serves it (compressed): ONNX Runtime, Tesseract
 * with its English model, and Harper for the Grammar checker. categories.test.ts checks them against the packages.
 */
export const ENGINE_BYTES = { onnx: ENGINE.transfer, tesseract: 4_400_000, harper: 7_840_000 };
