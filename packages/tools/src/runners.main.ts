import type { RunnerLoader, ToolModule } from '@tiffin/core';

/**
 * Lazy loaders for the tools that run on the page (`env: 'main'`), for the executor's main-thread runs. Each
 * becomes its own chunk. Tools that run in a worker are in runners.worker.ts, so neither graph carries the
 * other's code: keep every tool in the table for where it runs (test/tools.test.ts checks), or in both if one
 * of its actions needs the page (`mainWhen`).
 */
const office = (pick: (m: typeof import('./office/convert.run')) => ToolModule['run']): RunnerLoader => () =>
	import('./office/convert.run').then((m) => ({ run: pick(m) }));

export const mainRunners: Record<string, RunnerLoader> = {
	// Actions with blank pages: the rest of these two runs in a worker (`mainWhen`).
	'pdf.pages': async () => ({ run: (await import('./pdf/blank.run')).remove }),
	'pdf.split': async () => ({ run: (await import('./pdf/blank.run')).split }),
	'pdf.to-images': () => import('./pdf/to-images.run'),
	'pdf.to-text': () => import('./pdf/to-text.run'),
	'pdf.redact': () => import('./pdf/redact.run'),
	'pdf.ocr': () => import('./pdf/ocr.run'),
	'pdf.to-word': () => import('./pdf/to-word.run'),
	'pdf.to-powerpoint': () => import('./pdf/to-powerpoint.run'),
	'pdf.to-markdown': () => import('./pdf/to-markdown.run'),
	'pdf.to-excel': () => import('./pdf/to-excel.run'),
	'pdf.crop': () => import('./pdf/crop.run'),
	'pdf.compare': () => import('./pdf/compare.run'),
	'pdf.print-colours': () => import('./pdf/print-colours.run'),
	'image.svg-to-png': () => import('./image/svg.run'),
	'image.ocr': () => import('./image/ocr.run'),
	'media.transcribe': () => import('./media/transcribe.run'),
	'archive.extract': () => import('./archive/extract.run'),
	'image.favicon': () => import('./image/favicon.run'),
	'office.word-to-pdf': office((m) => m.runWordToPdf),
	'office.excel-to-pdf': office((m) => m.runExcelToPdf),
	'office.powerpoint-to-pdf': office((m) => m.runToPdf),
	'office.doc-to-docx': office((m) => m.runToDocx),
	'office.xls-to-xlsx': office((m) => m.runToXlsx),
	'office.ppt-to-pptx': office((m) => m.runToPptx),
	'office.word-to-odt': office((m) => m.runToOdt),
	'office.odt-to-word': office((m) => m.runToDocx),
	'office.excel-to-ods': office((m) => m.runToOds),
	'office.ods-to-excel': office((m) => m.runToXlsx),
	'office.odp-to-powerpoint': office((m) => m.runToPptx),
	'office.csv-to-excel': office((m) => m.runToXlsx)
};
