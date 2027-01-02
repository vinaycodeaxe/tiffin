import type { ParamSpec } from '@tiffin/core';
import { pictureTypes } from '../lib/print-limits';
import { defineTool } from '../lib/util';

const pdf = ['application/pdf'];

const review = {
	version: 1,
	category: 'pdf',
	kind: 'studio',
	accepts: pdf,
	batch: 'none',
	maxFiles: 1,
	env: 'main',
	temporary: true,
	offlineReady: true,
	params: [] as ParamSpec[]
} as const;
const reviewLimit = 'Unlocked PDFs only, up to 25 MB and 100 pages each.';

/** What Split PDF and Organize pages take for a blank page (lib/pdf-blank.ts). */
const blankCheck = (showIf: ParamSpec['showIf']): ParamSpec => ({
	id: 'blankCheck',
	label: 'Count as blank',
	type: 'select',
	default: 'scans',
	advanced: true,
	options: [
		{ value: 'scans', label: 'Empty pages and scans of empty sheets' },
		{ value: 'strict', label: 'Completely empty pages' }
	],
	help: 'Dust, shadows and punch holes on scans are ignored. Page numbers and notes are not.',
	showIf
});

export const layout = defineTool({
	...review,
	id: 'pdf.layout',
	title: 'PDF page layout',
	summary: 'Fit each page on new paper or add a binding margin without cropping.',
	keywords: ['resize pdf', 'paper size', 'change page size', 'pdf margins', 'gutter', 'binding margins', 'fit to page', 'A4', 'letter', 'legal'],
	icon: 'proportions',
	produces: pdf,
	ui: 'pdf-layout',
	seo: {
		title: 'Change PDF page size to A4, A3 or Letter, or add margins',
		answer: 'Fit each page proportionally to A3, A4, A5, US Letter or US Legal, or keep its paper size and make space for binding.',
		steps: ['Choose a PDF.', 'Set the margins and binding edge. Portrait and landscape pages keep their orientation.', 'Preview all pages from the reopened print copy, then download.'],
		limits: [reviewLimit, 'Print copy only. Comments and interactive features are not included. This is not redaction.']
	}
});

export const embeddedImages = defineTool({
	...review,
	id: 'pdf.embedded-images',
	title: 'Embedded PDF image export',
	summary: 'Extract original-size pictures from inside a PDF, not screenshots of pages.',
	keywords: ['extract images from pdf', 'extract pdf images', 'save embedded pictures', 'image objects', 'xobject', 'original resolution'],
	icon: 'image-down',
	produces: ['image/png', 'image/jpeg'],
	ui: 'pdf-images',
	seo: {
		title: 'Extract images from a PDF at their original size',
		answer: 'Save supported image objects from a PDF at their embedded pixel dimensions. JPEG streams stay intact; raw or Flate samples become PNGs.',
		steps: ['Open a PDF and choose a total size limit.', 'Extract images, then review dimensions, referenced pages and any skipped objects.', 'Download the pictures you want.'],
		limits: [reviewLimit, '8-bit DeviceRGB or DeviceGray image objects only. Inline images and masks are not extracted. Images may contain hidden areas or original metadata.']
	}
});

export const poster = defineTool({
	...review,
	id: 'pdf.poster',
	title: 'Poster print splitter',
	summary: 'Spread a picture or PDF page over several sheets, with overlap and cut marks, to join into a poster.',
	keywords: ['poster printer', 'print poster', 'large print', 'tiled printing', 'tile print', 'print on multiple pages', 'split picture for printing', 'enlarge picture', 'banner', 'wall poster', 'A4 to A1', 'block poster'],
	icon: 'expand',
	accepts: [...pdf, ...pictureTypes],
	produces: pdf,
	ui: 'poster',
	seo: {
		title: 'Poster printer: split a picture over A4 or Letter sheets',
		answer: 'Print a big poster on an ordinary printer. Choose the finished size or the number of sheets, and get a PDF with overlaps to glue, marks to cut along and a name on every sheet.',
		steps: [
			'Open a picture or PDF and choose the page to enlarge.',
			'Set the finished width and height, or how many sheets across and down.',
			'Check the sheets and how sharp the picture will look, then download the PDF.',
			'Print at actual size, trim along the solid marks and glue each sheet over the dashed marks of the one before.'
		],
		limits: [
			'Pictures up to 60 MB. Unlocked PDFs up to 25 MB and 100 pages. Posters up to 10 m a side and 200 sheets.',
			'Enlarging can’t add detail. Text and drawings in a PDF stay sharp at any size, but pictures inside it may not.',
			'Transparent parts of a picture print white. The PDF holds the picture without its location or camera details.'
		],
		faq: [{ q: 'How big can I print my photo?', a: 'Divide its pixels by 150 for inches that look sharp up close. A 6000 × 4000 pixel photo covers 40 × 27 inches. Larger posters still look sharp from further away, and the tool shows how far.' }]
	}
});

export const reader = defineTool({
	...review,
	id: 'pdf.reader',
	title: 'PDF reader and presenter',
	summary: 'Read, search and present local PDF pages with keyboard controls.',
	keywords: ['pdf viewer', 'open pdf', 'read pdf', 'pdf search', 'search pdf text', 'slides', 'presentation', 'full screen', 'slideshow'],
	icon: 'book-open',
	produces: [],
	ui: 'pdf-reader',
	seo: {
		title: 'PDF reader online — open, search and present a PDF',
		answer: 'Read a PDF locally, find text across pages and present it as slides, even when full screen is unavailable.',
		steps: ['Choose a PDF.', 'Search its text or navigate with arrow keys, Page Up, Page Down, Home and End.', 'Select Present. Choose Exit presentation or press Escape to return.'],
		limits: [reviewLimit, 'Read-only, without interactive forms, annotations or links. Search uses the text layer, not OCR, up to one million characters and 1,000 matches.']
	}
});

export const merge = defineTool({
	id: 'pdf.merge',
	version: 1,
	title: 'Merge PDF',
	summary: 'Combine PDFs into one file, in the order you choose.',
	category: 'pdf',
	keywords: ['combine', 'join', 'append', 'bind', 'concatenate'],
	icon: 'files',
	kind: 'transform',
	accepts: pdf,
	produces: pdf,
	batch: 'reduce',
	minFiles: 1,
	env: 'worker',
	offlineReady: true,
	memoryFactor: 4,
	params: [
		{ id: 'name', label: 'Output name', type: 'text', default: 'merged.pdf' },
		{
			id: 'password',
			label: 'Password for protected PDFs',
			type: 'password',
			default: '',
			secret: true,
			advanced: true,
			help: 'Used to open any password-protected input. The password never leaves this device.'
		}
	],
	seo: {
		title: 'Merge PDF files into one, in the order you choose',
		answer: 'Drop your PDFs, drag them into order, and press Merge — pages are copied losslessly on your device, even from password-protected PDFs.',
		steps: ['Drop two or more PDFs.', 'Drag the files into the order you want.', 'Press “{tool}” and save the result.'],
		limits: ['Very large merges (hundreds of MB) work best on a computer.'],
		faq: [
			{ q: 'Does merging reduce quality?', a: 'No. Pages are copied as-is, so text stays selectable and sharp.' },
			{ q: 'Can I merge password-protected PDFs?', a: 'Yes — enter the password in Options. It is only used on your device.' }
		]
	}
});

export const pages = defineTool({
	id: 'pdf.pages',
	version: 3,
	title: 'Organize pages',
	summary: 'Reorder, duplicate, rotate, delete, extract or split PDF pages.',
	category: 'pdf',
	keywords: ['page organizer', 'rotate', 'delete pages', 'remove pages', 'duplicate PDF pages', 'copy page', 'extract', 'odd/even pages', 'odd and even pages', 'page-range extraction', 'reorder', 'split', 'reverse', 'sort', 'remove blank pages', 'delete blank pages', 'blank page remover', 'empty pages'],
	icon: 'layout-grid',
	kind: 'transform',
	accepts: pdf,
	produces: pdf,
	batch: 'map',
	env: 'worker',
	mainWhen: { param: 'operation', equals: 'blank' },
	ui: 'pdf-pages',
	privateWorkspace: true,
	next: ['pdf.layout', 'pdf.reader'],
	offlineReady: true,
	params: [
		{
			id: 'operation',
			label: 'Action',
			type: 'select',
			default: 'rotate',
			options: [
				{ value: 'rotate', label: 'Rotate pages' },
				{ value: 'delete', label: 'Delete pages' },
				{ value: 'blank', label: 'Remove blank pages' },
				{ value: 'extract', label: 'Extract pages' },
				{ value: 'reorder', label: 'Reorder pages' },
				{ value: 'duplicate', label: 'Duplicate pages' },
				{ value: 'reverse', label: 'Reverse order' },
				{ value: 'split', label: 'Split into files' }
			]
		},
		{
			id: 'pages',
			label: 'Pages',
			type: 'text',
			default: 'all',
			placeholder: 'e.g. 1-3, 5, 8-',
			help: 'Enter page numbers, ranges, “odd” or “even”. For reorder, list the new order, e.g. 3,1,2. Repeated numbers count once.',
			showIf: { param: 'operation', equals: ['rotate', 'delete', 'extract', 'reorder', 'duplicate'] }
		},
		{ id: 'copies', label: 'Extra copies per selected page', type: 'number', default: 1, min: 1, max: 10, showIf: { param: 'operation', equals: 'duplicate' }, help: 'Copies follow each selected page. Use an unlocked PDF up to 25 MB and 100 pages.' },
		{
			id: 'angle',
			label: 'Rotate by',
			type: 'select',
			default: '90',
			options: [
				{ value: '90', label: '90° clockwise' },
				{ value: '180', label: '180°' },
				{ value: '270', label: '90° counter-clockwise' }
			],
			showIf: { param: 'operation', equals: 'rotate' }
		},
		{
			id: 'splitMode',
			label: 'Split',
			type: 'select',
			default: 'each',
			options: [
				{ value: 'each', label: 'Every page' },
				{ value: 'every', label: 'Every N pages' },
				{ value: 'ranges', label: 'By ranges' }
			],
			showIf: { param: 'operation', equals: 'split' }
		},
		{
			id: 'every',
			label: 'Pages per file',
			type: 'number',
			default: 2,
			min: 1,
			max: 500,
			showIf: { param: 'splitMode', equals: 'every' }
		},
		{
			id: 'ranges',
			label: 'Ranges',
			type: 'text',
			default: '1-2, 3-',
			placeholder: '1-3, 4-6, 7-',
			help: 'Each comma-separated range becomes its own file.',
			showIf: { param: 'splitMode', equals: 'ranges' }
		},
		blankCheck({ param: 'operation', equals: 'blank' }),
		{ id: 'password', label: 'PDF password', type: 'password', default: '', secret: true, advanced: true, showIf: { param: 'operation', equals: ['rotate', 'delete', 'blank', 'extract', 'reorder', 'reverse', 'split'] } }
	],
	seo: {
		title: 'Organize PDF pages — reorder, rotate, delete or split',
		answer: 'Select PDF pages by thumbnail or range. Reorder, rotate, duplicate, delete or extract pages, or split the PDF into separate files without uploading it.',
		steps: ['Drop a PDF.', 'Pick an action and select pages (or type ranges like 1-3, 5).', 'Press “{tool}” and save the result.'],
		faq: [
			{ q: 'Will rotating reduce quality?', a: 'No. Rotation only changes how the page is displayed; content is untouched.' },
			{ q: 'Can it find blank pages for me?', a: 'Yes. Choose “Remove blank pages”: the pages it would remove are marked before you run it and listed afterwards. A page with only a page number is kept, and a PDF is never emptied.' }
		]
	}
});

export const split = defineTool({
	id: 'pdf.split',
	version: 1,
	title: 'Split PDF',
	summary: 'Cut a PDF into files by page range, file size, bookmarks or blank separator pages.',
	category: 'pdf',
	keywords: ['PDF splitter', 'split pdf by size', 'split pdf by bookmarks', 'split by chapter', 'separate pdf pages', 'divide pdf', 'cut pdf', 'break up pdf', 'pdf into parts', 'separator sheets', 'split scans', 'email limit', 'single pages'],
	icon: 'scissors',
	kind: 'transform',
	accepts: pdf,
	produces: pdf,
	batch: 'map',
	env: 'worker',
	mainWhen: { param: 'mode', equals: 'blank' },
	ui: 'pdf-split',
	privateWorkspace: true,
	sample: true,
	offlineReady: true,
	memoryFactor: 5,
	params: [
		{
			id: 'mode',
			label: 'Split by',
			type: 'select',
			default: 'ranges',
			options: [
				{ value: 'ranges', label: 'Page ranges' },
				{ value: 'every', label: 'Every N pages' },
				{ value: 'size', label: 'File size' },
				{ value: 'bookmarks', label: 'Bookmarks' },
				{ value: 'blank', label: 'Blank pages' }
			]
		},
		{
			id: 'ranges',
			label: 'Ranges',
			type: 'text',
			default: '1-2, 3-',
			placeholder: '1-3, 4-6, 7-',
			help: 'Each comma-separated range becomes its own file.',
			showIf: { param: 'mode', equals: 'ranges' }
		},
		{ id: 'every', label: 'Pages per file', type: 'number', default: 1, min: 1, max: 5000, showIf: { param: 'mode', equals: 'every' } },
		{
			id: 'maxMB',
			label: 'Maximum size per file',
			type: 'number',
			default: 5,
			min: 0.01,
			max: 2000,
			step: 0.01,
			unit: 'MB',
			help: 'Each file gets as many pages as fit. 5 MB is at most 5,000,000 bytes; for a limit of 500 KB enter 0.5.',
			showIf: { param: 'mode', equals: 'size' }
		},
		{
			id: 'blankRun',
			label: 'Blank pages in a row',
			type: 'number',
			default: 1,
			min: 1,
			max: 10,
			help: 'A new file starts after them, and they’re left out. If sheets were scanned on both sides, use 2 so the empty back of a page doesn’t split a document.',
			showIf: { param: 'mode', equals: 'blank' }
		},
		blankCheck({ param: 'mode', equals: 'blank' }),
		{ id: 'password', label: 'PDF password', type: 'password', default: '', secret: true, advanced: true }
	],
	seo: {
		title: 'Split PDF by pages, size or bookmarks',
		answer: 'Split a PDF into smaller files by page ranges, a size limit such as 5 MB, its top-level bookmarks, or the blank sheets between scanned documents. The PDF stays on your device.',
		steps: [
			'Drop a PDF and choose how to split it.',
			'For page ranges, select the pages where a new file should start, or type ranges like 1-3, 4-6.',
			'Press “{tool}”, then save the files one by one or together as a ZIP.'
		],
		limits: [
			'Pages stay whole. If one page alone is over the size limit, it becomes a file of its own and the results say so.',
			'Links within a file keep working. Bookmarks, fillable form fields and attachments aren’t carried over.',
			'Files split from a password-protected PDF are saved without its password.',
			'Up to 1,000 files at a time.'
		],
		faq: [
			{ q: 'How do I split a PDF to fit an email or upload limit?', a: 'Choose “File size” and enter the limit. Each file gets as many pages as fit under it.' },
			{ q: 'What if the PDF has a single bookmark with chapters inside it?', a: 'It’s split at the chapters. Otherwise only top-level bookmarks start a new file, and pages before the first one get a file of their own.' }
		]
	}
});

const printOptions: ParamSpec[] = [
	{
		id: 'paper',
		label: 'Paper size',
		type: 'select',
		default: 'a4',
		options: [
			{ value: 'a4', label: 'A4' },
			{ value: 'letter', label: 'US Letter' }
		]
	},
	{ id: 'margin', label: 'Margin around each page', type: 'range', default: 5, min: 0, max: 25, unit: 'mm' },
	{ id: 'password', label: 'PDF password', type: 'password', default: '', secret: true, advanced: true }
];
const printLimits = [
	'Print copy only: comments and interactive features are not included. Cropped content is hidden, not redacted.',
	'For more than 5,000 pages, split the PDF with Organize pages first.'
];

export const pagesPerSheet = defineTool({
	id: 'pdf.nup',
	version: 1,
	title: 'PDF pages per sheet',
	summary: 'Fit 2, 4, 6 or 9 pages on each sheet for handouts and notes.',
	category: 'pdf',
	keywords: ['print', 'n-up', 'nup', 'multiple pages', '2 up', '4 up', 'slides', 'handout', 'save paper'],
	icon: 'grid-2x2',
	kind: 'transform',
	accepts: pdf,
	produces: pdf,
	batch: 'map',
	env: 'worker',
	offlineReady: true,
	memoryFactor: 6,
	params: [
		{
			id: 'perSheet',
			label: 'Pages per sheet',
			type: 'select',
			default: '2',
			options: ['2', '4', '6', '9'].map((value) => ({ value, label: value })),
			help: 'Left to right, then top to bottom. Print the result at one page per sheet.'
		},
		{
			id: 'orientation',
			label: 'Sheet orientation',
			type: 'select',
			default: 'auto',
			options: [
				{ value: 'auto', label: 'Auto' },
				{ value: 'portrait', label: 'Portrait' },
				{ value: 'landscape', label: 'Landscape' }
			]
		},
		...printOptions
	],
	seo: {
		title: 'PDF pages per sheet — print 2, 4, 6 or 9 on one page',
		answer: 'Make a handout PDF with 2, 4, 6 or 9 pages per A4 or Letter sheet. Pages fit without stretching and text stays sharp, all in your browser.',
		steps: ['Choose a PDF and the number of pages per sheet.', 'Set the paper and margins. Auto chooses the sheet orientation from the first page.', 'Save the new PDF and print at actual size, one PDF page per side.'],
		limits: printLimits
	}
});

export const booklet = defineTool({
	id: 'pdf.booklet',
	version: 1,
	title: 'PDF booklet maker',
	summary: 'Arrange pages for a folded booklet. Print double-sided, flipping on the short edge.',
	category: 'pdf',
	keywords: ['print', 'duplex', 'fold', 'book', 'zine', 'imposition', 'pamphlet', 'saddle stitch'],
	icon: 'book-copy',
	kind: 'transform',
	accepts: pdf,
	produces: pdf,
	batch: 'map',
	env: 'worker',
	offlineReady: true,
	memoryFactor: 6,
	params: printOptions,
	seo: {
		title: 'PDF booklet maker — print a PDF as a folded booklet',
		answer: 'Turn a PDF in reading order into a left-bound booklet for double-sided printing. Tiffin pairs fronts and backs and adds blank end pages to make a multiple of four.',
		steps: [
			'Choose a PDF, A4 or US Letter paper, and a margin for each half.',
			'Save the PDF. Print all sides in order, landscape, actual size, one PDF page per side. Turn off the printer’s booklet mode.',
			'Use two-sided printing with flip on the short edge. Keep blank sides, nest the sheets with the cover outside, then fold in half.'
		],
		limits: printLimits,
		faq: [{ q: 'Why is the last page next to the first?', a: 'They make the outside cover. For eight pages, the pairs are 8 and 1, 2 and 7, 6 and 3, then 4 and 5.' }]
	}
});

export const protect = defineTool({
	id: 'pdf.protect',
	version: 1,
	title: 'Protect PDF',
	summary: 'Set an open password and reader permissions on a PDF you own.',
	category: 'pdf',
	keywords: ['password', 'encrypt', 'lock', 'secure', 'aes'],
	icon: 'lock',
	kind: 'transform',
	accepts: pdf,
	produces: pdf,
	batch: 'map',
	env: 'worker',
	offlineReady: true,
	params: [
		{ id: 'password', label: 'Password to open', type: 'password', default: '', secret: true, required: true },
		{
			id: 'owner',
			label: 'Owner password (optional)',
			type: 'password',
			default: '',
			secret: true,
			advanced: true,
			help: 'Choose a separate owner password to manage permissions. Blank reuses the open password. Tiffin cannot recover either password.'
		},
		{ id: 'printing', label: 'Allow printing', type: 'boolean', default: true, advanced: true, guard: 'off' },
		{ id: 'copying', label: 'Allow copying text', type: 'boolean', default: true, advanced: true, guard: 'off' },
		{ id: 'modifying', label: 'Allow editing', type: 'boolean', default: false, advanced: true, guard: 'off', help: 'Includes comments and page assembly. Filling forms and accessibility remain allowed. Permission flags depend on the PDF reader; they are not redaction.' },
		{ id: 'strip', label: 'Remove metadata', type: 'boolean', default: true, guard: 'on' }
	],
	seo: {
		title: 'Password-protect a PDF — AES-256, no upload',
		answer: 'Protect a PDF you own or are authorised to manage with AES-256. Set a separate owner password and choose printing, copying and editing permissions in More options.',
		steps: ['Drop a PDF.', 'Type a strong password.', 'Press “{tool}” and save the locked copy.'],
		limits: ['Use an unlocked original. Permissions are requests to compatible readers, not a guarantee against copying. In the protected copy, a digital signature can’t be verified any more. There is no password recovery.'],
		faq: [{ q: 'Which encryption is used?', a: 'AES-256 (PDF 2.0, revision 6), supported by all modern PDF readers.' }]
	}
});

export const unlock = defineTool({
	id: 'pdf.unlock',
	version: 1,
	title: 'Unlock PDF',
	summary: 'Remove a PDF password you know.',
	category: 'pdf',
	keywords: ['remove password', 'decrypt', 'unprotect', 'open'],
	icon: 'lock-open',
	kind: 'transform',
	accepts: pdf,
	produces: pdf,
	batch: 'map',
	env: 'worker',
	offlineReady: true,
	params: [{ id: 'password', label: 'Current password', type: 'password', default: '', secret: true, help: 'Only make an unlocked copy if you own the PDF or have the owner’s permission. There is no password recovery.' }],
	seo: {
		title: 'Unlock PDF — remove a password you know',
		answer: 'Make an unlocked page copy of a PDF you are authorised to manage, using its known password.',
		steps: ['Drop the protected PDF.', 'Enter its password.', 'Press “{tool}” and save the result.'],
		limits: ['Opening a PDF is not proof of permission to change it. This is not a permission editor or a recovery service. Keep signed originals; signatures and interactive features may not carry over.']
	}
});

export const stamp = defineTool({
	id: 'pdf.stamp',
	version: 2,
	title: 'Watermark & page numbers',
	summary: 'Add a text watermark, page numbers, headers or footers to a PDF.',
	category: 'pdf',
	keywords: ['watermark', 'page numbers', 'numbering', 'stamp', 'confidential', 'header', 'footer', 'date', 'sequence', 'bates numbering'],
	icon: 'stamp',
	kind: 'transform',
	privateWorkspace: true,
	accepts: pdf,
	produces: pdf,
	batch: 'map',
	env: 'worker',
	offlineReady: true,
	params: [
		{ id: 'numbers', label: 'Add page numbers', type: 'boolean', default: true },
		{
			id: 'numberFormat',
			label: 'Number style',
			type: 'select',
			default: 'n-of-total',
			options: [
				{ value: 'n', label: '1' },
				{ value: 'page-n', label: 'Page 1' },
				{ value: 'n-of-total', label: 'Page 1 of 9' }
			],
			showIf: { param: 'numbers', equals: true }
		},
		{
			id: 'numberPosition',
			label: 'Number position',
			type: 'select',
			default: 'bottom-center',
			options: [
				{ value: 'bottom-center', label: 'Bottom center' },
				{ value: 'bottom-right', label: 'Bottom right' },
				{ value: 'top-right', label: 'Top right' }
			],
			showIf: { param: 'numbers', equals: true }
		},
		{ id: 'start', label: 'Start at', type: 'number', default: 1, min: 0, max: 100000, advanced: true },
		{ id: 'watermark', label: 'Watermark text', type: 'text', default: '', placeholder: 'e.g. CONFIDENTIAL' },
		{ id: 'header', label: 'Page header', type: 'text', default: '', placeholder: 'e.g. Report · {date}', help: 'One line. Use {date}, {page}, {pages}, {seq} or {bates}. Custom fields need an unlocked PDF up to 25 MB and 100 pages.' },
		{ id: 'footer', label: 'Page footer', type: 'text', default: '', placeholder: 'e.g. CASE-{bates}', help: 'Sequence and Bates numbers use Start at. Set the date and padding in More options.' },
		{ id: 'date', label: 'Date for {date}', type: 'text', default: '', placeholder: 'YYYY-MM-DD', advanced: true, help: 'Blank uses the local date when run.' },
		{ id: 'digits', label: 'Minimum Bates digits', type: 'number', default: 6, min: 1, max: 12, advanced: true },
		{ id: 'opacity', label: 'Watermark opacity', type: 'range', default: 15, min: 5, max: 80, unit: '%', advanced: true },
		{ id: 'color', label: 'Watermark color', type: 'color', default: '#d4361f', advanced: true },
		{ id: 'fontSize', label: 'Number size', type: 'number', default: 10, min: 6, max: 36, unit: 'pt', advanced: true }
	],
	seo: {
		title: 'Add page numbers and watermarks to a PDF',
		answer: 'Choose where PDF page numbers appear and which number to start with. Add a diagonal text watermark or put dates and Bates numbers in headers and footers.',
		steps: ['Drop a PDF.', 'Choose the number style or watermark. Optionally add a header or footer such as “Record {bates} · {date}”.', 'Press “{tool}” and save the result.'],
		limits: ['Watermarks in Latin and India’s scripts (Hindi, Marathi, Bengali, Tamil, Telugu and more); the first in a script downloads its font once, then it works offline. Emoji aren’t supported.']
	}
});

export const fromImages = defineTool({
	id: 'pdf.from-images',
	version: 1,
	title: 'Images to PDF',
	summary: 'Turn photos and scans (JPG, PNG, HEIC, WebP) into one PDF.',
	category: 'pdf',
	keywords: ['jpg to pdf', 'png to pdf', 'heic to pdf', 'photo to pdf', 'scan', 'convert'],
	icon: 'image-plus',
	kind: 'transform',
	accepts: ['image/*'],
	produces: pdf,
	batch: 'reduce',
	minFiles: 1,
	env: 'worker',
	offlineReady: true,
	memoryFactor: 6,
	params: [
		{
			id: 'pageSize',
			label: 'Page size',
			type: 'select',
			default: 'a4',
			options: [
				{ value: 'a4', label: 'A4' },
				{ value: 'letter', label: 'US Letter' },
				{ value: 'fit', label: 'Same as image' }
			]
		},
		{
			id: 'margin',
			label: 'Margin',
			type: 'select',
			default: 'small',
			options: [
				{ value: 'none', label: 'None' },
				{ value: 'small', label: 'Small' },
				{ value: 'large', label: 'Large' }
			],
			showIf: { param: 'pageSize', equals: ['a4', 'letter'] }
		},
		{ id: 'quality', label: 'Image quality', type: 'range', default: 85, min: 40, max: 100, unit: '%', advanced: true },
		{ id: 'maxSide', label: 'Max image side', type: 'number', default: 2480, min: 600, max: 10000, unit: 'px', advanced: true },
		{ id: 'name', label: 'Output name', type: 'text', default: 'images.pdf' }
	],
	seo: {
		title: 'JPG to PDF — PNG, HEIC and WebP photos too',
		answer: 'Drop photos or scans in any common format (including iPhone HEIC) and get one tidy PDF, sized to A4 or Letter.',
		steps: ['Drop your images.', 'Drag them into page order.', 'Pick a page size and press “{tool}”.']
	}
});

export const compress = defineTool({
	id: 'pdf.compress',
	version: 2,
	title: 'Compress PDF',
	summary: 'Shrink a certificate or other PDF for upload or email with a target in KB or MB.',
	category: 'pdf',
	keywords: ['reduce size', 'shrink', 'optimize', 'smaller', 'email', 'mb', 'kb', 'certificate', '200kb', '200 kb'],
	icon: 'minimize-2',
	kind: 'transform',
	accepts: pdf,
	produces: pdf,
	batch: 'map',
	env: 'worker',
	heavy: true,
	heavyFrom: 50,
	memory: 250,
	memoryFactor: 2,
	offlineReady: true,
	quick: {
		label: 'Maximum size',
		choices: [
			...[100, 200, 500].map((targetKB) => ({ label: `${targetKB} KB`, params: { mode: 'target-kb', targetKB } })),
			{ label: '1 MB', params: { mode: 'target', targetMB: 1 } }
		]
	},
	params: [
		{
			id: 'mode',
			label: 'Compression',
			type: 'select',
			default: 'balanced',
			options: [
				{ value: 'balanced', label: 'Balanced (recommended)' },
				{ value: 'strong', label: 'Strong — smallest' },
				{ value: 'target-kb', label: 'Fit a target size (KB)' },
				{ value: 'target', label: 'Fit a target size (MB)' },
				{ value: 'lossless', label: 'Lossless — tidy only' }
			],
			help: 'Rewriting a PDF can invalidate digital signatures. Keep signed originals; use Application file checker for a check only.'
		},
		{
			id: 'targetMB',
			label: 'Target size',
			type: 'number',
			default: 18,
			min: 0.1,
			max: 500,
			step: 0.1,
			unit: 'MB',
			help: 'Gmail and Outlook allow 25 MB attachments; many upload forms allow 1–2 MB.',
			showIf: { param: 'mode', equals: 'target' }
		},
		{ id: 'targetKB', label: 'Target size', type: 'number', default: 200, min: 1, max: 500000, unit: 'KB', help: '200 KB targets at most 200,000 bytes. The final file may still be larger.', showIf: { param: 'mode', equals: 'target-kb' } },
		{ id: 'strip', label: 'Remove metadata', type: 'boolean', default: true, guard: 'on' },
		{ id: 'password', label: 'PDF password', type: 'password', default: '', secret: true, advanced: true }
	],
	seo: {
		title: 'Compress PDF to 100 KB, 200 KB or 500 KB',
		lead: 'Choose 100 KB, 200 KB, 500 KB or 1 MB, or type your own limit. Keep signed originals.',
		answer: 'Set a target like 200 KB or 2 MB for a scanned certificate or photo-heavy PDF. Check the final size: the compressed copy may still exceed your limit.',
		steps: [
			'Choose a PDF. If it’s digitally signed, keep the original, too: in a smaller copy, the signature can’t be verified any more.',
			'Choose 100 KB, 200 KB, 500 KB or 1 MB. For another limit, choose “Fit a target size (KB)” under Compression and type it.',
			'Select “Compress PDF”. Check the final size and zoom in on small print before submitting the copy.'
		],
		limits: ['Mostly text? There may be little to shrink. For a large scan, try scanning at a lower resolution if the form allows it.'],
		faq: [
			{
				q: 'Can I compress a digitally signed PDF?',
				a: 'Yes. The smaller copy looks the same. But a digital signature fits only the exact original file, so it can’t be verified in the copy any more. If somebody has to check the signature, give them the original.'
			},
			{ q: 'Will text stay selectable?', a: 'Existing text stays selectable. A picture of text is still a picture; use OCR PDF to make a scan searchable.' }
		]
	}
});

export const toImages = defineTool({
	id: 'pdf.to-images',
	version: 2,
	title: 'PDF to images',
	summary: 'Save whole PDF pages or a selected region as PNG, JPG or WebP.',
	category: 'pdf',
	keywords: ['pdf to jpg', 'pdf to png', 'convert', 'export pages', 'screenshot', 'pdf region', 'area', 'crop to image'],
	icon: 'images',
	kind: 'transform',
	accepts: pdf,
	produces: ['image/png', 'image/jpeg', 'image/webp'],
	batch: 'map',
	env: 'main',
	ui: 'pdf-region',
	privateWorkspace: true,
	offlineReady: true,
	params: [
		{
			id: 'format',
			label: 'Format',
			type: 'select',
			default: 'jpeg',
			options: [
				{ value: 'jpeg', label: 'JPG' },
				{ value: 'png', label: 'PNG' },
				{ value: 'webp', label: 'WebP' }
			]
		},
		{
			id: 'dpi',
			label: 'Resolution',
			type: 'select',
			default: '150',
			options: [
				{ value: '72', label: 'Screen (72 dpi)' },
				{ value: '150', label: 'Standard (150 dpi)' },
				{ value: '300', label: 'Print (300 dpi)' }
			]
		},
		{ id: 'pages', label: 'Pages', type: 'text', default: 'all', placeholder: 'e.g. 1-3, 5' },
		{
			id: 'mode', label: 'Page area', type: 'select', default: 'full',
			options: [{ value: 'full', label: 'Whole page' }, { value: 'area', label: 'Selected region' }],
			help: 'Draw on the first preview or enter percentages from the displayed top left. The same relative region applies to each selected page.'
		},
		{ id: 'left', label: 'Left', type: 'number', default: 0, min: 0, max: 99.99, step: 0.01, unit: '%', showIf: { param: 'mode', equals: 'area' } },
		{ id: 'top', label: 'Top', type: 'number', default: 0, min: 0, max: 99.99, step: 0.01, unit: '%', showIf: { param: 'mode', equals: 'area' } },
		{ id: 'width', label: 'Width', type: 'number', default: 50, min: 0.01, max: 100, step: 0.01, unit: '%', showIf: { param: 'mode', equals: 'area' } },
		{ id: 'height', label: 'Height', type: 'number', default: 50, min: 0.01, max: 100, step: 0.01, unit: '%', showIf: { param: 'mode', equals: 'area' } },
		{ id: 'quality', label: 'Quality', type: 'range', default: 88, min: 40, max: 100, unit: '%', advanced: true },
		{ id: 'password', label: 'PDF password', type: 'password', default: '', secret: true, advanced: true, showIf: { param: 'mode', equals: 'full' } }
	],
	seo: {
		title: 'PDF to JPG — or save pages as PNG or WebP',
		answer: 'Turn every page (or a range) of a PDF into crisp images at screen or print resolution, without uploading it.',
		steps: ['Drop a PDF.', 'Pick a format and resolution. Choose whole pages or select a region on the preview.', 'Press “{tool}” to get one image per selected page.'],
		limits: ['Selected regions: unlocked PDFs up to 25 MB and 100 pages. For original embedded pictures instead of a rendered area, use Embedded PDF image export.']
	}
});

export const toText = defineTool({
	id: 'pdf.to-text',
	version: 2,
	title: 'PDF to text',
	summary: 'Save the text layer as plain text, Markdown, static HTML or a page-by-page count.',
	category: 'pdf',
	keywords: ['extract text', 'copy text', 'pdf to txt', 'pdf to markdown', 'md', 'pdf to html', 'pdf word count', 'character count'],
	icon: 'file-text',
	kind: 'transform',
	accepts: pdf,
	produces: ['text/plain', 'text/markdown', 'text/html'],
	privateWorkspace: true,
	batch: 'map',
	env: 'main',
	offlineReady: true,
	params: [
		{
			id: 'format',
			label: 'Format',
			type: 'select',
			default: 'txt',
			options: [
				{ value: 'txt', label: 'Plain text' },
				{ value: 'md', label: 'Markdown' },
				{ value: 'html', label: 'Static HTML' },
				{ value: 'count', label: 'Word counts' }
			]
		},
		{ id: 'pageBreaks', label: 'Mark page breaks', type: 'boolean', default: true, showIf: { param: 'format', equals: ['txt', 'md', 'html'] } },
		{ id: 'password', label: 'PDF password', type: 'password', default: '', secret: true, advanced: true, showIf: { param: 'format', equals: ['txt', 'md'] } }
	],
	seo: {
		title: 'PDF to text converter — copy or save all the text',
		answer: 'Pull the text out of digital PDFs instantly. For scans, use OCR first to make the text readable.',
		steps: ['Drop a PDF.', 'Choose plain text, Markdown, HTML or counts.', 'Press “{tool}”, then copy or save the text.'],
		limits: ['Scanned PDFs contain pictures of text — run “OCR PDF” on them first.', 'HTML and counts: text layer only, not an exact layout or OCR. No scripts, links or images. Use an unlocked PDF up to 25 MB and 100 pages.']
	}
});

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

export const resume = defineTool({
	id: 'pdf.resume',
	version: 1,
	title: 'Resume readability checker',
	summary: 'Compare each résumé page with the text in your PDF. Spot scans, missing details and reading-order problems.',
	category: 'pdf',
	keywords: ['resume checker', 'résumé checker', 'cv checker', 'check my resume', 'check my cv', 'text missing', 'check if a PDF is readable', 'scan', 'text layer', 'reading order', 'extract text', 'resume preview'],
	icon: 'file-user',
	kind: 'studio',
	accepts: pdf,
	produces: ['text/plain'],
	batch: 'none',
	maxFiles: 1,
	env: 'main',
	ui: 'resume',
	temporary: true,
	offlineReady: true,
	params: [],
	seo: {
		title: 'Resume readability checker — PDF text and reading order',
		answer: 'Compare each page of your résumé PDF with its extracted text. Spot missing contact details, scanned pages and mixed-up columns without uploading your CV.',
		steps: [
			'Choose a PDF or compare the readable and scanned examples.',
			'Read the extracted text in order. Does each date still follow the right job? If columns run together, try a single-column layout in the source document.',
			'If a page looks sharp but has no text, it may be a scan. Try OCR, then check the revised PDF.'
		],
		limits: ['This is one text extraction, not an ATS score or a prediction of how a hiring system will read your résumé.', 'PDF only, up to 50 MB and 100 pages. Export Word documents as PDF first.']
	}
});

export const toWord = defineTool({
	id: 'pdf.to-word',
	version: 1,
	title: 'PDF to Word',
	summary: 'Turn PDFs into editable Word files — headings, lists, links, tables and images.',
	category: 'pdf',
	keywords: ['pdf to docx', 'pdf to doc', 'convert pdf to word', 'editable pdf', 'word document', 'pdf converter', 'edit pdf text', 'pdf text editor'],
	icon: 'file-pen',
	kind: 'transform',
	accepts: pdf,
	produces: [DOCX],
	batch: 'map',
	env: 'main',
	offlineReady: true,
	memoryFactor: 6,
	params: [
		{ id: 'images', label: 'Include pictures', type: 'boolean', default: true },
		{ id: 'tables', label: 'Rebuild tables', type: 'boolean', default: true, help: 'Text lined up in columns becomes a Word table.' },
		{ id: 'pageBreaks', label: 'Keep page breaks', type: 'boolean', default: true, advanced: true },
		{ id: 'password', label: 'PDF password', type: 'password', default: '', secret: true, advanced: true }
	],
	seo: {
		title: 'PDF to Word — convert a PDF to an editable DOCX',
		answer: 'Convert PDFs into editable Word documents on your device: text, headings, bold and italic, lists, links, simple tables and pictures are rebuilt so you can edit them in Word, Google Docs or LibreOffice.',
		steps: ['Drop a PDF.', 'Choose whether to keep pictures and tables.', 'Press “{tool}” and open the .docx in your word processor.'],
		limits: [
			'Works best for text documents — letters, reports, CVs. Complex magazine layouts, forms and decorative designs come out simplified.',
			'Scanned PDFs are pictures of text: run “OCR PDF” first.'
		],
		faq: [{ q: 'Will it look exactly like the PDF?', a: 'The words, structure and pictures carry over; exact fonts, spacing and positions are not copied, so it’s easy to edit rather than pixel-perfect.' }]
	}
});

export const toPowerpoint = defineTool({
	id: 'pdf.to-powerpoint',
	version: 1,
	title: 'PDF to PowerPoint',
	summary: 'Turn PDF pages into slides with text you can edit, or exact page pictures.',
	category: 'pdf',
	keywords: ['pdf to ppt', 'pdf to pptx', 'convert pdf to powerpoint', 'pdf to slides', 'pdf to google slides', 'pdf to keynote', 'editable slides', 'presentation', 'pdf converter'],
	icon: 'presentation',
	kind: 'transform',
	accepts: pdf,
	produces: [PPTX],
	batch: 'map',
	env: 'main',
	ui: 'pdf-slides',
	sample: true,
	privateWorkspace: true,
	next: ['office.powerpoint-to-pdf'],
	offlineReady: true,
	memoryFactor: 6,
	params: [
		{
			id: 'mode',
			label: 'Slides',
			type: 'select',
			default: 'editable',
			options: [
				{ value: 'editable', label: 'Editable text and pictures' },
				{ value: 'pictures', label: 'Exact page pictures' }
			],
			help: 'Editable slides look close to the page. Page pictures look the same, but their text can’t be changed.'
		},
		{
			id: 'dpi',
			label: 'Picture quality',
			type: 'select',
			default: '150',
			options: [
				{ value: '72', label: 'Screen (72 dpi)' },
				{ value: '150', label: 'Standard (150 dpi)' },
				{ value: '300', label: 'Print (300 dpi)' }
			]
		},
		{ id: 'pages', label: 'Pages', type: 'text', default: 'all', placeholder: 'e.g. 1-3, 5' },
		{ id: 'password', label: 'PDF password', type: 'password', default: '', secret: true, advanced: true }
	],
	seo: {
		title: 'PDF to PPT: convert PDF to editable PowerPoint slides',
		answer: 'Convert a PDF to a PowerPoint file on your device. Each page becomes one slide in the page’s own proportions, with text boxes you can edit and pictures you can move, or an exact picture of the page.',
		steps: ['Drop a PDF.', 'Choose editable text and pictures, or exact page pictures.', 'Press “{tool}” and open the .pptx in PowerPoint, Google Slides, Keynote or LibreOffice.'],
		limits: [
			'Up to 300 pages at a time.',
			'Charts, tables, lines and shapes stay in a picture behind the text. Fonts missing on your device are replaced, so line breaks can differ slightly.',
			'Scans have no text to edit until you run “OCR PDF” on them. Animations and speaker notes aren’t stored in a PDF.'
		],
		faq: [
			{ q: 'Can I edit the text on the slides?', a: 'Yes. With “Editable text and pictures”, headings, paragraphs and lists become normal text boxes. Text in a scan needs “OCR PDF” first.' },
			{ q: 'Why does a slide look different from the PDF page?', a: 'PowerPoint sets the text again with the fonts on your device. Choose “Exact page pictures” when the look matters more than editing.' }
		]
	}
});

export const whatsapp = defineTool({
	id: 'pdf.whatsapp',
	version: 1,
	category: 'pdf',
	kind: 'studio',
	title: 'WhatsApp chat to PDF',
	summary: 'Turn a chat exported from WhatsApp into a PDF to read, print or keep.',
	keywords: ['whatsapp to pdf', 'export whatsapp chat', 'print whatsapp chat', 'whatsapp chat txt to pdf', 'save whatsapp messages', 'chat backup', 'chat history', 'conversation to pdf', 'whatsapp zip'],
	icon: 'messages-square',
	accepts: ['text/plain', 'application/zip'],
	produces: pdf,
	batch: 'none',
	maxFiles: 1,
	env: 'main',
	temporary: true,
	offlineReady: true,
	ui: 'whatsapp-chat',
	params: [],
	seo: {
		title: 'WhatsApp chat to PDF: print or save an exported chat',
		answer: 'Make a readable PDF from a chat you exported from WhatsApp on iPhone or Android. The chat is read on your device and isn’t saved. Tiffin isn’t connected with WhatsApp.',
		steps: [
			'In WhatsApp, open the chat and choose Export chat. Include media if you want its pictures.',
			'Add the .txt or .zip file here. Check that the dates are the right way round.',
			'Choose the days and the look, make the PDF, then download it.'
		],
		limits: [
			'Up to 40,000 messages and 1,000 pictures in one PDF. Choose fewer days for longer chats.',
			'Documents and contact cards are listed by name. Videos and voice messages are only mentioned. Emoji look as they do on your device.',
			'The PDF shows what’s in the exported file, which anyone can edit. It isn’t proof that a message was sent.'
		],
		faq: [
			{ q: 'Is my chat uploaded or saved?', a: 'No. It’s read in this browser tab and forgotten when you leave the page. Nothing goes to WhatsApp, to Tiffin or onto your shelf.' },
			{ q: 'Does it work with Hindi and other Indian languages?', a: 'Yes. Text in Indian scripts can be selected and searched in the PDF. Scripts Tiffin has no font for, such as Urdu or Chinese, are drawn as pictures.' }
		]
	}
});

export const toMarkdown = defineTool({
	id: 'pdf.to-markdown',
	version: 1,
	title: 'PDF to Markdown',
	summary: 'Clean Markdown from PDFs — headings, lists, links and tables. Great for AI chats and notes.',
	category: 'pdf',
	keywords: ['pdf to md', 'markdown', 'chatgpt', 'llm', 'ai chat', 'obsidian', 'notion', 'extract text', 'pdf to text'],
	icon: 'hash',
	kind: 'transform',
	accepts: pdf,
	produces: ['text/markdown'],
	batch: 'map',
	env: 'main',
	offlineReady: true,
	params: [
		{ id: 'tables', label: 'Rebuild tables', type: 'boolean', default: true },
		{ id: 'pageMarkers', label: 'Mark page breaks', type: 'boolean', default: false, help: 'Adds a divider and a page number comment between pages.' },
		{ id: 'password', label: 'PDF password', type: 'password', default: '', secret: true, advanced: true }
	],
	seo: {
		title: 'PDF to Markdown converter — headings, lists and tables',
		answer: 'Turn PDFs into tidy Markdown with real headings, lists, links and tables — ready to paste into an AI chat, Obsidian, Notion or a README, without uploading the document.',
		steps: ['Drop a PDF.', 'Choose whether to keep tables and page markers.', 'Press “{tool}”, then copy or save the .md file.'],
		limits: ['Pictures are left out. Scanned PDFs need “OCR PDF” first.']
	}
});

export const toExcel = defineTool({
	id: 'pdf.to-excel',
	version: 1,
	title: 'PDF to Excel',
	summary: 'Pull the tables out of a PDF into Excel or CSV — bank statements, invoices, price lists.',
	category: 'pdf',
	keywords: ['pdf to excel', 'pdf to xlsx', 'pdf to csv', 'bank statement to excel', 'extract tables', 'pdf table', 'convert statement'],
	icon: 'table',
	kind: 'transform',
	accepts: pdf,
	produces: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/csv'],
	batch: 'map',
	env: 'main',
	offlineReady: true,
	params: [
		{
			id: 'format',
			label: 'Save as',
			type: 'select',
			default: 'xlsx',
			options: [
				{ value: 'xlsx', label: 'Excel (.xlsx)' },
				{ value: 'csv', label: 'CSV' }
			]
		},
		{
			id: 'content',
			label: 'Export',
			type: 'select',
			default: 'tables',
			options: [
				{ value: 'tables', label: 'Tables' },
				{ value: 'all', label: 'Every line, split into columns' }
			]
		},
		{ id: 'password', label: 'PDF password', type: 'password', default: '', secret: true, advanced: true }
	],
	seo: {
		title: 'PDF to Excel converter — tables to XLSX',
		answer: 'Turn the tables in a PDF — a bank statement, an invoice, a price list — into a spreadsheet you can sort and sum. Numbers (including lakh/crore grouping) become real numbers, and tables that run over several pages are joined.',
		steps: ['Drop a PDF.', 'Pick Excel or CSV.', 'Press “{tool}” — each table becomes a sheet (or a CSV file).'],
		limits: ['Works on PDFs with real text; scanned statements need “OCR PDF” first.', 'Tables without clear column gaps may come out as every line split into columns.'],
		faq: [{ q: 'Is it safe for bank statements?', a: 'Yes — the PDF is read on your device and never uploaded.' }]
	}
});

export const crop = defineTool({
	id: 'pdf.crop',
	version: 1,
	title: 'Crop PDF',
	summary: 'Trim margins, keep an area you draw, or auto-trim white space — on every page or some.',
	category: 'pdf',
	keywords: ['crop pdf', 'trim margins', 'cut pdf', 'remove white space', 'crop pages', 'pdf margins', 'trim scan'],
	icon: 'crop',
	kind: 'transform',
	accepts: pdf,
	produces: pdf,
	batch: 'map',
	env: 'main',
	ui: 'pdf-crop',
	offlineReady: true,
	params: [
		{
			id: 'mode',
			label: 'Crop by',
			type: 'select',
			default: 'margins',
			options: [
				{ value: 'margins', label: 'Margins' },
				{ value: 'area', label: 'Draw an area' },
				{ value: 'auto', label: 'Auto-trim' }
			]
		},
		{ id: 'top', label: 'Top', type: 'number', default: 10, min: 0, max: 500, step: 0.5, unit: 'mm', showIf: { param: 'mode', equals: 'margins' } },
		{ id: 'bottom', label: 'Bottom', type: 'number', default: 10, min: 0, max: 500, step: 0.5, unit: 'mm', showIf: { param: 'mode', equals: 'margins' } },
		{ id: 'left', label: 'Left', type: 'number', default: 10, min: 0, max: 500, step: 0.5, unit: 'mm', showIf: { param: 'mode', equals: 'margins' } },
		{ id: 'right', label: 'Right', type: 'number', default: 10, min: 0, max: 500, step: 0.5, unit: 'mm', showIf: { param: 'mode', equals: 'margins' } },
		{ id: 'padding', label: 'White space to keep', type: 'number', default: 4, min: 0, max: 50, unit: 'mm', showIf: { param: 'mode', equals: 'auto' } },
		{ id: 'area', label: 'Area to keep', type: 'text', default: '', hidden: true },
		{ id: 'pages', label: 'Pages', type: 'text', default: 'all', placeholder: 'e.g. 1-3, 5' },
		{ id: 'password', label: 'PDF password', type: 'password', default: '', secret: true, advanced: true }
	],
	seo: {
		title: 'Crop PDF pages — trim the margins or white space',
		answer: 'Crop PDF pages on your device: trim margins by millimetres, drag a box around the part to keep, or let auto-trim remove the white space around scans and slides — with a live preview.',
		steps: ['Drop a PDF.', 'Choose margins, draw an area on the preview, or pick auto-trim.', 'Press “{tool}” and save the result.'],
		limits: ['Cropping hides what is outside the box; it is not deleted. To remove content for good, use Redact PDF.'],
		faq: [{ q: 'Does cropping reduce quality?', a: 'No. Only the visible area changes; text and images stay exactly as they were.' }]
	}
});

export const compare = defineTool({
	id: 'pdf.compare',
	version: 1,
	title: 'Compare PDFs',
	summary: 'Spot every change between two versions — highlighted on the pages and listed line by line.',
	category: 'pdf',
	keywords: ['compare pdf', 'pdf diff', 'difference', 'what changed', 'contract changes', 'versions', 'redline'],
	icon: 'file-diff',
	kind: 'transform',
	accepts: pdf,
	produces: ['application/pdf', 'text/plain'],
	batch: 'reduce',
	minFiles: 2,
	maxFiles: 2,
	env: 'main',
	offlineReady: true,
	memoryFactor: 6,
	params: [
		{
			id: 'dpi',
			label: 'Detail',
			type: 'select',
			default: '96',
			advanced: true,
			options: [
				{ value: '72', label: 'Fast' },
				{ value: '96', label: 'Standard' },
				{ value: '150', label: 'Fine' }
			]
		},
		{ id: 'password', label: 'PDF password', type: 'password', default: '', secret: true, advanced: true }
	],
	seo: {
		title: 'Compare two PDF files — changes marked on the pages',
		answer: 'Drop the original and the changed PDF to get a report with every changed page overlaid — removed ink in red, added in blue — plus a line-by-line list of text changes. Both files stay on your device.',
		steps: ['Drop the original PDF, then the changed one (drag to swap).', 'Press “{tool}”.', 'Open the PDF report for the highlighted pages and the .txt file for the text changes.'],
		limits: ['Pages are compared in order; if pages were inserted, later pages show as changed. Scanned PDFs are compared visually only.']
	}
});

export const scan = defineTool({
	id: 'pdf.scan',
	version: 1,
	title: 'Scan to PDF',
	summary: 'Photograph documents with your phone — pages are found, straightened and cleaned up into one PDF.',
	category: 'pdf',
	keywords: ['document scanner', 'scan document', 'camscanner', 'photo to pdf', 'adobe scan', 'receipt', 'straighten', 'perspective', 'whiteboard'],
	icon: 'camera',
	kind: 'transform',
	accepts: ['image/*'],
	produces: pdf,
	batch: 'reduce',
	minFiles: 1,
	env: 'worker',
	ui: 'pdf-scan',
	camera: 'environment',
	offlineReady: true,
	memoryFactor: 10,
	params: [
		{
			id: 'enhance',
			label: 'Look',
			type: 'select',
			default: 'color',
			options: [
				{ value: 'color', label: 'Colour' },
				{ value: 'gray', label: 'Greyscale' },
				{ value: 'bw', label: 'Black & white' },
				{ value: 'none', label: 'Original' }
			]
		},
		{
			id: 'pageSize',
			label: 'Page size',
			type: 'select',
			default: 'a4',
			options: [
				{ value: 'a4', label: 'A4' },
				{ value: 'letter', label: 'US Letter' },
				{ value: 'fit', label: 'Same as the page' }
			]
		},
		{ id: 'detect', label: 'Find page edges automatically', type: 'boolean', default: true },
		{ id: 'quality', label: 'Image quality', type: 'range', default: 82, min: 40, max: 100, unit: '%', advanced: true },
		{ id: 'corners', label: 'Adjusted corners', type: 'text', default: '', hidden: true },
		{ id: 'name', label: 'Output name', type: 'text', default: 'scan.pdf' }
	],
	seo: {
		title: 'Scan to PDF — turn photos of pages into one PDF',
		answer: 'Turn phone photos of documents, receipts and whiteboards into a clean PDF: each page is found, straightened, brightened (or made black & white) and saved in order — entirely on your device.',
		steps: ['Take photos with your camera or drop existing ones.', 'Check the corners on each photo and drag any that are off.', 'Pick colour, greyscale or black & white and press “{tool}”.'],
		limits: ['Edges are found best on a darker surface with the whole page in view. You can always drag the corners by hand.'],
		faq: [{ q: 'Can I make the text searchable?', a: 'Yes — run OCR PDF on the result, or use the “Scan → searchable PDF” recipe, which does both.' }]
	}
});

export const redact = defineTool({
	id: 'pdf.redact',
	version: 1,
	title: 'Redact PDF',
	summary: 'Permanently black out emails, phone numbers, IDs and anything you mark.',
	category: 'pdf',
	keywords: ['black out', 'censor', 'hide', 'pii', 'gdpr', 'privacy', 'aadhaar', 'pan', 'ssn'],
	icon: 'eye-off',
	kind: 'transform',
	accepts: pdf,
	produces: pdf,
	batch: 'map',
	env: 'main',
	heavy: true,
	heavyFrom: 10,
	memory: 200,
	memoryFactor: 5,
	ui: 'pdf-redact',
	offlineReady: true,
	params: [
		{ id: 'emails', label: 'Email addresses', type: 'boolean', default: true, guard: 'on' },
		{ id: 'phones', label: 'Phone numbers', type: 'boolean', default: true, guard: 'on' },
		{ id: 'ids', label: 'ID & card numbers', type: 'boolean', default: true, guard: 'on', help: 'Card numbers, IBANs, SSNs, Aadhaar and PAN numbers.' },
		{ id: 'words', label: 'Also redact these words', type: 'text', default: '', placeholder: 'Comma-separated, e.g. Acme, Project X' },
		{ id: 'boxes', label: 'Marked areas', type: 'text', default: '', advanced: true, help: 'Set by drawing boxes on pages.' },
		{ id: 'dpi', label: 'Redacted page quality', type: 'select', default: '200', advanced: true, options: [{ value: '150', label: '150 dpi' }, { value: '200', label: '200 dpi' }, { value: '300', label: '300 dpi' }] },
		{ id: 'password', label: 'PDF password', type: 'password', default: '', secret: true, advanced: true }
	],
	seo: {
		title: 'Redact PDF — black out text and remove it for good',
		answer: 'True redaction: affected pages are re-drawn as images with black boxes, so the hidden text is gone for good — not just covered.',
		steps: ['Drop a PDF.', 'Review the detected emails, phone numbers and IDs, and draw extra boxes.', 'Press “{tool}” and check the result.'],
		limits: [
			'The search doesn’t find text in images or scans. Check every page and mark what it missed.',
			'Redacted pages become images, so their text can’t be selected. A page that can’t be safely separated from a redacted one becomes an image too.',
			'The new file has no bookmarks, attachments or fillable fields.'
		],
		faq: [{ q: 'Can someone remove the black boxes?', a: 'No. The original text on redacted pages is deleted, not hidden under a shape.' }]
	}
});

export const ocr = defineTool({
	id: 'pdf.ocr',
	version: 1,
	title: 'OCR PDF',
	summary: 'Make scanned PDFs searchable and copyable — on your device.',
	category: 'pdf',
	keywords: ['searchable pdf', 'scan', 'text recognition', 'ocr', 'copy text from scan'],
	icon: 'scan-text',
	kind: 'transform',
	accepts: pdf,
	produces: pdf,
	batch: 'map',
	env: 'main',
	heavy: true,
	heavyFrom: 1,
	memory: 400,
	memoryFactor: 1,
	packs: ['ocr-eng'],
	params: [
		{
			id: 'lang',
			label: 'Language',
			type: 'select',
			default: 'eng',
			options: [{ value: 'eng', label: 'English' }]
		},
		{ id: 'skipText', label: 'Skip pages that already have text', type: 'boolean', default: true },
		{ id: 'dpi', label: 'Scan resolution', type: 'select', default: '200', advanced: true, options: [{ value: '150', label: '150 dpi (fast)' }, { value: '200', label: '200 dpi' }, { value: '300', label: '300 dpi (best)' }] },
		{ id: 'password', label: 'PDF password', type: 'password', default: '', secret: true, advanced: true }
	],
	seo: {
		title: 'OCR PDF — make a scanned PDF searchable, no upload',
		answer: 'Add an invisible, selectable text layer to scanned PDFs so you can search, copy and highlight — with OCR that runs entirely on your device.',
		steps: ['Drop a scanned PDF.', 'Press “{tool}” (the OCR engine downloads once, then works offline).', 'Search and copy text in any PDF reader.'],
		limits: ['English in this version; handwriting and very low-quality scans may be misread.']
	}
});

export const editSign = defineTool({
	id: 'pdf.edit-sign',
	version: 1,
	title: 'Fill & sign PDF',
	summary: 'Fill forms, add text, sign, and flatten.',
	category: 'pdf',
	keywords: ['sign', 'signature', 'fill form', 'edit pdf', 'pdf editor', 'pdf filler', 'write on pdf', 'modify pdf', 'add text', 'flatten', 'esign'],
	icon: 'pen-line',
	kind: 'studio',
	accepts: pdf,
	produces: pdf,
	batch: 'none',
	maxFiles: 1,
	env: 'main',
	ui: 'pdf-edit-sign',
	offlineReady: true,
	params: [],
	seo: {
		title: 'Sign a PDF — fill in forms and add your signature',
		answer: 'Fill in PDF forms, type or draw your signature, add text and dates, then flatten — your document never leaves your device.',
		steps: ['Drop a PDF.', 'Click to fill fields, add text, or place your signature.', 'Save a flattened copy.'],
		limits: ['This adds a visual signature, not a certificate-based digital signature.']
	}
});

export const inspect = defineTool({
	id: 'pdf.inspect',
	version: 1,
	title: 'PDF inspector',
	summary: 'See what a PDF can do by itself, where its links go and what’s inside it. Also fonts and page sizes.',
	category: 'pdf',
	keywords: [
		'pdf info', 'inspect pdf', 'metadata', 'page size', 'crop box', 'rotation', 'embedded fonts', 'attachments', 'document properties',
		'suspicious pdf', 'is this pdf safe', 'check pdf for javascript', 'pdf scripts', 'pdf link checker', 'phishing pdf', 'fake invoice'
	],
	icon: 'file-search',
	kind: 'studio',
	temporary: true,
	accepts: pdf,
	produces: [],
	batch: 'none',
	maxFiles: 1,
	env: 'main',
	ui: 'pdf-inspector',
	offlineReady: true,
	params: [],
	seo: {
		title: 'PDF inspector — check scripts, links, files and fonts',
		answer: 'See what a PDF could do before you open it: scripts, actions that start by themselves, the real address of every link, and files inside it. Nothing in it runs. It also shows fonts, page sizes and properties.',
		steps: ['Choose one PDF. If it has a password, type it in.', 'Read what it does by itself, and what it does with a click.', 'Look where each link goes before you click it.', 'For printing, check the page sizes, rotations and fonts.'],
		limits: [
			'PDFs of up to 50 MB and 500 pages.',
			'It isn’t a virus scanner. Without warning signs, a file can still be harmful.',
			'It notices digital signatures, but doesn’t verify them.'
		],
		faq: [
			{ q: 'Can a PDF harm my computer?', a: 'A PDF can have scripts, open web pages and bring files along. Up-to-date PDF programs block most of that or ask first. So the greater danger is a link to a fake sign-in page.' },
			{ q: 'I clicked a link in a PDF. What should I do?', a: 'If you typed a password there, change it now on the real website. If something was downloaded, don’t open it.' }
		]
	}
});

export const duplex = defineTool({
	id: 'pdf.duplex',
	version: 1,
	title: 'Duplex scan interleaver',
	summary: 'Alternate front and back pages from two scanned PDFs.',
	category: 'pdf',
	keywords: ['duplex scan', 'interleave pdf', 'alternate pages', 'odd even pages', 'double sided', 'reverse backs', 'weave'],
	icon: 'shuffle',
	kind: 'studio',
	temporary: true,
	accepts: pdf,
	produces: pdf,
	batch: 'none',
	minFiles: 2,
	maxFiles: 2,
	env: 'main',
	ui: 'pdf-duplex',
	offlineReady: true,
	params: [],
	seo: {
		title: 'Merge front and back scans — interleave two PDFs',
		answer: 'Reassemble a two-sided scan from separate front and back PDFs. Preview the order and reverse the backs if the scanner read them last page first.',
		steps: ['Choose the fronts PDF and the backs PDF.', 'Check the alternating pages. If the stacks differ, decide what to do with unpaired pages.', 'Download a new PDF with the page order checked.'],
		limits: [reviewLimit, 'Document-level bookmarks, forms and attachments may not carry over.']
	}
});

export const annotate = defineTool({
	id: 'pdf.annotate',
	version: 1,
	title: 'PDF annotator',
	summary: 'Highlight, draw and add text notes to a copy of a PDF.',
	category: 'pdf',
	keywords: ['annotate pdf', 'pdf markup', 'highlighter', 'pen', 'freehand', 'pdf comments', 'draw on pdf', 'write on pdf', 'pdf editor', 'edit pdf', 'pdf notes'],
	icon: 'highlighter',
	kind: 'studio',
	temporary: true,
	accepts: pdf,
	produces: pdf,
	batch: 'none',
	maxFiles: 1,
	env: 'main',
	ui: 'pdf-annotator',
	offlineReady: true,
	params: [],
	seo: {
		title: 'Annotate a PDF — highlight, draw and write on it',
		answer: 'Mark up PDF pages with highlights, freehand strokes and text notes. Undo mistakes and review the marked copy before downloading it.',
		steps: ['Choose a PDF and a page.', 'Drag to highlight or draw. For a note, type a line and choose its position.', 'Select Review PDF, check the reopened copy and download it.'],
		limits: [reviewLimit, 'Marks are painted onto the copy, not editable comments or redactions. Underlying text remains.', 'Up to 200 marks. Notes support Latin and Indian scripts; the first use of a script loads its local font files.']
	}
});

export const repair = defineTool({
	...review,
	id: 'pdf.repair',
	title: 'Repair PDF',
	summary: 'Rebuild a damaged PDF and save every page that can still be recovered.',
	keywords: ['fix pdf', 'recover pdf', 'corrupt pdf', 'corrupted pdf', 'damaged pdf', 'broken pdf', 'pdf won’t open', 'failed to load pdf', 'restore pdf', 'xref'],
	icon: 'wrench',
	produces: pdf,
	ui: 'pdf-repair',
	seo: {
		title: 'Repair a PDF that won’t open',
		answer: 'Rebuild the structure of a damaged or half-downloaded PDF on your device. Tiffin searches the file for its pages, saves the ones it can recover and tells you which pages to check.',
		steps: ['Choose the PDF that won’t open or shows errors.', 'Read what was found, page by page, and look at the preview.', 'Download the repaired copy. The original stays as it is.'],
		limits: [
			'Only what is still in the file can be saved. Missing pages, text or pictures can’t be brought back; the report lists what was found missing or damaged.',
			'Damage inside photos and scans can go unnoticed. Look through the copy yourself.',
			'Up to 200 MB, or 40 MB on devices with little memory.',
			'Files with an opening password need that password. The copy has none, and digital signatures don’t stay valid in it.'
		],
		faq: [
			{ q: 'Why did my PDF stop opening?', a: 'Most often a download, copy or email was cut short, or a disk or memory card failed. If you can get the file again from where it came from, do that first: a full copy is better than a repaired one.' },
			{ q: 'What if the file isn’t damaged?', a: 'Tiffin says so. If it still won’t open somewhere, you can save a freshly written copy, which some older apps read more easily.' }
		]
	}
});

export const formMaker = defineTool({
	...review,
	id: 'pdf.form-maker',
	title: 'PDF form maker',
	summary: 'Add fillable text boxes, tick boxes, choices and drop-downs to a PDF.',
	keywords: ['form', 'make a form', 'make form', 'create a form', 'create form', 'online form', 'fillable pdf', 'create pdf form', 'make pdf fillable', 'form fields', 'pdf form creator', 'text field', 'checkbox', 'radio button', 'dropdown', 'acroform', 'interactive form'],
	icon: 'text-cursor-input',
	produces: pdf,
	ui: 'pdf-form-maker',
	seo: {
		title: 'Create a fillable PDF form',
		answer: 'Turn a flat PDF into a form people can fill in. Place text boxes, long answers, tick boxes, single choices and drop-downs, name them, mark the required ones and set the order of the Tab key.',
		steps: ['Choose a PDF, such as a printed form saved from Word.', 'Let Tiffin find the empty boxes and lines, or place fields yourself by mouse, touch or keyboard.', 'Name each field, check the order and make the form.', 'Download it and try it once in your PDF reader.'],
		limits: [
			reviewLimit,
			'Up to 400 fields. Calculations, scripts, buttons and signature fields aren’t included.',
			'Answers that people type use the reader’s standard font, which may not show every script.',
			'Fields that are already in the PDF stay. XFA forms from Adobe LiveCycle can’t be extended.'
		],
		faq: [
			{ q: 'Which apps can fill in the form?', a: 'It uses standard PDF form fields, which Acrobat Reader, Preview on Mac, Chrome, Edge and Firefox can fill in. Tiffin’s own Fill & sign PDF works too.' },
			{ q: 'Will it recognise every field?', a: 'It looks for empty boxes, circles and writing lines that are drawn on the page. Scanned forms are pictures, so place their fields by hand.' }
		]
	}
});

export const printColours = defineTool({
	id: 'pdf.print-colours',
	version: 1,
	title: 'PDF print colours',
	summary: 'Turn dark slides light, or print a PDF in greyscale or black and white, to save ink.',
	category: 'pdf',
	keywords: ['invert pdf colors', 'invert pdf colours', 'black and white pdf', 'grayscale pdf', 'greyscale pdf', 'save ink', 'dark slides', 'dark mode pdf', 'white background', 'print slides', 'pdf print colors'],
	icon: 'contrast',
	kind: 'transform',
	accepts: pdf,
	produces: pdf,
	batch: 'map',
	env: 'main',
	offlineReady: true,
	memoryFactor: 6,
	sample: true,
	ui: 'pdf-print-colours',
	params: [
		{
			id: 'mode',
			label: 'Print as',
			type: 'select',
			default: 'invert',
			options: [
				{ value: 'invert', label: 'Swap light and dark' },
				{ value: 'grey', label: 'Greyscale' },
				{ value: 'bw', label: 'Black and white' }
			]
		},
		{ id: 'darkOnly', label: 'Only dark pages', type: 'boolean', default: true, help: 'Pages that are light already stay as they are.', showIf: { param: 'mode', equals: 'invert' } },
		{ id: 'lighten', label: 'Also turn dark pages light', type: 'boolean', default: true, showIf: { param: 'mode', equals: 'grey' } },
		{ id: 'keepPhotos', label: 'Leave photos as they are', type: 'boolean', default: true, help: 'A picture with text on it changes with the page, so the text stays readable.', showIf: { param: 'mode', equals: 'invert' } },
		{ id: 'colourPhotos', label: 'Keep photos in colour', type: 'boolean', default: false, showIf: { param: 'mode', equals: ['grey', 'bw'] } },
		{ id: 'pages', label: 'Pages', type: 'text', default: 'all', placeholder: 'e.g. 1-3, 5' },
		{ id: 'password', label: 'PDF password', type: 'password', default: '', secret: true, advanced: true }
	],
	seo: {
		title: 'Invert PDF colours or print in black and white',
		answer: 'Make dark slides and coloured pages cheaper and clearer to print. Swap light and dark, or change a PDF to greyscale or black and white. Text stays sharp and selectable, and you see the pages before and after.',
		steps: ['Drop a PDF.', 'Choose how to print it and which pages to change, and compare the preview.', 'Press “{tool}”, save the copy and print it.'],
		limits: [
			'Colours are changed inside the PDF, not painted over, so text stays text. A scan stays a picture.',
			'Black and white leaves text and lines in black and large areas white with an outline. Pictures become grey.',
			'Rare colour effects may keep their colours; the result says how many.'
		],
		faq: [{ q: 'Is a greyscale copy cheaper to print?', a: 'Many print shops charge colour prices for every page with any colour on it. With “Keep photos in colour” off, a greyscale copy uses only shades of grey.' }]
	}
});

export const letterhead = defineTool({
	...review,
	id: 'pdf.letterhead',
	title: 'PDF letterhead',
	summary: 'Put PDF pages on your letterhead, with a different first page if you like.',
	keywords: ['stationery', 'company letterhead', 'pdf background', 'overlay pdf', 'underlay', 'letter paper', 'logo on pdf', 'pdf template', 'invoice background', 'add letterhead'],
	icon: 'panel-top',
	produces: pdf,
	ui: 'pdf-letterhead',
	seo: {
		title: 'Add a letterhead to a PDF',
		answer: 'Place the pages of a PDF on a letterhead from another PDF or a picture. Put it behind or in front of the content, use a plainer sheet from page two on, and see every page before you download.',
		steps: ['Choose the letter or invoice as a PDF.', 'Choose your letterhead: a PDF, PNG, JPEG or WebP.', 'Set where it goes and what the following pages get, check the preview and download.'],
		limits: [
			'Unlocked PDFs up to 50 MB and 500 pages. The letterhead can be up to 25 MB.',
			'The letterhead is fitted to each page without stretching it. The page’s own text, links, form fields and bookmarks stay as they are.',
			'If a page is a scan, a letterhead behind it can’t be seen. Put it in front or let white areas show through.'
		]
	}
});

export const bookmarks = defineTool({
	...review,
	id: 'pdf.bookmarks',
	title: 'PDF bookmarks editor',
	summary: 'Add, rename, reorder and nest the bookmarks of a PDF, or paste them as a list.',
	keywords: ['add bookmarks to pdf', 'edit pdf bookmarks', 'pdf outline', 'table of contents', 'toc', 'pdf navigation', 'chapters', 'contents panel', 'bookmark pdf'],
	icon: 'bookmark',
	produces: pdf,
	ui: 'pdf-bookmarks',
	seo: {
		title: 'Add and edit PDF bookmarks',
		answer: 'Give a long PDF a list of contents that readers show beside the pages. Add, rename, move, nest and delete bookmarks, paste an indented list with page numbers, or start from the document’s own headings.',
		steps: ['Choose a PDF.', 'Edit the list with the buttons or the keyboard, or paste your own.', 'Check where each bookmark leads and download the copy.'],
		limits: [
			'Unlocked PDFs up to 100 MB and 3,000 pages, with up to 5,000 bookmarks.',
			'Bookmarks you don’t change keep the exact place, colour and style they had. New ones lead to the top of a page.',
			'Headings are found by their size, so check the suggestions. Scanned pages have no text to find; run OCR PDF first.'
		],
		faq: [{ q: 'How do I paste a list?', a: 'Put one bookmark on each line with its page number at the end, after a tab or a few dots, and indent a line to put it inside the one above.' }]
	}
});
