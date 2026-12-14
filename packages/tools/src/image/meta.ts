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
	version: 1,
	title: 'Compress image',
	summary: 'Shrink photos to a target size like 100 KB — with a live before/after.',
	category: 'image',
	keywords: ['reduce size', 'kb', 'optimize', 'tinypng', 'smaller', 'jpeg', 'webp'],
	icon: 'minimize-2',
	kind: 'transform',
	accepts: ['image/*'],
	produces: outputs,
	batch: 'map',
	env: 'worker',
	offlineReady: true,
	memoryFactor: 8,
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
		{ id: 'format', label: 'Format', type: 'select', default: 'keep', options: formatOptions },
		{ id: 'maxSide', label: 'Max width/height', type: 'number', default: 0, min: 0, max: 20000, unit: 'px', advanced: true, help: '0 keeps the original size.' },
		{ id: 'background', label: 'Background for JPG', type: 'color', default: '#ffffff', advanced: true }
	],
	seo: {
		answer: 'Compress JPG, PNG, WebP and HEIC photos on your device — choose a quality or a target like “under 100 KB”, with no 5 MB limit.',
		steps: ['Drop one or many images.', 'Pick a quality or a target size.', 'Press Run and compare sizes.'],
		faq: [{ q: 'Do my photos get uploaded?', a: 'No. Compression runs in your browser using WebAssembly encoders (MozJPEG, libwebp, libavif).' }]
	}
});

export const resize = defineTool({
	id: 'image.resize',
	version: 1,
	title: 'Resize & crop',
	summary: 'Resize, crop to a ratio, rotate or flip — with social and passport presets.',
	category: 'image',
	keywords: ['scale', 'crop', 'rotate', 'flip', 'dimensions', 'passport photo', 'instagram', 'thumbnail', 'aspect ratio'],
	icon: 'crop',
	kind: 'transform',
	accepts: ['image/*'],
	produces: outputs,
	batch: 'map',
	env: 'worker',
	offlineReady: true,
	memoryFactor: 8,
	params: [
		{
			id: 'preset',
			label: 'Preset',
			type: 'select',
			default: 'custom',
			options: [
				{ value: 'custom', label: 'Custom size' },
				{ value: 'square-1080', label: 'Square post 1080×1080' },
				{ value: 'portrait-1080', label: 'Portrait post 1080×1350' },
				{ value: 'story-1080', label: 'Story 1080×1920' },
				{ value: 'hd-1920', label: 'Full HD 1920×1080' },
				{ value: 'passport-35x45', label: 'Passport photo 35×45 mm' },
				{ value: 'thumb-320', label: 'Thumbnail 320 px' }
			]
		},
		{
			id: 'fit',
			label: 'Fit',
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
		{ id: 'upscale', label: 'Allow enlarging', type: 'boolean', default: false, advanced: true },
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
		{ id: 'format', label: 'Format', type: 'select', default: 'keep', options: formatOptions, advanced: true },
		{ id: 'quality', label: 'Quality', type: 'range', default: 88, min: 10, max: 100, unit: '%', advanced: true }
	],
	seo: {
		answer: 'Resize to exact pixels, crop to Instagram or passport ratios, rotate and flip — in bulk, on your device.',
		steps: ['Drop images.', 'Pick a preset or type a size, then choose how it should fit.', 'Press Run.']
	}
});

export const convert = defineTool({
	id: 'image.convert',
	version: 1,
	title: 'Convert image',
	summary: 'HEIC to JPG, WebP to PNG, PNG to AVIF and more.',
	category: 'image',
	keywords: ['heic to jpg', 'webp to jpg', 'webp to png', 'png to jpg', 'jpg to png', 'avif', 'iphone photos', 'format'],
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
		answer: 'Convert iPhone HEIC photos to JPG, and switch between JPG, PNG, WebP and AVIF — in bulk, without uploading.',
		steps: ['Drop images (HEIC works too).', 'Choose the format.', 'Press Run and download all as a ZIP.']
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
		answer: 'Turn SVG files into sharp PNGs at the exact width you need. Scripts inside SVGs never run.',
		steps: ['Drop SVG files.', 'Set the output width.', 'Press Run.']
	}
});

export const exif = defineTool({
	id: 'image.exif',
	version: 1,
	title: 'Remove photo metadata',
	summary: 'See and strip GPS location, camera and date data — without recompressing.',
	category: 'image',
	keywords: ['exif', 'gps', 'location', 'metadata', 'privacy', 'strip', 'remove exif', 'scrub'],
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
		answer: 'Remove hidden GPS coordinates, camera details and timestamps from photos before sharing — losslessly, the pixels are not touched.',
		steps: ['Drop photos.', 'Review what metadata they contain.', 'Press Run to save clean copies.'],
		faq: [{ q: 'Does this reduce quality?', a: 'No. Metadata blocks are removed from the file; image data is copied byte-for-byte.' }]
	}
});

export const ocr = defineTool({
	id: 'image.ocr',
	version: 1,
	title: 'Image to text (OCR)',
	summary: 'Copy text out of screenshots, photos and scans.',
	category: 'image',
	keywords: ['ocr', 'extract text', 'screenshot to text', 'photo to text', 'scan', 'read text'],
	icon: 'text-search',
	kind: 'transform',
	accepts: ['image/*'],
	produces: ['text/plain'],
	batch: 'map',
	env: 'main',
	heavy: true,
	packs: ['ocr-eng'],
	params: [{ id: 'lang', label: 'Language', type: 'select', default: 'eng', options: [{ value: 'eng', label: 'English' }] }],
	seo: {
		answer: 'Extract text from screenshots, receipts and photos with on-device OCR — nothing is uploaded, even the first time.',
		steps: ['Drop an image.', 'Press Run.', 'Copy the text or save it as a .txt file.']
	}
});

export const removeBg = defineTool({
	id: 'image.remove-bg',
	version: 1,
	title: 'Remove background',
	summary: 'AI cut-outs for products and portraits — free, private, unlimited.',
	category: 'ai',
	keywords: ['remove.bg', 'background remover', 'cutout', 'transparent', 'product photo', 'remove background', 'ai'],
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
		answer: 'Cut out people and products with an AI model that runs on your device — unlimited, no watermark, nothing uploaded.',
		steps: ['Drop photos.', 'Choose transparent or a solid colour.', 'Press Run (the model downloads once and then works offline).'],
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
			options: [
				{ value: 'blur', label: 'Blur' },
				{ value: 'pixelate', label: 'Pixelate' },
				{ value: 'box', label: 'Solid box' }
			]
		},
		{ id: 'strength', label: 'Strength', type: 'range', default: 70, min: 20, max: 100, unit: '%' },
		{ id: 'sensitivity', label: 'Detection sensitivity', type: 'range', default: 60, min: 20, max: 95, unit: '%', advanced: true },
		{ id: 'boxes', label: 'Extra areas', type: 'text', default: '', advanced: true, help: 'Set by drawing boxes on the image.' }
	],
	seo: {
		answer: 'Detect and blur every face in a photo on your device — ideal for sharing event, street or school photos responsibly.',
		steps: ['Drop photos.', 'Pick blur, pixelate or box.', 'Press Run and check the result.'],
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
		answer: 'Make small or blurry photos 2× or 4× larger with Real-ESRGAN running on your device — it restores sharp edges and removes JPEG blocks, with no upload, watermark or credits.',
		steps: ['Drop photos.', 'Choose 2× or 4×.', 'Press Run — the 5 MB model downloads once, then works offline.'],
		limits: ['Large photos take time — roughly 20–60 seconds per megapixel on a computer, longer on phones.', 'Where detail is truly lost the model invents plausible texture, so check faces and text.'],
		faq: [{ q: 'Is this an AI upscaler like Upscayl or Let’s Enhance?', a: 'Yes — it uses Real-ESRGAN, a well-known open model, but runs it in your browser so your photos never leave your device.' }]
	}
});
