import { OFFICE_TYPES, type ParamSpec } from '@tiffin/core';
import { defineTool } from '../lib/util';

const T = OFFICE_TYPES;
const WORD = [T.docx, T.doc, T.docm, T.dotx, T.dotm, T.dot, T.odt, T.ott, T.rtf, 'text/plain'];
const SHEETS = [T.xlsx, T.xls, T.xlsm, T.xlsb, T.xltx, T.xlt, T.ods, T.ots, 'text/csv', 'text/tab-separated-values'];
const SLIDES = [T.pptx, T.ppt, T.pptm, T.ppsx, T.pps, T.potx, T.pot, T.odp, T.otp];
const PDF = ['application/pdf'];

/** Every Office tool downloads the same engine (LibreOffice, ≈48 MB once) and runs it in its own worker. */
const engine = {
	env: 'main' as const,
	heavy: true,
	packs: ['office'],
	memory: 1000,
	memoryFactor: 8,
	batch: 'map' as const,
	kind: 'transform' as const,
	category: 'office' as const
};

const orientation: ParamSpec = {
	id: 'orientation',
	label: 'Orientation',
	type: 'select',
	default: 'auto',
	options: [
		{ value: 'auto', label: 'As in the file' },
		{ value: 'portrait', label: 'Portrait' },
		{ value: 'landscape', label: 'Landscape' }
	]
};
const paper: ParamSpec = {
	id: 'paper',
	label: 'Paper size',
	type: 'select',
	default: 'auto',
	advanced: true,
	help: 'Files without a paper size of their own (like CSV) use your region’s usual paper.',
	options: [
		{ value: 'auto', label: 'As in the file' },
		{ value: 'a4', label: 'A4' },
		{ value: 'letter', label: 'US Letter' },
		{ value: 'legal', label: 'US Legal' }
	]
};
const merge: ParamSpec = { id: 'merge', label: 'Combine into one PDF', type: 'boolean', default: false };
const pdfa: ParamSpec = {
	id: 'pdfa',
	label: 'PDF/A for archiving',
	type: 'boolean',
	default: false,
	advanced: true,
	help: 'The long-term archiving format that courts and government portals often ask for.'
};
/** "Combine into one PDF" runs Merge PDF on the converted files (as part of the same step). */
const combine = { when: 'merge', tool: 'pdf.merge', params: { name: 'combined.pdf' }, minFiles: 2 };

const engineNote = 'The first conversion downloads the Office engine (about 48 MB) once; after that it works offline.';
const engineLimits = [
	engineNote,
	'Needs a computer or tablet with about 2 GB of free memory; phones aren’t big enough for the engine.',
	'Fonts a document uses but Tiffin doesn’t have are replaced by look-alikes (Calibri by Carlito, Arial by Arimo, and so on).'
];

export const wordToPdf = defineTool({
	...engine,
	id: 'office.word-to-pdf',
	version: 1,
	title: 'Word to PDF',
	summary: 'Turn Word, ODT, RTF and text files into PDFs that look like the original — on your device.',
	keywords: ['docx to pdf', 'doc to pdf', 'convert word', 'word document', 'rtf to pdf', 'odt to pdf', 'txt to pdf', 'document to pdf', 'resume to pdf', 'cv to pdf'],
	icon: 'file-text',
	accepts: WORD,
	produces: PDF,
	// The lite engine needs no download, so Word to PDF also works where LibreOffice can't run.
	params: [
		{
			id: 'engine',
			label: 'Engine',
			type: 'select',
			default: 'auto',
			options: [
				{ value: 'auto', label: 'Office engine (exact layout)' },
				{ value: 'lite', label: 'Lite (no download, approximate layout)' }
			],
			help: 'The lite engine lays the document out in your browser: quick, but tables and spacing can differ.'
		},
		orientation,
		merge,
		paper,
		pdfa
	],
	then: combine,
	seo: {
		title: 'Word to PDF — convert DOCX, DOC and ODT files',
		answer: 'Convert Word documents to PDF with LibreOffice running in your browser: fonts, tables, images, headers and page numbers come out as in Word, and the files never leave your device.',
		steps: ['Drop your .docx, .doc, .odt or .rtf files.', 'Choose the orientation, and whether to combine them into one PDF.', 'Press “{tool}” and save the PDFs.'],
		limits: [...engineLimits, 'Where the Office engine can’t run (phones, older browsers), the lite engine converts DOCX files instead.'],
		faq: [
			{ q: 'Is my document uploaded?', a: 'No. LibreOffice runs inside your browser tab, so the document is converted on your device and never sent anywhere.' },
			{ q: 'Will Hindi, Tamil or Bengali text work?', a: 'Yes. Tiffin includes Noto fonts for Devanagari, Bengali, Gurmukhi, Gujarati, Odia, Tamil, Telugu, Kannada and Malayalam.' }
		]
	}
});

export const excelToPdf = defineTool({
	...engine,
	id: 'office.excel-to-pdf',
	version: 1,
	title: 'Excel to PDF',
	summary: 'Print Excel, ODS and CSV sheets to PDF — fit wide sheets to the page, landscape or portrait.',
	keywords: ['xlsx to pdf', 'xls to pdf', 'spreadsheet to pdf', 'ods to pdf', 'csv to pdf', 'sheet to pdf', 'convert excel', 'workbook to pdf', 'fit to page'],
	icon: 'file-spreadsheet',
	accepts: SHEETS,
	produces: PDF,
	params: [
		orientation,
		{
			id: 'fit',
			label: 'Fit',
			type: 'select',
			default: 'auto',
			options: [
				{ value: 'auto', label: 'As in the file' },
				{ value: 'width', label: 'All columns on one page width' },
				{ value: 'page', label: 'Each sheet on one page' }
			]
		},
		merge,
		{ id: 'gridlines', label: 'Print gridlines', type: 'boolean', default: false, advanced: true },
		paper,
		pdfa
	],
	then: combine,
	seo: {
		title: 'Excel to PDF converter — XLSX, XLS and ODS',
		answer: 'Convert Excel workbooks to PDF on your device with LibreOffice: every sheet, with its formatting, charts and print settings — and options to fit wide sheets on the page.',
		steps: ['Drop your .xlsx, .xls, .ods or .csv files.', 'Pick the orientation and how to fit wide sheets.', 'Press “{tool}” and save the PDFs.'],
		limits: [...engineLimits, 'CSV numbers are read the English way (1,234.50); values like 1.234,50 stay as written.'],
		faq: [
			{ q: 'My sheet prints on too many pages — what do I do?', a: 'Choose “All columns on one page width” (and landscape) under Fit; every column then fits across the page.' }
		]
	}
});

export const powerpointToPdf = defineTool({
	...engine,
	id: 'office.powerpoint-to-pdf',
	version: 1,
	title: 'PowerPoint to PDF',
	summary: 'Turn PowerPoint and ODP slides into a PDF, one slide per page — with speaker notes if you like.',
	keywords: ['pptx to pdf', 'ppt to pdf', 'slides to pdf', 'presentation to pdf', 'odp to pdf', 'pps to pdf', 'convert powerpoint', 'deck to pdf'],
	icon: 'presentation',
	accepts: SLIDES,
	produces: PDF,
	params: [
		merge,
		{ id: 'notes', label: 'Add speaker notes pages', type: 'boolean', default: false, advanced: true, guard: 'off' },
		pdfa
	],
	then: combine,
	seo: {
		title: 'PowerPoint to PDF converter — PPTX, PPT and ODP',
		answer: 'Convert PowerPoint presentations to PDF in your browser with LibreOffice: every slide becomes a page, with its pictures, shapes and fonts, and nothing is uploaded.',
		steps: ['Drop your .pptx, .ppt, .pps or .odp files.', 'Choose whether to combine them or add notes pages.', 'Press “{tool}” and save the PDFs.'],
		limits: [...engineLimits, 'Animations, transitions and videos don’t carry over to PDF.']
	}
});

interface Conversion {
	id: string;
	title: string;
	summary: string;
	keywords: string[];
	accepts: string[];
	produces: string;
	icon: string;
	/** The page's title, when people search for other words than the tool's name. */
	pageTitle?: string;
	answer: string;
	from: string;
	to: string;
}

function conversion(c: Conversion) {
	return defineTool({
		...engine,
		id: c.id,
		version: 1,
		title: c.title,
		summary: c.summary,
		keywords: c.keywords,
		icon: c.icon,
		accepts: c.accepts,
		produces: [c.produces],
		params: [],
		seo: {
			...(c.pageTitle ? { title: c.pageTitle } : {}),
			answer: c.answer,
			steps: [`Drop your ${c.from} files.`, 'Press “{tool}”.', `Save the ${c.to} files.`],
			limits: engineLimits
		}
	});
}

export const docToDocx = conversion({
	id: 'office.doc-to-docx',
	title: 'DOC to DOCX',
	pageTitle: 'DOC to DOCX converter — opens RTF files too',
	summary: 'Update old Word .doc files to the modern .docx format.',
	keywords: ['doc to docx', 'convert doc', 'word 97', 'old word file', 'upgrade word', 'rtf to docx'],
	accepts: [T.doc, T.dot, T.rtf, T.docm, T.dotx, T.dotm],
	produces: T.docx,
	icon: 'file-clock',
	answer: 'Convert old Word 97–2003 .doc (and RTF) files to .docx on your device, keeping their text, tables, pictures and formatting.',
	from: '.doc or .rtf',
	to: '.docx'
});

export const xlsToXlsx = conversion({
	id: 'office.xls-to-xlsx',
	title: 'XLS to XLSX',
	pageTitle: 'XLS to XLSX converter — update old Excel files',
	summary: 'Update old Excel .xls workbooks to the modern .xlsx format.',
	keywords: ['xls to xlsx', 'convert xls', 'excel 97', 'old excel file', 'upgrade excel', 'xlsb to xlsx'],
	accepts: [T.xls, T.xlt, T.xlsb, T.xlsm, T.xltx],
	produces: T.xlsx,
	icon: 'table-2',
	answer: 'Convert old Excel 97–2003 .xls workbooks to .xlsx on your device, with every sheet, formula and format.',
	from: '.xls',
	to: '.xlsx'
});

export const pptToPptx = conversion({
	id: 'office.ppt-to-pptx',
	title: 'PPT to PPTX',
	pageTitle: 'PPT to PPTX converter — PPS slide shows too',
	summary: 'Update old PowerPoint .ppt and .pps files to the modern .pptx format.',
	keywords: ['ppt to pptx', 'convert ppt', 'pps to pptx', 'powerpoint 97', 'old powerpoint file', 'upgrade powerpoint'],
	accepts: [T.ppt, T.pps, T.pot, T.pptm, T.ppsx, T.potx],
	produces: T.pptx,
	icon: 'projector',
	answer: 'Convert old PowerPoint 97–2003 .ppt and .pps files to .pptx on your device, with their slides, pictures and notes.',
	from: '.ppt or .pps',
	to: '.pptx'
});

export const wordToOdt = conversion({
	id: 'office.word-to-odt',
	title: 'Word to ODT',
	pageTitle: 'DOCX to ODT converter — Word to OpenDocument',
	summary: 'Convert Word .docx and .doc files to OpenDocument (.odt) for LibreOffice.',
	keywords: ['docx to odt', 'doc to odt', 'opendocument text', 'libreoffice writer', 'convert word'],
	accepts: [T.docx, T.doc, T.docm, T.dotx, T.rtf],
	produces: T.odt,
	icon: 'file-output',
	answer: 'Convert Word documents to OpenDocument Text (.odt) on your device — the open format LibreOffice and many governments use.',
	from: '.docx or .doc',
	to: '.odt'
});

export const odtToWord = conversion({
	id: 'office.odt-to-word',
	title: 'ODT to Word',
	pageTitle: 'ODT to DOCX converter — OpenDocument to Word',
	summary: 'Convert OpenDocument (.odt) text files to Word .docx.',
	keywords: ['odt to docx', 'odt to word', 'opendocument to word', 'libreoffice to word', 'ott to docx'],
	accepts: [T.odt, T.ott],
	produces: T.docx,
	icon: 'file-pen',
	answer: 'Convert OpenDocument Text (.odt) files to Word .docx on your device, ready to open in Microsoft Word.',
	from: '.odt',
	to: '.docx'
});

export const excelToOds = conversion({
	id: 'office.excel-to-ods',
	title: 'Excel to ODS',
	pageTitle: 'Excel to ODS converter — XLSX and XLS files',
	summary: 'Convert Excel .xlsx and .xls workbooks to OpenDocument (.ods).',
	keywords: ['xlsx to ods', 'xls to ods', 'opendocument spreadsheet', 'libreoffice calc', 'convert excel'],
	accepts: [T.xlsx, T.xls, T.xlsm, T.xltx],
	produces: T.ods,
	icon: 'grid-3x3',
	answer: 'Convert Excel workbooks to OpenDocument Spreadsheet (.ods) on your device, with every sheet and formula.',
	from: '.xlsx or .xls',
	to: '.ods'
});

export const odsToExcel = conversion({
	id: 'office.ods-to-excel',
	title: 'ODS to Excel',
	pageTitle: 'ODS to XLSX converter — OpenDocument to Excel',
	summary: 'Convert OpenDocument (.ods) spreadsheets to Excel .xlsx.',
	keywords: ['ods to xlsx', 'ods to excel', 'opendocument to excel', 'libreoffice to excel', 'calc to excel'],
	accepts: [T.ods, T.ots],
	produces: T.xlsx,
	icon: 'sheet',
	answer: 'Convert OpenDocument Spreadsheets (.ods) to Excel .xlsx on your device, ready for Microsoft Excel.',
	from: '.ods',
	to: '.xlsx'
});

export const odpToPowerpoint = conversion({
	id: 'office.odp-to-powerpoint',
	title: 'ODP to PowerPoint',
	pageTitle: 'ODP to PPTX converter — OpenDocument to PowerPoint',
	summary: 'Convert OpenDocument (.odp) presentations to PowerPoint .pptx.',
	keywords: ['odp to pptx', 'odp to powerpoint', 'impress to powerpoint', 'opendocument presentation'],
	accepts: [T.odp, T.otp],
	produces: T.pptx,
	icon: 'monitor-play',
	answer: 'Convert OpenDocument presentations (.odp) to PowerPoint .pptx on your device, slide for slide.',
	from: '.odp',
	to: '.pptx'
});

export const csvToExcel = conversion({
	id: 'office.csv-to-excel',
	title: 'CSV to Excel',
	summary: 'Turn CSV and TSV files into Excel .xlsx workbooks — separator and encoding detected.',
	keywords: ['csv to xlsx', 'csv to excel', 'tsv to xlsx', 'convert csv', 'semicolon csv', 'open csv in excel'],
	accepts: ['text/csv', 'text/tab-separated-values'],
	produces: T.xlsx,
	icon: 'table-properties',
	pageTitle: 'CSV to Excel converter — CSV or TSV to XLSX',
	answer: 'Convert CSV and TSV files to Excel .xlsx on your device; the separator (comma, semicolon, tab or pipe) and the encoding are detected for you.',
	from: '.csv or .tsv',
	to: '.xlsx'
});

const PACKAGES = [T.docx, T.docm, T.dotx, T.dotm, T.pptx, T.pptm, T.ppsx, T.potx, T.xlsx, T.xlsm, T.xltx, T.xlsb];

export const compress = defineTool({
	id: 'office.compress',
	version: 1,
	title: 'Compress Office files',
	summary: 'Make Word, PowerPoint and Excel files smaller to email or upload, without changing their text.',
	category: 'office',
	keywords: ['compress word', 'compress docx', 'compress powerpoint', 'compress pptx', 'compress ppt', 'reduce ppt size', 'compress excel', 'compress xlsx', 'reduce file size', 'shrink presentation', 'compress pictures', 'email attachment too large'],
	icon: 'minimize-2',
	kind: 'transform',
	accepts: PACKAGES,
	produces: PACKAGES,
	batch: 'map',
	env: 'worker',
	heavy: true,
	heavyFrom: 50,
	memory: 200,
	memoryFactor: 6,
	ui: 'office-size',
	sample: true,
	privateWorkspace: true,
	next: ['security.scrub'],
	offlineReady: true,
	params: [
		{
			id: 'level',
			label: 'Compression',
			type: 'select',
			default: 'balanced',
			options: [
				{ value: 'high', label: 'High picture quality' },
				{ value: 'balanced', label: 'Balanced (recommended)' },
				{ value: 'strong', label: 'Strong — smallest' },
				{ value: 'lossless', label: 'Lossless — tidy only' }
			],
			help: 'Longest side of a picture: 2,560 pixels for high quality, 1,920 for balanced and 1,280 for strong.'
		},
		{
			id: 'photos',
			label: 'Save PNG photos as JPG',
			type: 'boolean',
			default: true,
			advanced: true,
			help: 'Often the biggest saving. Drawings, screenshots and pictures with transparency stay PNG.',
			showIf: { param: 'level', equals: ['high', 'balanced', 'strong'] }
		}
	],
	seo: {
		title: 'Compress PPT, Word and Excel files',
		answer: 'Shrink DOCX, PPTX and XLSX files on your device by making oversized pictures smaller and packing the file tighter. Text, formulas, macros and layout stay exactly as they are.',
		steps: ['Drop Word, PowerPoint or Excel files.', 'Choose how much to compress the pictures, or leave them alone with “Lossless”.', 'Press “{tool}”, open the copy to check it, then send it.'],
		limits: [
			'Only pictures lose detail. Video, audio, embedded files, fonts and drawings (EMF, WMF, SVG) stay as they are, so a file made of those hardly shrinks.',
			'Password-protected and digitally signed files are left alone. Convert older .doc, .ppt and .xls files first.',
			'Up to 1 GB once unpacked.'
		],
		faq: [
			{ q: 'How can I make a PowerPoint small enough to email?', a: 'Most of a large presentation is photos at camera size. “Balanced” reduces them to 1,920 pixels, enough for a full-screen slide. Choose “Strong” if it’s still too large.' },
			{ q: 'Will my document look different?', a: 'Pictures keep their place, size and crop, and may look slightly softer when you zoom in. Everything else in the file is copied unchanged.' }
		]
	}
});

const WORD_XML = [T.docx, T.docm, T.dotx, T.dotm];

export const compareWord = defineTool({
	id: 'office.compare-word',
	version: 1,
	title: 'Compare Word documents',
	summary: 'See what changed between two DOCX files, word by word, and save a report.',
	category: 'office',
	keywords: ['compare docx', 'word compare', 'document comparison', 'docx diff', 'redline', 'blackline', 'contract comparison', 'track changes', 'find differences', 'two versions'],
	icon: 'file-diff',
	kind: 'studio',
	accepts: WORD_XML,
	produces: ['text/html'],
	batch: 'none',
	maxFiles: 2,
	env: 'main',
	temporary: true,
	offlineReady: true,
	ui: 'compare-word',
	params: [],
	seo: {
		title: 'Compare two Word documents for differences',
		answer: 'Find every added, removed, changed and moved paragraph between two versions of a Word document, with the exact words marked. Tables, footnotes, headers and footers are compared too, all on your device.',
		steps: ['Choose the first and the second version.', 'Go through the changes. Pick whether tracked changes count as accepted or rejected.', 'Save the report as a web page you can open, share or print.'],
		limits: [
			'DOCX files up to 50 MB each. Save older DOC files as DOCX first.',
			'Comments are counted, not compared. Changes to fonts, styles and spacing are listed separately from changes to the words.',
			'Page layout, borders, drawn lines and shapes without text, and the insides of pictures aren’t compared. A picture or an embedded file that was replaced is marked.'
		],
		faq: [
			{ q: 'Does it work without Word?', a: 'Yes. Tiffin reads the DOCX files itself, so you don’t need Word, an account or a large download.' },
			{ q: 'What happens with tracked changes?', a: 'By default the documents are compared as if all tracked changes had been accepted. You can switch to rejected, and the report says which you used.' }
		]
	}
});

export const toMarkdown = defineTool({
	id: 'office.to-markdown',
	version: 1,
	title: 'Office to Markdown',
	summary: 'Turn Word, PowerPoint and Excel files into clean Markdown, with pictures in a ZIP.',
	category: 'office',
	keywords: ['word to markdown', 'docx to markdown', 'docx to md', 'powerpoint to markdown', 'pptx to md', 'excel to markdown', 'xlsx to markdown', 'markdown table', 'speaker notes', 'chatgpt', 'llm', 'obsidian', 'notion', 'readme'],
	icon: 'hash',
	kind: 'transform',
	accepts: [...WORD_XML, T.pptx, T.pptm, T.ppsx, T.potx, T.xlsx, T.xlsm, T.xltx],
	produces: ['text/markdown', 'application/zip'],
	batch: 'map',
	env: 'worker',
	offlineReady: true,
	memoryFactor: 8,
	sample: true,
	params: [
		{ id: 'pictures', label: 'Save pictures', type: 'boolean', default: true, help: 'A file with pictures becomes a ZIP with the Markdown and an images folder.' },
		{ id: 'notes', label: 'Speaker notes', type: 'boolean', default: true, guard: 'off', help: 'Adds the notes under each PowerPoint slide.' },
		{ id: 'hidden', label: 'Include hidden content', type: 'boolean', default: false, guard: 'off', help: 'Hidden slides, sheets, rows, columns and text.' }
	],
	seo: {
		title: 'Convert Word, PowerPoint and Excel to Markdown',
		answer: 'Turn DOCX, PPTX and XLSX files into Markdown with real headings, lists, links, tables, footnotes and speaker notes, ready for a README, Obsidian, Notion or an AI chat. No Office download and no upload.',
		steps: ['Drop your Word, PowerPoint or Excel files.', 'Choose whether to keep pictures, speaker notes and hidden content.', 'Press “{tool}” and save the .md file, or the ZIP when there are pictures.'],
		limits: [
			'DOCX, PPTX and XLSX only. Save older DOC, PPT and XLS files in the newer format first.',
			'Headings come from Word’s heading styles; text that is only large and bold stays bold text.',
			'Page layout, colours, headers, footers and comments are left out. Tracked changes count as accepted, and formulas become their last result.',
			'Markdown tables have no merged cells, so their text is in the first cell.'
		],
		faq: [{ q: 'Which Markdown does it write?', a: 'GitHub’s, with tables, strikethrough and footnotes. Equations are written as LaTeX between dollar signs.' }]
	}
});
