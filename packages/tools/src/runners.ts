import type { RunnerLoader } from '@tiffin/core';

/**
 * Lazy loaders for tool implementations. Each becomes its own chunk, so the app shell stays small
 * and a tool's code (and WASM) is only fetched when the tool is used.
 */
export const runners: Record<string, RunnerLoader> = {
	'pdf.merge': () => import('./pdf/merge.run'),
	'pdf.pages': () => import('./pdf/pages.run'),
	'pdf.protect': () => import('./pdf/protect.run'),
	'pdf.unlock': () => import('./pdf/unlock.run'),
	'pdf.stamp': () => import('./pdf/stamp.run'),
	'pdf.from-images': () => import('./pdf/from-images.run'),
	'pdf.compress': () => import('./pdf/compress.run'),
	'pdf.to-images': () => import('./pdf/to-images.run'),
	'pdf.to-text': () => import('./pdf/to-text.run'),
	'pdf.redact': () => import('./pdf/redact.run'),
	'pdf.ocr': () => import('./pdf/ocr.run'),
	'pdf.to-word': () => import('./pdf/to-word.run'),
	'pdf.to-markdown': () => import('./pdf/to-markdown.run'),
	'pdf.crop': () => import('./pdf/crop.run'),
	'pdf.compare': () => import('./pdf/compare.run'),
	'pdf.scan': () => import('./pdf/scan.run'),
	'image.compress': () => import('./image/compress.run'),
	'image.resize': () => import('./image/resize.run'),
	'image.convert': () => import('./image/convert.run'),
	'image.svg-to-png': () => import('./image/svg.run'),
	'image.exif': () => import('./image/exif.run'),
	'image.ocr': () => import('./image/ocr.run'),
	'image.remove-bg': () => import('./image/remove-bg.run'),
	'image.blur-faces': () => import('./image/blur-faces.run'),
	'image.upscale': () => import('./image/upscale.run'),
	'media.transcribe': () => import('./media/transcribe.run'),
	'text.count': () => import('./text/count.run'),
	'text.case': () => import('./text/case.run'),
	'text.clean': () => import('./text/clean.run'),
	'data.convert': () => import('./data/convert.run'),
	'data.csv-clean': () => import('./data/csv-clean.run'),
	'data.json-format': () => import('./data/json-format.run'),
	'data.to-pdf': () => import('./data/to-pdf.run'),
	'security.encrypt': () => import('./security/encrypt.run'),
	'security.decrypt': () => import('./security/decrypt.run'),
	'security.checksum': () => import('./security/checksum.run'),
	'security.scrub': () => import('./security/scrub.run'),
	'archive.zip': () => import('./archive/zip.run'),
	'archive.unzip': () => import('./archive/unzip.run'),
	'utility.barcode': () => import('./utility/barcode.run')
};
