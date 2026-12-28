import { OFFICE_TYPES, STILL_IMAGE_TYPES, type ParamSpec, type ToolMeta } from '@tiffin/core';
import { PHOTO_SPECS } from '../lib/passport';
import { maxGifFrames } from '../lib/still-limits';
import { MAX_COLOURS } from '../lib/trace-limits';
import { defineTool } from '../lib/util';

const formatOptions = [
	{ value: 'keep', label: 'Keep format' },
	{ value: 'jpeg', label: 'JPG' },
	{ value: 'webp', label: 'WebP' },
	{ value: 'png', label: 'PNG' },
	{ value: 'avif', label: 'AVIF' }
];

const outputs = ['image/jpeg', 'image/png', 'image/webp', 'image/avif'];

export const compress = defineTool({
	id: 'image.compress',
	version: 3,
	title: 'Compress image',
	summary: 'Shrink photos to a target size like 100 KB — with a live before/after.',
	category: 'image',
	keywords: ['reduce size', 'kb', 'optimize', 'tinypng', 'smaller', 'jpeg', 'webp', 'minimum kb', '20kb to 50kb', 'photo size for form', 'resize in kb'],
	icon: 'minimize-2',
	kind: 'transform',
	accepts: ['image/*'],
	produces: outputs,
	batch: 'map',
	env: 'worker',
	offlineReady: true,
	memoryFactor: 8,
	quick: { label: 'Maximum size', choices: [20, 50, 100, 200].map((targetKB) => ({ label: `${targetKB} KB`, params: { mode: 'target', targetKB } })) },
	params: [
		{
			id: 'mode',
			label: 'Compression',
			type: 'select',
			default: 'quality',
			options: [
				{ value: 'quality', label: 'By quality' },
				{ value: 'target', label: 'Fit a target size' }
			]
		},
		{ id: 'quality', label: 'Quality', type: 'range', default: 78, min: 10, max: 100, unit: '%', showIf: { param: 'mode', equals: 'quality' } },
		{ id: 'targetKB', label: 'Target size', type: 'number', default: 200, min: 5, max: 50000, unit: 'KB', showIf: { param: 'mode', equals: 'target' } },
		{ id: 'minKB', label: 'Minimum size', type: 'number', default: 0, min: 0, max: 50000, unit: 'KB', showIf: { param: 'mode', equals: 'target' }, help: '0 for no minimum. A small photo is saved at a higher quality to reach it, never padded.' },
		{ id: 'keepPixels', label: 'Keep the width and height', type: 'boolean', default: true, start: false, showIf: { param: 'mode', equals: 'target' }, help: 'For forms that ask for exact pixels. With a small limit, the picture looks worse or the file stays too large.' },
		{ id: 'format', label: 'Format', type: 'select', default: 'keep', options: formatOptions },
		{ id: 'maxSide', label: 'Max width/height', type: 'number', default: 0, min: 0, max: 20000, unit: 'px', advanced: true, help: '0 means no maximum.' },
		{ id: 'background', label: 'Background for JPG', type: 'color', default: '#ffffff', advanced: true }
	],
	seo: {
		title: 'Compress image to 20 KB, 50 KB or 100 KB',
		lead: 'Choose 20, 50, 100 or 200 KB, or type your own limit. Then compare before and after.',
		answer: 'Shrink a JPG, PNG, WebP or HEIC photo in your browser. Choose a quality or set a target like 100 KB, then compare the result with the original.',
		steps: [
			'Choose a photo, then 20, 50, 100 or 200 KB. For another limit, choose “Fit a target size” and type it.',
			'Choose the format your form accepts, then select “Compress image”. Check the size, format and fine detail.',
			'Does your form ask for exact pixels? Use “Resize & crop” first, then turn on “Keep the width and height” here. Otherwise a large photo gets fewer pixels to fit a small limit.'
		],
		limits: [
			'100 KB means at most 100,000 bytes here, so the file also fits a form that counts 1,024 bytes per KB.',
			'If a PNG cannot fit losslessly, the result may be JPG or WebP instead.',
			'With a minimum, the file stays inside the range whether a form counts 1,000 or 1,024 bytes per KB. Too small to reach it? The work log says so.'
		],
		faq: [
			{ q: 'Do my photos get uploaded?', a: 'No. Compression runs in your browser using WebAssembly encoders (MozJPEG, libwebp, libavif).' },
			{ q: 'My form asks for 20 to 50 KB. What do I enter?', a: 'Choose 50 KB, then enter 20 as the minimum size. You get the best quality that fits between them.' },
			{ q: 'How do I increase the size of a photo in KB?', a: 'Use Photo size increaser. It saves the photo at a higher quality and, if that isn’t enough, enlarges it until the file reaches the minimum.' }
		]
	}
});

export const increase = defineTool({
	id: 'image.increase',
	version: 1,
	title: 'Photo size increaser',
	summary: 'Raise a small photo or signature to the minimum KB that a form asks for.',
	category: 'image',
	keywords: ['increase image size in kb', 'increase photo size', 'increase kb', 'kb increaser', 'image size increaser', 'photo too small', 'file too small', 'increase signature size', 'minimum kb', 'make photo bigger in kb'],
	icon: 'maximize-2',
	kind: 'transform',
	accepts: ['image/*'],
	produces: outputs,
	batch: 'map',
	env: 'worker',
	offlineReady: true,
	memoryFactor: 8,
	quick: {
		label: 'Minimum size',
		choices: [[10, 20], [20, 50], [50, 100], [100, 200]].map(([minKB, maxKB]) => ({ label: `${minKB} KB`, params: { minKB: minKB!, maxKB: maxKB! } }))
	},
	params: [
		{ id: 'minKB', label: 'Minimum size', type: 'number', default: 20, min: 1, max: 10000, unit: 'KB' },
		{ id: 'maxKB', label: 'Maximum size', type: 'number', default: 50, min: 1, max: 50000, unit: 'KB' },
		{ id: 'keepPixels', label: 'Keep the width and height', type: 'boolean', default: false, help: 'For forms that ask for exact pixels. A small photo may then stay below the minimum.' },
		{ id: 'format', label: 'Format', type: 'select', default: 'keep', options: formatOptions }
	],
	seo: {
		title: 'Photo size increaser — increase image size in KB',
		lead: 'Choose the smallest size your form accepts, then check the exact result.',
		answer: 'Raise a photo or signature to the minimum KB that a form asks for, without going over its maximum. A larger file doesn’t show more detail.',
		steps: [
			'Choose the photo or signature that a form rejects as too small.',
			'Choose the minimum, such as 20 KB. Change the maximum if your form has another one.',
			'Press “{tool}”. Check the exact size and what was done, then download the file.'
		],
		limits: [
			'The quality goes up first. Only if that isn’t enough does the picture get more pixels. No empty data is added.',
			'If you have a larger original or can scan again, use that instead. It shows more detail.',
			'The file fits whether a form counts 1,000 or 1,024 bytes per KB.'
		],
		faq: [
			{ q: 'My form also asks for exact pixels. What do I do?', a: 'Set them with “Resize & crop” first. Then turn on “Keep the width and height” here. If the minimum can’t be reached that way, the result says how large the file gets.' },
			{ q: 'Can I get a signature to 10 KB?', a: 'Yes. Choose 10 KB. The file then stays under 20 KB, a common maximum for signatures. You can change it.' }
		]
	}
});

const percent = {
	id: 'percent', label: 'Scale', type: 'number', default: 100, min: 1, max: 400, unit: '%',
	help: 'Scales each image independently. Above 100% enlarges it.'
} satisfies ParamSpec;
const corners = {
	id: 'corners', label: 'Round corners', type: 'range', default: 0, min: 0, max: 50, unit: '%',
	help: 'Radius as a share of the shorter side. Rounded corners save as a transparent PNG.'
} satisfies ParamSpec;
const sizeOptions = [
	{ value: 'custom', label: 'Custom size' },
	{ value: 'percent', label: 'Percentage' },
	{ value: 'square-1080', label: 'Square post 1080×1080' },
	{ value: 'portrait-1080', label: 'Portrait post 1080×1350' },
	{ value: 'story-1080', label: 'Story 1080×1920' },
	{ value: 'hd-1920', label: 'Full HD 1920×1080' },
	{ value: 'passport-35x45', label: 'Passport photo 35×45 mm' },
	{ value: 'thumb-320', label: 'Thumbnail 320 px' },
	{ value: 'dpi', label: 'Same pixels, change only the DPI' }
];
const resizing = sizeOptions.map(o => o.value).filter(v => v !== 'dpi');
const fixedSize = { param: 'preset', equals: resizing.filter(v => v !== 'percent') };
const dpi = { type: 'number', max: 2400, help: 'How large to print, not how sharp: the number of pixels stays the same.' } satisfies Partial<ParamSpec>;

export const resize = defineTool({
	id: 'image.resize',
	version: 3,
	title: 'Resize & crop',
	next: ['image.print-size', 'image.tile-splitter'],
	summary: 'Resize, crop to a ratio, rotate or flip — with social and passport presets.',
	category: 'image',
	keywords: ['image resizer', 'photo resizer', 'resize image', 'scale', 'percentage', 'resize by percent', 'round corners', 'rounded transparent corners', 'crop', 'rotate', 'flip', 'dimensions', 'passport photo', 'instagram', 'thumbnail', 'aspect ratio', 'dpi', 'change dpi', 'dpi converter', '300 dpi', '200 dpi', 'ppi'],
	icon: 'scaling',
	kind: 'transform',
	accepts: ['image/*'],
	produces: outputs,
	batch: 'map',
	env: 'worker',
	offlineReady: true,
	memoryFactor: 8,
	params: [
		{ id: 'preset', label: 'Preset', type: 'select', default: 'custom', options: sizeOptions },
		{ ...percent, showIf: { param: 'preset', equals: 'percent' } },
		{ ...dpi, id: 'dpi', label: 'DPI', default: 300, min: 1, showIf: { param: 'preset', equals: 'dpi' } },
		{
			id: 'fit',
			label: 'Fit',
			showIf: fixedSize,
			type: 'select',
			default: 'contain',
			options: [
				{ value: 'contain', label: 'Fit inside (keep ratio)' },
				{ value: 'cover', label: 'Fill & crop' },
				{ value: 'pad', label: 'Fit & pad' },
				{ value: 'stretch', label: 'Stretch' }
			]
		},
		{ id: 'width', label: 'Width', type: 'number', default: 1600, min: 0, max: 20000, unit: 'px', showIf: { param: 'preset', equals: 'custom' } },
		{ id: 'height', label: 'Height', type: 'number', default: 1600, min: 0, max: 20000, unit: 'px', showIf: { param: 'preset', equals: 'custom' } },
		corners,
		{ id: 'upscale', label: 'Allow enlarging', type: 'boolean', default: false, advanced: true, showIf: fixedSize },
		{ id: 'background', label: 'Pad color', type: 'color', default: '#ffffff', showIf: { param: 'fit', equals: 'pad' } },
		{
			id: 'rotate',
			label: 'Rotate',
			type: 'select',
			default: '0',
			advanced: true,
			options: [
				{ value: '0', label: 'None' },
				{ value: '90', label: '90° clockwise' },
				{ value: '180', label: '180°' },
				{ value: '270', label: '90° counter-clockwise' }
			]
		},
		{ id: 'flip', label: 'Mirror horizontally', type: 'boolean', default: false, advanced: true },
		{ id: 'format', label: 'Format', type: 'select', default: 'keep', options: formatOptions, advanced: true, showIf: { param: 'corners', equals: 0 } },
		{ id: 'quality', label: 'Quality', type: 'range', default: 88, min: 10, max: 100, unit: '%', advanced: true },
		{ ...dpi, id: 'printDpi', label: 'DPI for JPG or PNG', default: 0, min: 0, advanced: true, help: '0 leaves it out. DPI says how large to print and does not change the pixels.', showIf: { param: 'preset', equals: resizing } }
	],
	seo: {
		title: 'Resize image — pixels, percentage, crop and DPI',
		lead: 'Set the size in pixels or percent, crop to a shape, or change only the DPI a form asks for.',
		answer: 'Resize to pixels or a percentage, crop to Instagram or passport ratios, rotate, flip and round the corners — in bulk, on your device.',
		steps: ['Drop images.', 'Pick Percentage for proportional scaling, or set a size and how it should fit.', 'For transparent corners increase Round corners. Press “{tool}”.'],
		limits: ['DPI can be set on JPG and PNG files, up to 2400.', 'Set the DPI last. Other tools save a new file without it.'],
		faq: [
			{ q: 'How do I change an image to 200 or 300 DPI?', a: 'Under Preset, choose “Same pixels, change only the DPI” and enter the number. A JPG or PNG keeps its exact picture. The saved copy leaves out location and camera details.' },
			{ q: 'Does a higher DPI make a photo sharper?', a: 'No. DPI tells a printer how large to print. A photo of 600 × 600 pixels has the same detail at 72 or 300 DPI, but prints smaller at 300. For more detail you need more pixels from the camera or scanner.' }
		]
	}
});

export const convert = defineTool({
	id: 'image.convert',
	version: 1,
	title: 'Convert image',
	summary: 'HEIC to JPG, WebP to PNG, PNG to AVIF and more.',
	category: 'image',
	keywords: ['image converter', 'batch converter', 'heic to jpg', 'webp to jpg', 'webp to png', 'png to jpg', 'jpg to png', 'avif', 'iphone photos', 'format'],
	icon: 'repeat',
	kind: 'transform',
	accepts: ['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif', 'image/bmp', 'image/heic', 'image/heif', 'image/tiff', 'image/x-icon'],
	produces: outputs,
	batch: 'map',
	env: 'worker',
	offlineReady: true,
	memoryFactor: 8,
	params: [
		{
			id: 'format',
			label: 'Convert to',
			type: 'select',
			default: 'jpeg',
			options: [
				{ value: 'jpeg', label: 'JPG' },
				{ value: 'png', label: 'PNG' },
				{ value: 'webp', label: 'WebP' },
				{ value: 'avif', label: 'AVIF' }
			]
		},
		{ id: 'quality', label: 'Quality', type: 'range', default: 90, min: 10, max: 100, unit: '%', showIf: { param: 'format', equals: ['jpeg', 'webp', 'avif'] } },
		{ id: 'background', label: 'Background for transparency', type: 'color', default: '#ffffff', advanced: true }
	],
	seo: {
		title: 'HEIC to JPG — also converts WebP, PNG and AVIF',
		answer: 'Convert iPhone HEIC photos to JPG, and switch between JPG, PNG, WebP and AVIF — in bulk, without uploading.',
		steps: ['Drop images (HEIC works too).', 'Choose the format.', 'Press “{tool}” and download all as a ZIP.']
	}
});

export const svg = defineTool({
	id: 'image.svg-to-png',
	version: 1,
	title: 'SVG to PNG',
	summary: 'Rasterise SVG icons and logos at any size.',
	category: 'image',
	keywords: ['svg', 'vector', 'rasterize', 'icon', 'logo', 'png'],
	icon: 'shapes',
	kind: 'transform',
	accepts: ['image/svg+xml'],
	produces: ['image/png'],
	batch: 'map',
	env: 'main',
	offlineReady: true,
	params: [
		{ id: 'width', label: 'Width', type: 'number', default: 1024, min: 8, max: 8192, unit: 'px' },
		{ id: 'background', label: 'Transparent background', type: 'boolean', default: true }
	],
	seo: {
		title: 'SVG to PNG converter — choose the width',
		answer: 'Turn SVG files into sharp PNGs at the exact width you need. Scripts inside SVGs never run.',
		steps: ['Drop SVG files.', 'Set the output width.', 'Press “{tool}”.']
	}
});

export const exif = defineTool({
	id: 'image.exif',
	version: 1,
	title: 'Remove photo metadata',
	summary: 'See and strip GPS location, camera and date data — without recompressing.',
	category: 'image',
	keywords: ['exif', 'exif viewer', 'gps', 'location', 'metadata', 'privacy', 'strip', 'remove exif', 'scrub'],
	icon: 'map-pin-off',
	kind: 'transform',
	accepts: ['image/jpeg', 'image/png', 'image/webp'],
	produces: ['image/jpeg', 'image/png', 'image/webp'],
	batch: 'map',
	env: 'worker',
	ui: 'image-exif',
	offlineReady: true,
	params: [{ id: 'keepColor', label: 'Keep colour profile', type: 'boolean', default: true, advanced: true }],
	seo: {
		title: 'Remove EXIF and GPS data from photos',
		answer: 'Remove hidden GPS coordinates, camera details and timestamps from photos before sharing — losslessly, the pixels are not touched.',
		steps: ['Drop photos.', 'Review what metadata they contain.', 'Press “{tool}” to save clean copies.'],
		faq: [{ q: 'Does this reduce quality?', a: 'No. Metadata blocks are removed from the file; image data is copied byte-for-byte.' }]
	}
});

export const ocr = defineTool({
	id: 'image.ocr',
	version: 2,
	title: 'Image to text (OCR)',
	summary: 'Turn photos, scans and screenshots into text or a Word file.',
	category: 'image',
	keywords: ['ocr', 'image to text', 'extract text', 'screenshot to text', 'photo to text', 'scan', 'read text', 'jpg to word', 'image to word', 'photo to word', 'picture to word', 'scan to word', 'jpg to text'],
	icon: 'scan-text',
	kind: 'transform',
	accepts: ['image/*'],
	produces: ['text/plain', OFFICE_TYPES.docx],
	batch: 'map',
	combine: { when: 'format', equals: 'docx' },
	env: 'main',
	heavy: true,
	packs: ['ocr-eng'],
	params: [
		{
			id: 'format',
			label: 'Save as',
			type: 'select',
			default: 'txt',
			options: [
				{ value: 'txt', label: 'Text (.txt)' },
				{ value: 'docx', label: 'Word (.docx)' }
			],
			help: 'Word gets the text in paragraphs, not the layout. Several photos make one document.'
		},
		{ id: 'lang', label: 'Language', type: 'select', default: 'eng', options: [{ value: 'eng', label: 'English' }] }
	],
	seo: {
		title: 'Image to text and JPG to Word — free OCR, no upload',
		answer: 'Extract text from screenshots, receipts and photos with on-device OCR — nothing is uploaded, even the first time.',
		steps: ['Drop an image.', 'Press “{tool}”.', 'Copy the text or save it as a .txt file.'],
		limits: ['Reads printed text in English. Handwriting and blurred or dark photos often come out wrong, so check the result.'],
		faq: [{ q: 'How do I turn a JPG into a Word document?', a: 'Set “Save as” to Word. You get a DOCX with the text in paragraphs, in the order it’s read, that you can edit. Pictures, columns, tables and fonts aren’t rebuilt.' }]
	}
});

export const removeBg = defineTool({
	id: 'image.remove-bg',
	version: 1,
	title: 'Remove background',
	summary: 'AI cut-outs for products and portraits — free, private, unlimited.',
	category: 'ai',
	keywords: ['remove.bg', 'background remover', 'transparent png', 'transparent background', 'cutout', 'transparent', 'product photo', 'remove background', 'ai'],
	icon: 'eraser',
	kind: 'transform',
	accepts: ['image/*'],
	produces: ['image/png', 'image/jpeg'],
	batch: 'map',
	env: 'worker',
	heavy: true,
	packs: ['bg-fast'],
	memoryFactor: 12,
	params: [
		{
			id: 'model',
			label: 'Quality',
			type: 'select',
			default: 'fast',
			options: [
				{ value: 'fast', label: 'Fast (5 MB model)' },
				{ value: 'best', label: 'Best (larger download)' }
			]
		},
		{
			id: 'output',
			label: 'Background',
			type: 'select',
			default: 'transparent',
			options: [
				{ value: 'transparent', label: 'Transparent PNG' },
				{ value: 'color', label: 'Solid colour' }
			]
		},
		{ id: 'color', label: 'Colour', type: 'color', default: '#ffffff', showIf: { param: 'output', equals: 'color' } },
		{ id: 'crop', label: 'Trim to subject', type: 'boolean', default: false, advanced: true }
	],
	seo: {
		title: 'Background remover — transparent PNG, free, no upload',
		answer: 'Cut out people and products with an AI model that runs on your device — unlimited, no watermark, nothing uploaded.',
		steps: ['Drop photos.', 'Choose transparent or a solid colour.', 'Press “{tool}” (the model downloads once and then works offline).'],
		limits: ['Fine hair and glass are hard; “Best” quality handles them better on a computer.'],
		faq: [{ q: 'Is this a remove.bg alternative?', a: 'Yes — and because it runs locally, there are no credits, caps or watermarks.' }]
	}
});

export const blurFaces = defineTool({
	id: 'image.blur-faces',
	version: 1,
	title: 'Blur faces',
	summary: 'Automatically blur faces before you share a photo.',
	category: 'ai',
	keywords: ['anonymize', 'privacy', 'pixelate', 'hide faces', 'censor', 'blur', 'redact photo'],
	icon: 'scan-face',
	kind: 'transform',
	accepts: ['image/*'],
	produces: ['image/jpeg', 'image/png', 'image/webp'],
	batch: 'map',
	env: 'worker',
	heavy: true,
	packs: ['face-detect'],
	memoryFactor: 8,
	params: [
		{
			id: 'style',
			label: 'Style',
			type: 'select',
			default: 'blur',
			guard: ['blur', 'box'],
			options: [
				{ value: 'blur', label: 'Blur' },
				{ value: 'pixelate', label: 'Pixelate' },
				{ value: 'box', label: 'Solid box' }
			]
		},
		{ id: 'strength', label: 'Strength', type: 'range', default: 70, min: 20, max: 100, unit: '%', guard: 'up' },
		{ id: 'sensitivity', label: 'Detection sensitivity', type: 'range', default: 60, min: 20, max: 95, unit: '%', advanced: true, guard: 'up' },
		{ id: 'boxes', label: 'Extra areas', type: 'text', default: '', advanced: true, help: 'Set by drawing boxes on the image.' }
	],
	seo: {
		title: 'Blur faces in photos — free, no upload',
		answer: 'Detect and blur every face in a photo on your device — ideal for sharing event, street or school photos responsibly.',
		steps: ['Drop photos.', 'Pick blur, pixelate or box.', 'Press “{tool}” and check the result.'],
		limits: ['Very small or heavily turned faces can be missed — always check before posting.']
	}
});

export const upscale = defineTool({
	id: 'image.upscale',
	version: 1,
	title: 'Upscale image',
	summary: 'Enlarge photos 2× or 4× with on-device AI that restores sharp detail.',
	category: 'ai',
	keywords: ['upscale', 'upscaler', 'enlarge', 'increase resolution', 'super resolution', 'enhance', 'sharpen', 'hd', '4k', 'real-esrgan', 'blurry photo', 'ai'],
	icon: 'image-upscale',
	kind: 'transform',
	accepts: ['image/*'],
	produces: outputs,
	batch: 'map',
	env: 'worker',
	heavy: true,
	packs: ['upscale-x4'],
	memoryFactor: 48,
	params: [
		{
			id: 'scale',
			label: 'Enlarge',
			type: 'select',
			default: '2',
			options: [
				{ value: '2', label: '2× (double the size)' },
				{ value: '4', label: '4×' }
			]
		},
		{ id: 'format', label: 'Format', type: 'select', default: 'keep', options: formatOptions, advanced: true },
		{ id: 'quality', label: 'Quality', type: 'range', default: 92, min: 50, max: 100, unit: '%', advanced: true, showIf: { param: 'format', equals: ['keep', 'jpeg', 'webp', 'avif'] } }
	],
	seo: {
		title: 'AI image upscaler — enlarge photos 2× or 4×',
		answer: 'Make small or blurry photos 2× or 4× larger with Real-ESRGAN running on your device — it restores sharp edges and removes JPEG blocks, with no upload, watermark or credits.',
		steps: ['Drop photos.', 'Choose 2× or 4×.', 'Press “{tool}” — the 5 MB model downloads once, then works offline.'],
		limits: ['Large photos take time — roughly 20–60 seconds per megapixel on a computer, longer on phones.', 'Where detail is truly lost the model invents plausible texture, so check faces and text.'],
		faq: [{ q: 'Is this an AI upscaler like Upscayl or Let’s Enhance?', a: 'Yes — it uses Real-ESRGAN, a well-known open model, but runs it in your browser so your photos never leave your device.' }]
	}
});

export const nameDate = defineTool({
	id: 'image.name-date',
	version: 1,
	title: 'Photo name and date stamp',
	summary: 'Add a strip with a name and date to a photo. Save a JPG within the KB range you set.',
	category: 'image',
	keywords: ['add name and date to photo', 'name on photo', 'date on photo', 'photo with name and date', 'write name on photo', 'photo date stamp', 'name strip', 'date of photo'],
	icon: 'id-card',
	kind: 'studio',
	temporary: true,
	accepts: ['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/heic', 'image/heif'],
	produces: ['image/jpeg'],
	batch: 'none',
	maxFiles: 1,
	env: 'main',
	ui: 'name-date',
	offlineReady: true,
	params: [],
	seo: {
		title: 'Add name and date to a photo — save a JPG in KB',
		answer: 'Add a name and date strip to a photo without uploading it. Choose where the strip goes and the date format, then save a JPG between the smallest and largest size you set in KB.',
		steps: ['Choose a photo, or try the sample.', 'Type the name, pick the date and its format, and check the preview.', 'Enter the smallest and largest size in KB, then download the JPG.'],
		limits: ['Add a strip only if your form asks for one. Many forms want a photo without text.', 'Large photos are saved with fewer pixels, so they stay clear at your KB size.', 'The saved copy leaves out location and camera details.']
	}
});

export const passport = defineTool({
	id: 'image.passport',
	version: 1,
	title: 'Passport photo maker',
	summary: 'Frame a photo for printing or upload, with a choice of background and file size.',
	category: 'image',
	keywords: [
		'passport size photo',
		'passport photo',
		'visa photo',
		'id photo',
		'exam form photo',
		'35x45',
		'2x2 photo',
		'photo 20kb 50kb',
		'white background',
		'photo print sheet'
	],
	icon: 'user-round',
	kind: 'transform',
	accepts: ['image/*'],
	produces: ['image/jpeg', 'application/pdf'],
	batch: 'map',
	env: 'worker',
	heavy: true,
	packs: ['face-detect', 'bg-fast'],
	memoryFactor: 12,
	camera: 'user',
	next: ['image.name-date'],
	params: [
		{
			id: 'preset',
			label: 'Photo type',
			type: 'select',
			default: 'in-passport',
			options: [...PHOTO_SPECS.map((s) => ({ value: s.id, label: s.label })), { value: 'custom', label: 'Custom size' }]
		},
		{ id: 'width', label: 'Width', type: 'number', default: 600, min: 100, max: 3000, unit: 'px', showIf: { param: 'preset', equals: 'custom' } },
		{ id: 'height', label: 'Height', type: 'number', default: 600, min: 100, max: 3000, unit: 'px', showIf: { param: 'preset', equals: 'custom' } },
		{ id: 'head', label: 'Head height', type: 'range', default: 75, min: 40, max: 90, unit: '%', help: 'Chin to top of head, as a share of the photo height.', showIf: { param: 'preset', equals: 'custom' } },
		{
			id: 'background',
			label: 'Background',
			type: 'select',
			default: 'auto',
			options: [
				{ value: 'auto', label: 'Recommended for this photo type' },
				{ value: 'white', label: 'White' },
				{ value: 'offwhite', label: 'Off-white' },
				{ value: 'grey', label: 'Light grey' },
				{ value: 'blue', label: 'Light blue' },
				{ value: 'keep', label: 'Keep original background' }
			]
		},
		{
			id: 'sheet',
			label: 'Print sheet',
			type: 'select',
			default: 'none',
			options: [
				{ value: 'none', label: 'No — just the photo' },
				{ value: '4x6', label: '4×6 in photo print (JPG)' },
				{ value: 'a4', label: 'A4 page to print at home (PDF)' }
			]
		},
		{ id: 'maxKb', label: 'Max file size', type: 'number', default: 0, min: 0, max: 10000, unit: 'KB', advanced: true, help: '0 uses the limit of the photo type, if it has one.' },
		{
			id: 'model',
			label: 'Edge quality',
			type: 'select',
			default: 'fast',
			advanced: true,
			options: [
				{ value: 'fast', label: 'Fast (5 MB model)' },
				{ value: 'best', label: 'Best for hair (large download)' }
			]
		}
	],
	seo: {
		title: 'Passport photo maker — ID photos and print sheets',
		answer:
			'Make a passport-size photo on your device. Choose the dimensions and background, then check the result against the latest notice.',
		steps: [
			'Take or drop a sharp, front-facing photo with your whole head and shoulders in it.',
			'Pick the photo type — India passport, an Indian exam form, US, UK, Schengen, Canada or a custom size.',
			'Press “{tool}”, check the result and download it — plus a print sheet with cut marks if you want prints.'
		],
		limits: [
			'Exam sizes are examples for forms that allow file uploads. If a live photo is required, take it inside the official form instead.',
			'Some countries (such as the UK and Canada) don’t accept digitally edited photos: shoot against a plain light wall and choose “Keep original background”.',
			'Glasses, hats, shadows and open-mouth smiles can still get a photo rejected.'
		],
		faq: [
			{
				q: 'What size is an Indian passport photo?',
				a: '35 × 45 mm on a plain white background, with the face filling about 80% of the photo. Uploads through Indian missions use 630 × 810 px up to 250 KB — the “India passport & visa” type makes exactly that.'
			},
			{
				q: 'Can I print passport photos at home or at a shop?',
				a: 'Yes. Choose a 4×6 in print (8 photos of 35 × 45 mm, ready for any photo shop) or an A4 page, both with cut marks. Print at 100% (actual size).'
			},
			{
				q: 'My exam form needs 20–50 KB — will this fit?',
				a: 'The exam upload example targets this range and may pad a small JPEG without changing its picture. Check the actual size and whether your form permits edits.'
			}
		]
	}
});

export const signature = defineTool({
	id: 'image.signature',
	version: 3,
	title: 'Signature extractor',
	summary: 'Extract ink as a transparent PNG or size a JPG for a form with your own pixel and KB limits.',
	category: 'image',
	keywords: ['signature', 'transparent signature', 'signature png', 'scan signature', 'e-signature', 'remove signature background', 'signature resize', '20kb', '20 kb', 'digital signature image', 'triple signature', 'three signatures', 'signature three times', 'upsc signature'],
	icon: 'signature',
	kind: 'transform',
	accepts: ['image/*'],
	produces: ['image/png', 'image/jpeg'],
	batch: 'map',
	env: 'worker',
	offlineReady: true,
	memoryFactor: 8,
	camera: 'environment',
	next: ['pdf.edit-sign'],
	combine: { when: 'output', equals: 'three-form' },
	params: [
		{
			id: 'ink',
			label: 'Ink colour',
			type: 'select',
			default: 'auto',
			options: [
				{ value: 'auto', label: 'Pen colour, cleaned up' },
				{ value: 'black', label: 'Black' },
				{ value: 'blue', label: 'Blue' },
				{ value: 'custom', label: 'Custom' }
			]
		},
		{ id: 'color', label: 'Colour', type: 'color', default: '#1d3fbf', showIf: { param: 'ink', equals: 'custom' } },
		{
			id: 'output',
			label: 'Save as',
			type: 'select',
			default: 'png',
			options: [
				{ value: 'png', label: 'Transparent PNG (for signing documents)' },
				{ value: 'jpg', label: 'JPG on white' },
				{ value: 'form', label: 'Bank exam form example — 140×60 px JPG, 10–20 KB' },
				{ value: 'custom-form', label: 'Custom form JPG' },
				{ value: 'three-form', label: 'Three signatures in one JPG' }
			]
		},
		{ id: 'formWidth', label: 'Form width', type: 'number', default: 480, min: 16, max: 4000, unit: 'px', showIf: { param: 'output', equals: 'custom-form' } },
		{ id: 'formHeight', label: 'Form height', type: 'number', default: 160, min: 16, max: 4000, unit: 'px', showIf: { param: 'output', equals: 'custom-form' } },
		{ id: 'minKB', label: 'Minimum size', type: 'number', default: 0, min: 0, max: 10000, unit: 'KB', help: '0 for no minimum. Custom output is never padded.', showIf: { param: 'output', equals: 'custom-form' } },
		{ id: 'maxKB', label: 'Maximum size', type: 'number', default: 20, min: 1, max: 10000, unit: 'KB', help: 'Targets 1,000 bytes per KB. Check the result before submitting.', showIf: { param: 'output', equals: 'custom-form' } },
		{ id: 'threeWidth', label: 'Form width', type: 'number', default: 400, min: 16, max: 4000, unit: 'px', help: 'Add three photos in order, or one photo that shows all three. One signature is never repeated.', showIf: { param: 'output', equals: 'three-form' } },
		{ id: 'threeHeight', label: 'Form height', type: 'number', default: 500, min: 16, max: 4000, unit: 'px', showIf: { param: 'output', equals: 'three-form' } },
		{ id: 'threeMinKB', label: 'Minimum size', type: 'number', default: 20, min: 0, max: 10000, unit: 'KB', help: 'These are only starting values. Copy the limits from your own notice.', showIf: { param: 'output', equals: 'three-form' } },
		{ id: 'threeMaxKB', label: 'Maximum size', type: 'number', default: 100, min: 1, max: 10000, unit: 'KB', showIf: { param: 'output', equals: 'three-form' } },
		{ id: 'sensitivity', label: 'Sensitivity', type: 'range', default: 50, min: 1, max: 100, unit: '%', help: 'Raise it for a faint pen; lower it if paper texture shows up.' },
		{ id: 'width', label: 'Max width', type: 'number', default: 0, min: 0, max: 4000, unit: 'px', advanced: true, help: '0 keeps the full resolution.', showIf: { param: 'output', equals: ['png', 'jpg'] } },
		{ id: 'specks', label: 'Remove specks', type: 'boolean', default: true, advanced: true }
	],
	seo: {
		title: 'Signature resizer and extractor — 10 to 20 KB JPG',
		lead: 'Choose “Custom form JPG” for a target like 10–20 KB, or PNG for a transparent background.',
		answer: 'Make a transparent PNG for signing a PDF or set pixel dimensions and a size range, such as 10–20 KB, for a handwritten signature JPG.',
		steps: [
			'Photograph your signature on plain white paper in good light.',
			'Under Save as, choose “Custom form JPG”. Enter the width and height from your notice, then 10 and 20 for a 10–20 KB range.',
			'Check the final bytes and look for missing dots or thin strokes. Raise Sensitivity for faint ink.'
		],
		limits: ['Extraction cleans and may recolour ink. The custom JPG is never padded and may fall below the minimum. Only the fixed bank exam example pads small JPGs.'],
		faq: [
			{ q: 'How do I put the signature on a PDF?', a: 'Save as a transparent PNG, then choose “Fill & sign PDF” in the results. Open the PDF and click where the signature goes.' },
			{ q: 'My form wants three signatures in one image. How do I make it?', a: 'Sign three times with a black pen on plain white paper, one below the other. Under Save as, choose “Three signatures in one JPG”. Add one photo of all three, or three separate photos in order. Enter the pixel and KB limits from your notice. Using one picture more than once is refused, because such forms want each one signed.' },
			{ q: 'Is my signature stored anywhere?', a: 'Processing stays in your browser. The shelf keeps files between visits only if you enable that in Settings.' }
		]
	}
});

export const watermark = defineTool({
	id: 'image.watermark',
	version: 1,
	title: 'Watermark images',
	summary: 'Add text or a logo — in a corner, centred or tiled — to one photo or a hundred.',
	category: 'image',
	keywords: ['watermark', 'add watermark', 'logo on photo', 'copyright', 'protect photos', 'kyc watermark', 'for kyc only', 'stamp text on image'],
	icon: 'stamp',
	kind: 'transform',
	accepts: ['image/*'],
	produces: ['image/jpeg', 'image/png', 'image/webp'],
	batch: 'map',
	env: 'worker',
	offlineReady: true,
	memoryFactor: 6,
	ui: 'watermark',
	params: [
		{
			id: 'type',
			label: 'Watermark',
			type: 'select',
			default: 'text',
			options: [
				{ value: 'text', label: 'Text' },
				{ value: 'logo', label: 'Logo or image' }
			]
		},
		{ id: 'text', label: 'Text', type: 'text', default: '© Your name', showIf: { param: 'type', equals: 'text' } },
		{ id: 'logo', label: 'Logo', type: 'text', default: '', hidden: true },
		{
			id: 'position',
			label: 'Position',
			type: 'select',
			default: 'br',
			options: [
				{ value: 'br', label: 'Bottom right' },
				{ value: 'bl', label: 'Bottom left' },
				{ value: 'b', label: 'Bottom centre' },
				{ value: 'tr', label: 'Top right' },
				{ value: 'tl', label: 'Top left' },
				{ value: 't', label: 'Top centre' },
				{ value: 'c', label: 'Centre' },
				{ value: 'tile', label: 'Tiled across the image' }
			]
		},
		{ id: 'size', label: 'Size', type: 'range', default: 30, min: 5, max: 100, unit: '%' },
		{ id: 'opacity', label: 'Opacity', type: 'range', default: 60, min: 5, max: 100, unit: '%' },
		{ id: 'rotation', label: 'Rotation', type: 'range', default: 0, min: -90, max: 90, unit: '°' },
		{ id: 'color', label: 'Text colour', type: 'color', default: '#ffffff', showIf: { param: 'type', equals: 'text' } },
		{
			id: 'font',
			label: 'Font',
			type: 'select',
			default: 'sans-bold',
			showIf: { param: 'type', equals: 'text' },
			options: [
				{ value: 'sans-bold', label: 'Sans bold' },
				{ value: 'sans', label: 'Sans' },
				{ value: 'serif', label: 'Serif' },
				{ value: 'mono', label: 'Monospace' }
			]
		},
		{ id: 'outline', label: 'Outline for contrast', type: 'boolean', default: true, advanced: true, showIf: { param: 'type', equals: 'text' } },
		{
			id: 'format',
			label: 'Format',
			type: 'select',
			default: 'keep',
			advanced: true,
			options: [
				{ value: 'keep', label: 'Keep format' },
				{ value: 'jpeg', label: 'JPG' },
				{ value: 'png', label: 'PNG' },
				{ value: 'webp', label: 'WebP' }
			]
		}
	],
	seo: {
		title: 'Add a watermark to photos — text or logo, in bulk',
		answer: 'Stamp your name, a copyright line or your logo on photos — or tile “For KYC only” across ID copies — right in your browser.',
		steps: ['Drop one or more images.', 'Type the text or choose a logo, then pick where it goes — the preview updates live.', 'Press “{tool}” to mark every image.'],
		faq: [
			{ q: 'How do I protect copies of my Aadhaar or PAN card?', a: 'Use a tiled text watermark such as “For KYC with XYZ Bank only — 12 Dec”, so a copy can’t be reused elsewhere.' },
			{ q: 'Can I watermark many photos at once?', a: 'Yes — drop them all; the same watermark is placed relative to each photo’s size.' }
		]
	}
});

export const collage = defineTool({
	id: 'image.collage',
	version: 1,
	title: 'Photo collage',
	summary: 'Combine photos side by side, stacked or in a grid — with spacing and background you choose.',
	category: 'image',
	keywords: ['collage', 'combine images', 'merge images', 'merge photos', 'photo grid', 'side by side', 'join images', 'stitch photos', 'photo signature joiner', 'photo and signature merge', 'before after'],
	icon: 'layout-dashboard',
	kind: 'transform',
	accepts: ['image/*'],
	produces: ['image/jpeg', 'image/png', 'image/webp'],
	batch: 'reduce',
	minFiles: 2,
	maxFiles: 50,
	env: 'worker',
	offlineReady: true,
	memoryFactor: 4,
	params: [
		{
			id: 'layout',
			label: 'Layout',
			type: 'select',
			default: 'grid',
			options: [
				{ value: 'grid', label: 'Grid' },
				{ value: 'row', label: 'Side by side' },
				{ value: 'column', label: 'Stacked' }
			]
		},
		{ id: 'columns', label: 'Columns', type: 'number', default: 0, min: 0, max: 12, help: '0 picks a balanced grid.', showIf: { param: 'layout', equals: 'grid' } },
		{
			id: 'fit',
			label: 'Photos',
			type: 'select',
			default: 'fill',
			showIf: { param: 'layout', equals: 'grid' },
			options: [
				{ value: 'fill', label: 'Fill each cell (trims edges)' },
				{ value: 'fit', label: 'Show whole photos' }
			]
		},
		{ id: 'gap', label: 'Spacing', type: 'range', default: 12, min: 0, max: 80, unit: 'px' },
		{ id: 'background', label: 'Background', type: 'color', default: '#ffffff' },
		{ id: 'width', label: 'Width', type: 'number', default: 2000, min: 200, max: 8000, unit: 'px', advanced: true },
		{
			id: 'format',
			label: 'Format',
			type: 'select',
			default: 'jpeg',
			advanced: true,
			options: [
				{ value: 'jpeg', label: 'JPG' },
				{ value: 'png', label: 'PNG' },
				{ value: 'webp', label: 'WebP' }
			]
		}
	],
	seo: {
		title: 'Merge images side by side — photo collage and grid maker',
		answer: 'Put photos side by side, stack them or make a neat grid — free, private and without uploading anything.',
		steps: ['Drop two or more photos and drag them into order.', 'Pick a layout, spacing and background.', 'Press “{tool}” and save the result.']
	}
});

const raster = ['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif', 'image/bmp', 'image/heic', 'image/heif'];

export const toSvg = defineTool({
	id: 'image.to-svg',
	version: 1,
	title: 'Image to SVG',
	summary: 'Trace a PNG, JPG or WebP into real vector shapes that stay sharp at any size.',
	category: 'image',
	keywords: ['png to svg', 'jpg to svg', 'webp to svg', 'vectorize', 'vectorise', 'vectorizer', 'vector converter', 'image tracer', 'trace image', 'raster to vector', 'logo to svg', 'signature to svg', 'cut file'],
	icon: 'pen-tool',
	kind: 'transform',
	accepts: raster,
	produces: ['image/svg+xml'],
	batch: 'map',
	env: 'worker',
	ui: 'image-trace',
	sample: true,
	heavy: true,
	offlineReady: true,
	memoryFactor: 12,
	next: ['image.svg-optimiser'],
	params: [
		{
			id: 'style',
			label: 'Picture type',
			type: 'select',
			default: 'logo',
			options: [
				{ value: 'logo', label: 'Logo or flat colours' },
				{ value: 'lines', label: 'Line art' },
				{ value: 'photo', label: 'Photo' }
			]
		},
		{ id: 'detail', label: 'Detail', type: 'range', default: 50, min: 1, max: 100, unit: '%', help: 'Raise it to keep small or faint parts. Lower it for fewer, smoother shapes.' },
		{ id: 'colours', label: 'Most colours', type: 'number', default: 0, min: 0, max: MAX_COLOURS, help: '0 finds the colours for you.', showIf: { param: 'style', equals: ['logo', 'photo'] } },
		{ id: 'ink', label: 'Line colour', type: 'color', default: '#000000', showIf: { param: 'style', equals: 'lines' } },
		{ id: 'clear', label: 'Leave out the background colour', type: 'boolean', default: false, showIf: { param: 'style', equals: 'logo' } }
	],
	seo: {
		title: 'PNG to SVG converter — trace logos and line art',
		lead: 'Get editable shapes, not a picture inside an SVG file. Add a picture to compare the tracing with the original.',
		answer: 'Turn a PNG, JPG or WebP into an SVG made of real vector paths. Flat logos, icons and line drawings trace best. A photo becomes a poster-style illustration.',
		steps: [
			'Add a picture and choose logo, line art or photo.',
			'Compare the tracing with the original. Adjust Detail or the number of colours.',
			'Press “{tool}” and download the file. Open it in any vector editor to change shapes and colours.'
		],
		limits: [
			'Photos trace poorly. Soft shading and fine texture turn into flat patches, and the SVG is often larger than the photo.',
			'Lettering becomes shapes, not text you can type in. Gradients become bands of flat colour.',
			'Large pictures are scaled down before tracing: to 4 megapixels for logos, 6 for line art and 1 for photos, or half that on phones. The SVG keeps the original dimensions.'
		],
		faq: [
			{ q: 'Is the SVG a real vector?', a: 'Yes. It contains only paths filled with solid colours, so it stays sharp at any size and you can edit each shape. No picture is embedded.' },
			{ q: 'Which picture gives the best result?', a: 'A clean PNG with flat colours, at least a few hundred pixels wide. Small pictures are enlarged along their edges first, but detail that isn’t there can’t be recovered.' },
			{ q: 'How do I trace a pencil drawing or a signature?', a: 'Choose “Line art”. Shadows and yellowed paper drop out, the paper becomes transparent and you can pick the line colour. Raise Detail for faint lines.' }
		]
	}
});

const creator = {
	version: 1,
	category: 'image',
	kind: 'studio',
	produces: ['image/png'],
	batch: 'none',
	env: 'main',
	ui: 'creator',
	offlineReady: true,
	params: []
} satisfies Partial<ToolMeta>;

export const screenshot = defineTool({
	...creator,
	id: 'image.screenshot',
	title: 'Screenshot beautifier',
	summary: 'Frame a screenshot with a colourful background, rounded corners and a shadow, or review private details before sharing.',
	keywords: ['screen shot', 'window frame', 'mockup', 'beautify', 'screenshot editor', 'padding', 'backdrop', 'privacy', 'screenshot privacy review', 'redact screenshot', 'hide personal details', 'cover names', 'email', 'OCR', 'annotate screenshot', 'markup', 'browser frame'],
	icon: 'monitor',
	mode: 'screenshot',
	accepts: raster,
	maxFiles: 1,
	temporary: true,
	seo: {
		title: 'Screenshot beautifier — add a background and a frame',
		answer: 'Paste or drop a screenshot, add a window frame and a custom background, then save a polished PNG without uploading your screen. Private review lets you cover details and annotate a still image without adding it to the shelf.',
		steps: ['Paste a screenshot or choose an image.', 'Choose a frame, padding, corner radius, shadow and background.', 'Fit the canvas to the screenshot or choose a post size, then download the PNG.', 'For private review, add opaque covers by hand or approve individual suggestions, then inspect the reopened PNG before downloading.'],
		limits: ['The whole image fits inside the frame. For batch effects use Pixelate or blur areas.', 'Large frames scale down to fit 4,096 pixels per side and 8 megapixels.', 'Private review accepts still PNG, JPEG and WebP. Optional English OCR needs the cached Text recognition pack and can miss details. Check the entire image.']
	}
});

export const socialCard = defineTool({
	...creator,
	id: 'image.social-card',
	title: 'Social card maker',
	summary: 'Design a post or banner with a headline, colours and an optional photo.',
	keywords: ['social media', 'og image', 'open graph', 'post maker', 'banner', 'thumbnail', 'cover', 'instagram', 'linkedin', 'video thumbnail maker', 'safe areas', 'caption placement', 'vertical thumbnail'],
	icon: 'share-2',
	mode: 'social',
	accepts: raster,
	maxFiles: 1,
	seo: {
		title: 'OG image and social media post maker — save a PNG',
		answer: 'Create a social post or link preview as a PNG with your own headline, a gradient and an optional photo. Choose a 1200 × 630 card, square, portrait, story or banner.',
		steps: ['Choose a size and replace the example text.', 'Pick a look, or paste a photo and adjust the overlay so the text is legible.', 'Check the preview and download the PNG. Nothing is posted for you.'],
		limits: ['Photos are centre-cropped to fill the card. Text wraps and shrinks to fit.', 'Thumbnail sizes and caption placement are presets. Safe area guides are estimates, not part of the PNG.']
	}
});

export const gradient = defineTool({
	...creator,
	version: 2,
	id: 'image.gradient',
	title: 'Gradient generator',
	summary: 'Create a linear, radial or mesh background, copy the CSS and save a matching PNG.',
	keywords: ['css gradient', 'color', 'colour', 'mesh gradient', 'blend', 'background maker', 'wallpaper', 'linear-gradient', 'radial-gradient', 'hex'],
	icon: 'blend',
	mode: 'gradient',
	accepts: [],
	seo: {
		title: 'CSS gradient generator — linear, radial and mesh',
		answer: 'Design linear, radial and mesh gradients with two or three colours, fine-tune the blend, and copy the CSS or download a PNG at your chosen size.',
		steps: ['Choose a starting palette or enter your own HEX colours.', 'Set the angle or radial centre, or position two pools of colour in Mesh.', 'Copy the CSS background declaration or download the PNG.'],
		faq: [{ q: 'Will the CSS match the PNG?', a: 'Use the same width and height for the closest match. CSS recalculates the gradient as the box changes shape.' }]
	}
});

const stillStudio = {
	...creator,
	temporary: true,
	accepts: STILL_IMAGE_TYPES,
	minFiles: 1,
	maxFiles: 1
} satisfies Partial<ToolMeta>;

const design = { ...creator, accepts: [], temporary: true } satisfies Partial<ToolMeta>;

export const svgOptimiser = defineTool({
	...design,
	id: 'image.svg-optimiser',
	title: 'SVG optimiser',
	summary: 'Compact static SVG geometry and compare file sizes and actual rendered pixels.',
	keywords: ['svg optimizer', 'optimise svg', 'optimize svg', 'compress svg', 'minify svg', 'shrink vector', 'reduce svg size', 'svg cleaner'],
	icon: 'spline',
	ui: 'svg-optimiser',
	accepts: ['image/svg+xml'],
	minFiles: 1,
	maxFiles: 1,
	produces: ['image/svg+xml'],
	seo: {
		title: 'SVG optimizer — make an SVG file smaller',
		answer: 'Simplify a supported static SVG without rounding coordinates. Download only when it is smaller and renders the same at the preview size.',
		steps: ['Choose a file or paste standalone SVG text and compare.', 'Check the dimensions, byte counts and rendered previews.', 'Save the smaller SVG if available, or keep the original.'],
		limits: ['UTF-8 up to 512 KB. Use a viewBox or explicit pixel dimensions up to 4,096 per side. Only simple static shapes, paths, groups and solid paints. Not a sanitiser or security tool.']
	}
});

export const paletteBuilder = defineTool({
	...design,
	id: 'image.palette-builder',
	title: 'Palette builder',
	summary: 'Start with one colour, build harmonies and shade ramps, and check contrast before exporting.',
	keywords: ['color palette generator', 'colour palette generator', 'color harmony', 'complementary colors', 'analogous colours', 'triadic', 'tints and shades', 'design tokens', 'swatches', 'ase'],
	icon: 'swatch-book',
	ui: 'palette-builder',
	produces: ['text/css', 'application/json', 'application/octet-stream', 'text/plain'],
	seo: {
		title: 'Color palette generator — harmonies, shades and contrast',
		answer: 'Build a colour system from one HEX seed. Compare a complementary or multi-hue palette, generate lighter and darker shades and check their text contrast.',
		steps: ['Pick a colour, a harmony and shade count.', 'Choose a comparison colour or click a swatch to compare the others against it.', 'Copy or save CSS or JSON, or download ASE or GPL swatches.'],
		limits: ['Hue rotates in HSL. Shade steps use OKLCH lightness, reducing chroma where needed to fit sRGB.']
	}
});

export const pattern = defineTool({
	...design,
	id: 'image.pattern',
	title: 'Pattern and texture designer',
	summary: 'Make repeating dots, stripes or grain. Save one tile as PNG or copy a CSS pattern.',
	keywords: ['seamless pattern generator', 'texture maker', 'pattern maker', 'tileable background', 'css stripes', 'polka dots', 'noise texture', 'grain texture', 'wallpaper', 'repeat tile'],
	icon: 'brick-wall',
	ui: 'pattern',
	produces: ['image/png', 'text/css'],
	seo: {
		title: 'Seamless pattern generator — dots, stripes and grain',
		answer: 'Make a background that repeats across a page. Choose two colours and control tile size, dot diameter, band direction or grain strength.',
		steps: ['Choose dots, stripes or grain.', 'Adjust the colours and size while checking the repeated preview.', 'Download one PNG tile, or copy CSS for stripes and dots.'],
		limits: ['Grain is a seeded bitmap. Anti-aliasing of CSS edges varies by browser.']
	}
});

export const placeholderImage = defineTool({
	...design,
	id: 'image.placeholder',
	title: 'Placeholder image maker',
	summary: 'Download a PNG with its dimensions printed on it, in your own colours and local type.',
	keywords: ['dummy image', 'placeholder generator', 'size label', 'fake photo', 'mockup', 'blank banner', 'sample png', 'custom dimensions'],
	icon: 'file-image',
	ui: 'placeholder-image',
	seo: {
		title: 'Placeholder image generator — PNG in any size',
		answer: 'Create a size-labelled placeholder PNG for mockups at the exact pixel dimensions you enter, without a placeholder URL or font service.',
		steps: ['Choose the width and height in pixels.', 'Add an optional caption and choose type and colours.', 'Check the size label and download the PNG.'],
		limits: ['Up to 4,096 px per side within device pixel limits. Very small images may not fit a readable label.']
	}
});

export const printSize = defineTool({
	...stillStudio,
	id: 'image.print-size',
	title: 'Print size and resolution calculator',
	summary: 'Convert pixels, PPI and print dimensions, then check a photo against a paper size.',
	keywords: ['dpi calculator', 'ppi calculator', 'aspect ratio', 'photo print', 'pixels to inches', 'mm to px', 'cm', 'paper fit', 'a4'],
	icon: 'ruler',
	ui: 'print-size',
	produces: [],
	seo: {
		title: 'Print size & DPI calculator — pixels to cm or inches',
		answer: 'Calculate the print size of an image at a chosen density, the pixels needed for a print, or the effective PPI at a given width.',
		steps: ['Enter dimensions or open one still image.', 'Choose what to calculate and enter the known values.', 'Check the reduced pixel ratio, physical dimensions and largest uncropped fit inside the paper margins.'],
		limits: ['The calculator does not resample images or change embedded DPI tags. Enter the printer margins yourself.'],
		faq: [{ q: 'How do I change the DPI stored in the file?', a: 'Open Resize & crop and choose “Same pixels, change only the DPI” as the preset. It works for JPG and PNG.' }]
	}
});

export const tileSplitter = defineTool({
	...stillStudio,
	id: 'image.tile-splitter',
	title: 'Image tile splitter',
	summary: 'Split a picture into a grid of numbered PNG tiles in a ZIP, with no missing edges.',
	keywords: ['split image', 'cut photo', 'slice image', 'instagram grid', 'divide picture', 'tiles zip', 'split png'],
	icon: 'grid-2x2',
	ui: 'tile-splitter',
	produces: ['application/zip'],
	seo: {
		title: 'Image splitter — cut a picture into a grid of tiles',
		answer: 'Cut a still image into numbered tiles without stretching, empty padding or throwing away any edge pixels.',
		steps: ['Open a JPEG, PNG or WebP.', 'Set columns and rows. Check each tile’s position and size.', 'Download the ZIP in row order, starting at the top left.'],
		limits: ['Up to 256 tiles. The first columns and rows receive any remainder pixels.']
	}
});

export const contactSheet = defineTool({
	...stillStudio,
	id: 'image.contact-sheet',
	title: 'Contact sheet',
	summary: 'Print a numbered, multipage photo index with optional filename labels.',
	keywords: ['photo index', 'proof sheet', 'print thumbnails', 'labelled images', 'labeled photos', 'photos to pdf', 'contact print'],
	icon: 'printer',
	ui: 'contact-sheet',
	maxFiles: 100,
	produces: ['application/pdf'],
	seo: {
		title: 'Contact sheet maker — print photo thumbnails as a PDF',
		answer: 'Make a printable PDF of numbered thumbnails, with filenames if you want them. Extra photos flow onto new pages.',
		steps: ['Choose up to 100 still images and arrange them.', 'Pick a paper size, orientation and grid. Turn off filenames for a numbered proof.', 'Preview each page and download the PDF.'],
		limits: ['500 MB combined. Photos fit without cropping. Transparency prints white. Long labels are shortened.']
	}
});

export const colourKey = defineTool({
	...stillStudio,
	id: 'image.colour-key',
	title: 'Colour-key cutout',
	summary: 'Turn a flat background transparent by colour, check the edges and save a PNG.',
	keywords: ['color key', 'colour key', 'chroma key', 'green screen', 'remove solid color', 'transparent background', 'remove white', 'make color transparent'],
	icon: 'eraser',
	ui: 'colour-key',
	seo: {
		title: 'Make a white or green background transparent — PNG',
		answer: 'Remove a flat colour from a still image without downloading a model. Sample the background and check the transparency against light, dark or an alpha mask.',
		steps: ['Choose a picture and sample a background pixel or enter a HEX colour.', 'Adjust tolerance and soften the edge until the subject looks right.', 'Download the transparent PNG.'],
		limits: ['The key affects similar colours everywhere, including the subject. For complex scenes try Remove background.']
	}
});

export const colourPicker = defineTool({
	...stillStudio,
	accepts: raster,
	id: 'image.colour-picker',
	title: 'Colour picker',
	summary: 'Zoom in on a picture, pick an exact pixel or a small average, and copy HEX, RGB, HSL or OKLCH.',
	keywords: ['color picker', 'color picker from image', 'image color picker', 'eyedropper', 'pick color from photo', 'pixel color', 'hex from image', 'color code finder', 'colour code', 'rgb from image', 'screen color picker', 'oklch'],
	icon: 'pipette',
	ui: 'colour-picker',
	produces: ['text/plain'],
	seo: {
		title: 'Color picker from image — HEX, RGB, HSL and OKLCH',
		lead: 'Open or paste a picture, then click the colour you want. Zoom in to pick a single pixel.',
		answer: 'Pick a colour from any picture in your browser. Zoom in to a single pixel or average a small area, then copy it as HEX, RGB, HSL or OKLCH.',
		steps: ['Open, drop or paste a picture, or start with the sample.', 'Click or tap a colour. Zoom in and use the arrow keys to move one pixel at a time.', 'Copy the format you need. Keep several colours to compare them.'],
		limits: ['Up to 100 megapixels on a computer or 36 on a phone. Animated pictures show their first frame.', 'Picking from anywhere on the screen works in Chrome, Edge and other browsers with an eyedropper, on a computer.', 'Colours are read as sRGB. A wide-gamut photo is converted first, so its strongest colours can differ from other apps.'],
		faq: [
			{ q: 'Why average a small area?', a: 'Photos have noise, so neighbouring pixels differ slightly. A 3 × 3 or 5 × 5 average gives the colour you see. For a logo or screenshot, use a single pixel.' },
			{ q: 'How is this different from the colour palette tool?', a: 'Colour palette from image finds the main colours for you. Here you choose the exact spot.' }
		]
	}
});

export const spriteAtlas = defineTool({
	...stillStudio,
	id: 'image.sprite-atlas',
	title: 'Sprite atlas builder',
	summary: 'Pack local sprites into a transparent PNG with a matching JSON coordinate index.',
	keywords: ['sprite sheet', 'spritesheet', 'sprite packer', 'texture atlas', 'png atlas', 'css sprites', 'game art'],
	icon: 'gamepad-2',
	ui: 'sprite-atlas',
	maxFiles: 64,
	produces: ['application/zip'],
	seo: {
		title: 'Sprite sheet packer — PNG atlas with a JSON index',
		answer: 'Pack your own artwork at original pixel dimensions and get a ZIP with atlas.png and an indexed list of rectangles in atlas.json.',
		steps: ['Add still images in the order you want them indexed.', 'Set a width limit and gap. Review the packed sheet and JSON.', 'Download the ZIP. Each sprite has a zero-based index, filename, x, y, width and height.'],
		limits: ['Up to 64 images and 500 MB combined. No rotation, trimming or resizing. The index includes filenames.']
	}
});

export const textArt = defineTool({
	...stillStudio,
	id: 'image.text-art',
	title: 'Image to text art',
	summary: 'Turn a picture into monospaced ASCII or block art to copy or save as text.',
	keywords: ['ascii art generator', 'image to ascii', 'photo to text art', 'character art', 'text picture', 'unicode blocks'],
	icon: 'type',
	ui: 'text-art',
	produces: ['text/plain'],
	seo: {
		title: 'Image to ASCII art converter — copy or save as text',
		answer: 'Represent brightness with characters, from dark to light. The result is plain text for a monospaced editor, not OCR.',
		steps: ['Open a still image.', 'Choose the character width and palette. Adjust contrast or reverse the shades.', 'Copy the result or download the TXT file.'],
		limits: ['Up to 240 columns and 400 lines. Appearance depends on font proportions and line spacing.']
	}
});

export const photoEditor = defineTool({
	...stillStudio,
	id: 'image.photo-editor',
	title: 'Photo editor',
	summary: 'Adjust light and colour, apply an effect, then write or draw on your photo.',
	keywords: ['image editor', 'edit photo', 'picture editor', 'exposure', 'brightness', 'color', 'saturation', 'warmth', 'filter', 'black and white', 'sepia', 'draw on image', 'add text to photo'],
	icon: 'sliders-horizontal',
	ui: 'photo-editor',
	produces: ['image/png', 'image/jpeg'],
	seo: {
		title: 'Photo editor online — light, colour, effects and text',
		answer: 'Edit a still JPEG, PNG or WebP with exposure, saturation, warmth and effects. Layer labels and drawings over the result without changing your original.',
		steps: ['Open a photo and adjust light and colour.', 'Add text, draw a stroke or place a line with the controls. Undo to step back.', 'Check the preview and save a flattened PNG or JPEG at the original dimensions.'],
		limits: ['The last 60 edits are available to undo. Layers and undo history are not included in the downloaded image.']
	}
});

export const comparison = defineTool({
	...stillStudio,
	id: 'image.compare',
	title: 'Image comparison',
	summary: 'Slide between two pictures and find every changed pixel at the original resolution.',
	keywords: ['compare', 'images', 'compare photos', 'image diff', 'pixel difference', 'before', 'after', 'slider', 'screenshot comparison'],
	icon: 'square-split-horizontal',
	ui: 'image-comparison',
	minFiles: 2,
	maxFiles: 2,
	seo: {
		title: 'Compare two images online — slider and changed pixels',
		answer: 'Compare two images with a before and after slider. Count changed pixels, locate the first difference and save a black and white difference map.',
		steps: ['Choose the before and after images separately, or drop the pair in order.', 'Move the slider with a pointer or arrow keys.', 'Read the full-resolution pixel count and download the difference map as a PNG.'],
		limits: ['Images must have matching dimensions. This compares decoded pixels, not file bytes or metadata.']
	}
});

export const gifFrames = defineTool({
	...stillStudio,
	id: 'image.gif-frames',
	title: 'GIF frame explorer',
	summary: 'Step through an animated GIF, inspect original delays and save full frames as PNGs or a ZIP.',
	keywords: ['animated image frame export', 'animated gif explorer', 'extract gif frames', 'gif splitter', 'split gif', 'gif to png', 'frame viewer', 'disposal', 'transparency', 'gif puzzle'],
	icon: 'file-play',
	ui: 'gif-frames',
	accepts: ['image/gif'],
	produces: ['image/png', 'application/zip'],
	seo: {
		title: 'GIF frame viewer — see, count and save frames',
		answer: 'Inspect an animated GIF without autoplay. Each PNG shows the complete image at that point, including earlier pixels, transparent areas and the effect of frame disposal.',
		steps: ['Open one GIF or try the practice puzzle.', 'Use the slider, step between frames or play once. Check the delay and disposal below the image.', 'Download the current PNG or every numbered PNG in a ZIP.'],
		limits: ['GIF only, up to 12 MB, 120 frames, 4096 px per side and 4 megapixels per frame. The combined limit depends on the device.', 'Text overlays are unsupported. The viewer plays one pass regardless of the loop setting. PNG files do not store playback delays.']
	}
});

export const viewer = defineTool({
	...stillStudio,
	id: 'image.viewer',
	title: 'Local image viewer',
	summary: 'Browse a selection of photos with arrow keys and zoom in without saving a recents list.',
	keywords: ['image viewer', 'photo', 'photo viewer', 'picture viewer', 'open images', 'view photos', 'image gallery', 'zoom', 'jpeg viewer', 'png viewer', 'webp viewer'],
	icon: 'images',
	ui: 'image-viewer',
	maxFiles: 40,
	produces: [],
	seo: {
		title: 'Image viewer online — browse and zoom without uploading',
		answer: 'View a set of local JPEG, PNG or WebP pictures one at a time. Inspect the original pixels, zoom or fit the whole photo without uploading or editing it.',
		steps: ['Select, paste or drop your still images together.', 'Use Previous and Next or the left and right arrow keys. Zoom in and scroll to inspect details.', 'Clear the set when done. No recently viewed list is kept.'],
		limits: ['Up to 40 still images and 500 MB combined. Each file is checked when opened. Use GIF frame explorer for animations.']
	}
});

export const imagesToGif = defineTool({
	...stillStudio,
	id: 'image.to-gif',
	title: 'Images to GIF',
	summary: 'Arrange still images into an animated GIF with a delay for each frame and optional looping.',
	keywords: ['gif maker', 'maker', 'photos to gif', 'png to gif', 'jpg to gif', 'animated gif', 'frame sequence', 'animation', 'slideshow'],
	icon: 'film',
	ui: 'images-to-gif',
	minFiles: 2,
	maxFiles: maxGifFrames,
	produces: ['image/gif'],
	seo: {
		title: 'GIF maker — turn pictures into an animated GIF',
		answer: 'Turn a sequence of JPEG, PNG or WebP stills into an animated GIF. Reorder the frames, set individual delays and choose whether it repeats.',
		steps: ['Choose two or more stills.', 'Move frames earlier or later, adjust delays and set the longest side.', 'Make the GIF, then play it on request or download it.'],
		limits: ['The first image sets the shape. Other images fit inside it without cropping. Padding and transparency are white. Colours are reduced to at most 256 per frame.']
	}
});

export const vision = defineTool({
	...stillStudio,
	id: 'image.colour-vision',
	title: 'Colour-vision preview',
	summary: 'Simulate three types of colour vision deficiency on an image or a set of HEX colours.',
	keywords: ['color blindness simulator', 'colour blindness simulator', 'color blind', 'colourblind', 'colorblind', 'protanopia', 'deuteranopia', 'tritanopia', 'accessible palette', 'colour vision'],
	icon: 'eye',
	ui: 'colour-vision',
	seo: {
		title: 'Color blindness simulator for images and palettes',
		answer: 'Preview a picture or compare labelled palette swatches using protanopia, deuteranopia and tritanopia simulations. Look for places that need more than colour to convey meaning.',
		steps: ['Choose a simulation.', 'Open a still image or enter HEX colours.', 'Compare with the original. Add labels, patterns or shapes where colours are hard to distinguish.'],
		limits: ['The Machado, Oliveira & Fernandes model is an approximation, not a diagnosis or an accessibility guarantee.']
	}
});

export const crop = defineTool({
	id: 'image.crop',
	version: 2,
	title: 'Crop image',
	summary: 'Drag to crop — ratio presets, circle crop, rotate and straighten.',
	category: 'image',
	keywords: ['crop', 'cut out', 'trim', 'circle crop', 'round photo', 'round corners', 'transparent rounded corners', 'percentage', 'profile picture', 'aspect ratio', 'straighten', 'rotate', 'a4', 'passport photo', '16:9'],
	icon: 'crop',
	kind: 'transform',
	accepts: raster,
	produces: outputs,
	batch: 'map',
	env: 'worker',
	ui: 'image-crop',
	offlineReady: true,
	memoryFactor: 8,
	params: [
		{
			id: 'aspect',
			label: 'Aspect ratio',
			type: 'select',
			default: 'free',
			options: [
				{ value: 'free', label: 'Free' },
				{ value: 'original', label: 'Original' },
				{ value: '1:1', label: 'Square 1:1' },
				{ value: '4:5', label: 'Portrait 4:5' },
				{ value: '3:2', label: 'Photo 3:2' },
				{ value: '2:3', label: 'Photo 2:3' },
				{ value: '16:9', label: 'Wide 16:9' },
				{ value: '9:16', label: 'Story 9:16' },
				{ value: 'a4', label: 'A4 portrait' },
				{ value: 'a4-landscape', label: 'A4 landscape' },
				{ value: 'passport', label: 'Passport 35×45 mm' }
			]
		},
		{
			id: 'shape',
			label: 'Shape',
			type: 'select',
			default: 'rect',
			options: [
				{ value: 'rect', label: 'Rectangle' },
				{ value: 'rounded', label: 'Rounded' },
				{ value: 'circle', label: 'Circle' }
			],
			help: 'Circles and rounded crops are saved as transparent PNGs.'
		},
		{ ...corners, default: 12, min: 1, showIf: { param: 'shape', equals: 'rounded' } },
		{
			id: 'turn',
			label: 'Rotate',
			type: 'select',
			default: '0',
			options: [
				{ value: '0', label: '0°' },
				{ value: '90', label: '90°' },
				{ value: '180', label: '180°' },
				{ value: '270', label: '270°' }
			]
		},
		{ id: 'straighten', label: 'Straighten', type: 'range', default: 0, min: -45, max: 45, step: 0.5, unit: '°' },
		{ id: 'flip', label: 'Mirror horizontally', type: 'boolean', default: false, advanced: true },
		{ id: 'box', label: 'Crop area', type: 'text', default: '', advanced: true, help: 'Set by dragging on the image. Empty = the largest centred area. Applies to every image in the batch.' },
		{ id: 'scaleMode', label: 'Resize after crop', type: 'select', default: 'width', options: [{ value: 'width', label: 'Width' }, { value: 'percent', label: 'Percentage' }] },
		{ ...percent, showIf: { param: 'scaleMode', equals: 'percent' } },
		{ id: 'width', label: 'Resize to width', type: 'number', default: 0, min: 0, max: 20000, unit: 'px', advanced: true, showIf: { param: 'scaleMode', equals: 'width' }, help: '0 keeps the cropped size.' },
		{ id: 'format', label: 'Format', type: 'select', default: 'keep', options: formatOptions, advanced: true, showIf: { param: 'shape', equals: 'rect' } },
		{ id: 'quality', label: 'Quality', type: 'range', default: 90, min: 10, max: 100, unit: '%', advanced: true }
	],
	seo: {
		title: 'Crop image online — square, circle or passport ratio',
		answer: 'Crop photos by dragging, snap to 1:1, 4:5, 16:9, A4 or passport ratios, cut a circle with a transparent background, and straighten tilted shots — on your device.',
		steps: ['Drop one or more images.', 'Drag the crop handles (or use the arrow keys) and pick a ratio.', 'Optionally round corners or scale by a percentage of the crop.', 'Press “{tool}” — every image in the batch gets the same crop.'],
		limits: ['Straightening zooms in slightly so no empty corners appear.'],
		faq: [{ q: 'Can I crop a circle for a profile picture?', a: 'Yes. Choose the Circle shape: the corners become transparent and the result is saved as a PNG.' }]
	}
});

export const areas = defineTool({
	id: 'image.areas',
	version: 1,
	title: 'Pixelate or blur areas',
	summary: 'Hide names, numbers and faces by drawing over them — pixelate, blur or black out.',
	category: 'image',
	keywords: ['pixelate', 'blur', 'censor', 'redact image', 'hide', 'black out', 'mosaic', 'anonymize', 'screenshot', 'privacy', 'license plate'],
	icon: 'grid-3x3',
	kind: 'transform',
	accepts: raster,
	produces: outputs,
	batch: 'map',
	env: 'worker',
	ui: 'image-areas',
	offlineReady: true,
	memoryFactor: 10,
	params: [
		{
			id: 'style',
			label: 'Style',
			type: 'select',
			default: 'pixelate',
			guard: ['pixelate', 'solid'],
			options: [
				{ value: 'pixelate', label: 'Pixelate' },
				{ value: 'blur', label: 'Blur' },
				{ value: 'solid', label: 'Solid fill' }
			]
		},
		{ id: 'strength', label: 'Strength', type: 'range', default: 60, min: 10, max: 100, unit: '%', guard: 'up', showIf: { param: 'style', equals: ['pixelate', 'blur'] } },
		{ id: 'color', label: 'Fill colour', type: 'color', default: '#000000', showIf: { param: 'style', equals: 'solid' } },
		{ id: 'areas', label: 'Areas', type: 'text', default: '', advanced: true, help: 'Set by drawing on the image. The same areas apply to every image in the batch.' },
		{ id: 'quality', label: 'Quality', type: 'range', default: 92, min: 10, max: 100, unit: '%', advanced: true }
	],
	seo: {
		title: 'Blur or pixelate part of a photo to hide details',
		answer: 'Draw boxes or paint over anything you want hidden, then pixelate, blur or fill it. The result is flattened into plain pixels, so the original can’t be recovered from the file.',
		steps: ['Drop a screenshot or photo.', 'Drag boxes (or switch to the brush) over anything private.', 'Pick pixelate, blur or solid and press “{tool}”.'],
		limits: ['For text such as card or account numbers use Solid fill — heavy pixelation is safe for faces, but small pixelated text can sometimes be guessed.', 'For a single screenshot, choose private review before adding files to keep it off the shelf.'],
		faq: [{ q: 'Is the hidden part really gone?', a: 'Yes. The image is re-drawn and re-encoded on your device: there are no layers or undo data left in the saved file, and photo metadata is removed too.' }]
	}
});

export const palette = defineTool({
	id: 'image.palette',
	version: 1,
	title: 'Colour palette from image',
	summary: 'Pull the dominant colours from a photo or logo — copy HEX, export CSS, ASE or GPL.',
	category: 'image',
	keywords: ['color palette', 'colour picker', 'dominant colors', 'extract colors', 'hex codes', 'brand colors', 'swatches', 'ase', 'gpl', 'css variables'],
	icon: 'palette',
	kind: 'transform',
	accepts: raster,
	produces: ['image/png', 'text/css', 'application/json', 'text/x-gimp-palette', 'application/octet-stream'],
	batch: 'map',
	env: 'worker',
	ui: 'image-palette',
	offlineReady: true,
	params: [
		{ id: 'count', label: 'Colours', type: 'range', default: 6, min: 2, max: 16 },
		{
			id: 'export',
			label: 'Export',
			type: 'select',
			default: 'all',
			options: [
				{ value: 'all', label: 'Everything' },
				{ value: 'png', label: 'Swatch image (PNG)' },
				{ value: 'css', label: 'CSS variables' },
				{ value: 'json', label: 'JSON' },
				{ value: 'ase', label: 'Adobe swatches (.ase)' },
				{ value: 'gpl', label: 'GIMP / Inkscape (.gpl)' }
			]
		},
		{ id: 'keep', label: 'Also pass the image on', type: 'boolean', default: false, advanced: true, help: 'Useful in recipes, e.g. palette → favicons.' }
	],
	seo: {
		title: 'Color palette from image — HEX codes from a photo',
		answer: 'Find the main colours of any image and copy them as HEX, RGB or HSL — or download CSS variables, JSON, Adobe .ase and GIMP .gpl swatches. Nothing is uploaded.',
		steps: ['Drop a photo, logo or screenshot.', 'Choose how many colours you want and copy any of them.', 'Press “{tool}” to download the palette files.'],
		faq: [{ q: 'How are the colours chosen?', a: 'Pixels are grouped in the perceptual OKLab colour space: the most common colour comes first, then the most distinct colours that still cover a real part of the image, refined with k-means. They are sorted by how much of the image they cover.' }]
	}
});

export const favicon = defineTool({
	id: 'image.favicon',
	version: 2,
	title: 'Favicon generator',
	summary: 'Turn a logo, initials or emoji into favicon.ico, Apple touch and Android icons with a web manifest.',
	category: 'image',
	keywords: ['favicon', 'ico', 'icon', 'icon generator', 'launcher icons', 'monogram', 'emoji icon', 'ios', 'apple touch icon', 'manifest', 'pwa icons', 'maskable', 'website icon', 'png to ico', 'svg to ico'],
	icon: 'app-window',
	ui: 'favicon',
	kind: 'transform',
	accepts: [...raster, 'image/svg+xml'],
	produces: ['application/zip', 'image/x-icon', 'image/png', 'image/svg+xml', 'application/manifest+json', 'text/html'],
	batch: 'map',
	env: 'main',
	offlineReady: true,
	params: [
		{ id: 'name', label: 'App name', type: 'text', default: '', placeholder: 'My website', help: 'Shown when the site is installed (site.webmanifest).' },
		{ id: 'themeColor', label: 'Theme colour', type: 'color', default: '#ffffff' },
		{ id: 'background', label: 'Icon background', type: 'color', default: '#ffffff', help: 'For the Apple and maskable icons, which can’t be transparent.' },
		{ id: 'padding', label: 'Padding', type: 'range', default: 0, min: 0, max: 30, unit: '%' },
		{ id: 'launchers', label: 'Add launcher PNGs', type: 'boolean', default: false, help: 'Android: 48, 72, 96, 144, 192 px. iOS: 120, 152, 167, 180, 1024 px. Solid backgrounds.' },
		{ id: 'transparent', label: 'Keep transparency in browser icons', type: 'boolean', default: true, advanced: true },
		{ id: 'path', label: 'Icon folder on your site', type: 'text', default: '/', advanced: true, placeholder: '/icons/', help: 'Used in the HTML and manifest links.' },
		{
			id: 'output',
			label: 'Output',
			type: 'select',
			default: 'zip',
			advanced: true,
			options: [
				{ value: 'zip', label: 'One ZIP' },
				{ value: 'files', label: 'Separate files' }
			]
		}
	],
	seo: {
		title: 'Favicon generator — ICO, Apple touch and Android icons',
		answer: 'Create every favicon a modern site needs — favicon.ico (16, 32, 48 px), apple-touch-icon, Android 192/512 and maskable icons — plus site.webmanifest and the HTML to paste, from one PNG, JPG or SVG.',
		steps: ['Drop a square logo, or choose initials or emoji and check how your device renders the mark.', 'Set the name, colours and padding. Optionally add launcher PNGs.', 'Generate the icons, unzip into your site and paste the HTML snippet into <head>.'],
		faq: [{ q: 'Which sizes are inside favicon.ico?', a: '16×16, 32×32 and 48×48 pixels — what browsers, Windows and bookmarks use. Larger sizes come as PNG files referenced by the manifest.' }]
	}
});
