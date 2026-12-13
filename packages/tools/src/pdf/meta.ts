import { defineTool } from '../lib/util';

const pdf = ['application/pdf'];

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
			help: 'Used to open any password-protected input. It never leaves this device.'
		}
	],
	seo: {
		answer: 'Drop your PDFs, drag them into order, and press Merge — pages are copied losslessly on your device, even from password-protected PDFs.',
		steps: ['Drop two or more PDFs.', 'Drag the files into the order you want.', 'Press Merge PDF and save the result.'],
		limits: ['Very large merges (hundreds of MB) work best on a computer.'],
		faq: [
			{ q: 'Does merging reduce quality?', a: 'No. Pages are copied as-is, so text stays selectable and sharp.' },
			{ q: 'Can I merge password-protected PDFs?', a: 'Yes — enter the password in Options. It is only used on your device.' }
		]
	}
});

export const pages = defineTool({
	id: 'pdf.pages',
	version: 1,
	title: 'Organize pages',
	summary: 'Reorder, rotate, delete, extract or split pages.',
	category: 'pdf',
	keywords: ['rotate', 'delete pages', 'remove pages', 'extract', 'reorder', 'split', 'reverse', 'sort'],
	icon: 'layout-grid',
	kind: 'transform',
	accepts: pdf,
	produces: pdf,
	batch: 'map',
	env: 'worker',
	ui: 'pdf-pages',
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
				{ value: 'extract', label: 'Extract pages' },
				{ value: 'reorder', label: 'Reorder pages' },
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
			help: 'Page numbers or ranges. For reorder, list the new order, e.g. 3,1,2.',
			showIf: { param: 'operation', equals: ['rotate', 'delete', 'extract', 'reorder'] }
		},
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
		{ id: 'password', label: 'PDF password', type: 'password', default: '', secret: true, advanced: true }
	],
	seo: {
		answer: 'See every page as a thumbnail, then rotate, delete, extract, reorder or split — all on your device, with no upload.',
		steps: ['Drop a PDF.', 'Pick an action and select pages (or type ranges like 1-3, 5).', 'Press Run and save.'],
		faq: [{ q: 'Will rotating reduce quality?', a: 'No. Rotation only changes how the page is displayed; content is untouched.' }]
	}
});

export const protect = defineTool({
	id: 'pdf.protect',
	version: 1,
	title: 'Protect PDF',
	summary: 'Lock a PDF with a password (AES-256).',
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
			help: 'Lets you change permissions later. Leave blank to reuse the open password.'
		},
		{ id: 'printing', label: 'Allow printing', type: 'boolean', default: true, advanced: true },
		{ id: 'copying', label: 'Allow copying text', type: 'boolean', default: true, advanced: true },
		{ id: 'modifying', label: 'Allow editing', type: 'boolean', default: false, advanced: true },
		{ id: 'strip', label: 'Remove metadata', type: 'boolean', default: true }
	],
	seo: {
		answer: 'Add an open password to any PDF with AES-256 encryption — the password and the file never leave your device.',
		steps: ['Drop a PDF.', 'Type a strong password.', 'Press Protect and save the locked copy.'],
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
	params: [{ id: 'password', label: 'Current password', type: 'password', default: '', secret: true }],
	seo: {
		answer: 'Enter the password once and get an unlocked copy of your PDF. Owner-only restrictions are removed without a password.',
		steps: ['Drop the protected PDF.', 'Enter its password.', 'Press Unlock and save.'],
		limits: ['This only works with passwords you know; it does not crack passwords.']
	}
});

export const stamp = defineTool({
	id: 'pdf.stamp',
	version: 1,
	title: 'Watermark & page numbers',
	summary: 'Stamp text watermarks and page numbers on every page.',
	category: 'pdf',
	keywords: ['watermark', 'page numbers', 'numbering', 'stamp', 'confidential', 'header', 'footer'],
	icon: 'stamp',
	kind: 'transform',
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
		{ id: 'opacity', label: 'Watermark opacity', type: 'range', default: 15, min: 5, max: 80, unit: '%', advanced: true },
		{ id: 'color', label: 'Watermark color', type: 'color', default: '#d4361f', advanced: true },
		{ id: 'fontSize', label: 'Number size', type: 'number', default: 10, min: 6, max: 36, unit: 'pt', advanced: true }
	],
	seo: {
		answer: 'Add “Page 1 of 9” numbering and a diagonal watermark like CONFIDENTIAL to every page, privately on your device.',
		steps: ['Drop a PDF.', 'Choose number style and/or type watermark text.', 'Press Run and save.'],
		limits: ['Watermark text supports Latin characters (built-in PDF fonts).']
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
		answer: 'Drop photos or scans in any common format (including iPhone HEIC) and get one tidy PDF, sized to A4 or Letter.',
		steps: ['Drop your images.', 'Drag them into page order.', 'Pick a page size and press Run.']
	}
});

export const compress = defineTool({
	id: 'pdf.compress',
	version: 1,
	title: 'Compress PDF',
	summary: 'Shrink PDFs for email and upload forms — pick a target size.',
	category: 'pdf',
	keywords: ['reduce size', 'shrink', 'optimize', 'smaller', 'email', 'mb', 'kb'],
	icon: 'file-down',
	kind: 'transform',
	accepts: pdf,
	produces: pdf,
	batch: 'map',
	env: 'worker',
	heavy: true,
	offlineReady: true,
	memoryFactor: 5,
	params: [
		{
			id: 'mode',
			label: 'Compression',
			type: 'select',
			default: 'balanced',
			options: [
				{ value: 'balanced', label: 'Balanced (recommended)' },
				{ value: 'strong', label: 'Strong — smallest' },
				{ value: 'target', label: 'Fit a target size' },
				{ value: 'lossless', label: 'Lossless — tidy only' }
			]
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
		{ id: 'strip', label: 'Remove metadata', type: 'boolean', default: true },
		{ id: 'password', label: 'PDF password', type: 'password', default: '', secret: true, advanced: true }
	],
	seo: {
		answer: 'Compress scanned and photo-heavy PDFs by re-encoding their images on your device; text stays sharp and selectable.',
		steps: ['Drop a PDF.', 'Choose Balanced, Strong, or a target size like 2 MB.', 'Press Run and compare before/after sizes.'],
		limits: ['PDFs that are mostly text are already small and shrink less.'],
		faq: [{ q: 'Will text stay selectable?', a: 'Yes. Only embedded images are re-encoded; text and vectors are untouched.' }]
	}
});

export const toImages = defineTool({
	id: 'pdf.to-images',
	version: 1,
	title: 'PDF to images',
	summary: 'Save PDF pages as PNG, JPG or WebP images.',
	category: 'pdf',
	keywords: ['pdf to jpg', 'pdf to png', 'convert', 'export pages', 'screenshot'],
	icon: 'images',
	kind: 'transform',
	accepts: pdf,
	produces: ['image/png', 'image/jpeg', 'image/webp'],
	batch: 'map',
	env: 'main',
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
		{ id: 'quality', label: 'Quality', type: 'range', default: 88, min: 40, max: 100, unit: '%', advanced: true },
		{ id: 'password', label: 'PDF password', type: 'password', default: '', secret: true, advanced: true }
	],
	seo: {
		answer: 'Turn every page (or a range) of a PDF into crisp images at screen or print resolution, without uploading it.',
		steps: ['Drop a PDF.', 'Pick a format and resolution.', 'Press Run to get one image per page.']
	}
});

export const toText = defineTool({
	id: 'pdf.to-text',
	version: 1,
	title: 'PDF to text',
	summary: 'Extract the text from a PDF as plain text or Markdown.',
	category: 'pdf',
	keywords: ['extract text', 'copy text', 'pdf to txt', 'pdf to markdown', 'md'],
	icon: 'file-text',
	kind: 'transform',
	accepts: pdf,
	produces: ['text/plain', 'text/markdown'],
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
				{ value: 'md', label: 'Markdown' }
			]
		},
		{ id: 'pageBreaks', label: 'Mark page breaks', type: 'boolean', default: true },
		{ id: 'password', label: 'PDF password', type: 'password', default: '', secret: true, advanced: true }
	],
	seo: {
		answer: 'Pull the text out of digital PDFs instantly. For scans, use OCR first to make the text readable.',
		steps: ['Drop a PDF.', 'Choose plain text or Markdown.', 'Press Run, then copy or save the text.'],
		limits: ['Scanned PDFs contain pictures of text — run “OCR PDF” on them first.']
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
	ui: 'pdf-redact',
	offlineReady: true,
	params: [
		{ id: 'emails', label: 'Email addresses', type: 'boolean', default: true },
		{ id: 'phones', label: 'Phone numbers', type: 'boolean', default: true },
		{ id: 'ids', label: 'ID & card numbers', type: 'boolean', default: true, help: 'Card numbers, IBANs, SSNs, Aadhaar and PAN numbers.' },
		{ id: 'words', label: 'Also redact these words', type: 'text', default: '', placeholder: 'Comma-separated, e.g. Acme, Project X' },
		{ id: 'boxes', label: 'Marked areas', type: 'text', default: '', advanced: true, help: 'Set by drawing boxes on pages.' },
		{ id: 'dpi', label: 'Redacted page quality', type: 'select', default: '200', advanced: true, options: [{ value: '150', label: '150 dpi' }, { value: '200', label: '200 dpi' }, { value: '300', label: '300 dpi' }] },
		{ id: 'password', label: 'PDF password', type: 'password', default: '', secret: true, advanced: true }
	],
	seo: {
		answer: 'True redaction: affected pages are re-drawn as images with black boxes, so the hidden text is gone for good — not just covered.',
		steps: ['Drop a PDF.', 'Review the detected emails, phone numbers and IDs, and draw extra boxes.', 'Press Run and check the result.'],
		limits: ['Redacted pages become images (text on those pages is no longer selectable). Other pages are untouched.'],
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
		answer: 'Add an invisible, selectable text layer to scanned PDFs so you can search, copy and highlight — with OCR that runs entirely on your device.',
		steps: ['Drop a scanned PDF.', 'Press Run (the OCR engine downloads once, then works offline).', 'Search and copy text in any PDF reader.'],
		limits: ['English in this version; handwriting and very low-quality scans may be misread.']
	}
});

export const editSign = defineTool({
	id: 'pdf.edit-sign',
	version: 1,
	title: 'Fill & sign PDF',
	summary: 'Fill forms, add text, sign, and flatten.',
	category: 'pdf',
	keywords: ['sign', 'signature', 'fill form', 'edit pdf', 'add text', 'flatten', 'esign'],
	icon: 'pen-line',
	kind: 'studio',
	accepts: pdf,
	produces: pdf,
	batch: 'none',
	env: 'main',
	ui: 'pdf-edit-sign',
	offlineReady: true,
	params: [],
	seo: {
		answer: 'Fill in PDF forms, type or draw your signature, add text and dates, then flatten — your document never leaves your device.',
		steps: ['Drop a PDF.', 'Click to fill fields, add text, or place your signature.', 'Save a flattened copy.'],
		limits: ['This adds a visual signature, not a certificate-based digital signature.']
	}
});
