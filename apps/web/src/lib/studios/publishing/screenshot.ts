import { ToolError } from '@tiffin/core';
import {
	drawScreenshot,
	paintGradient,
	screenshotSize,
	type Frame,
	type Gradient
} from '@tiffin/tools/lib/creator';
import { opaquePngPixels } from '@tiffin/tools/lib/exif';
import { privateOcr } from '@tiffin/tools/lib/ocr';
import { canvasToBlob } from '@tiffin/tools/lib/pdfjs';
import { locateDetails } from '@tiffin/tools/lib/screenshot';
import { bytesOf, makeFile, throwIfAborted, u8Part } from '@tiffin/tools/lib/util';
import { PACK_CACHE } from '#lib/cache-names.js';
import { assetUrl } from '#lib/paths.js';
import { context } from './stills.svelte';

export interface Framing {
	frame: Frame;
	gradient: Gradient;
	size?: { width: number; height: number };
	error: string;
}

async function cachedCore() {
	if (!navigator.serviceWorker?.controller || !('caches' in window)) return;
	const saved = async (name: string) => {
		const url = assetUrl(`/vendor/tesseract/${name}`);
		const hit = await caches.match(url, { cacheName: PACK_CACHE, ignoreVary: true });
		return hit?.ok ? url : undefined;
	};
	if (!(await saved('worker.min.js')) || !(await saved('lang/eng.traineddata'))) return;
	// Settings saves all variants; a previous OCR run saves just the one this device used.
	for (const variant of ['', 'simd-', 'relaxedsimd-']) {
		const path = await saved(`tesseract-core-${variant}lstm.wasm.js`);
		if (path) return path;
	}
}

export async function scanVisible(canvas: HTMLCanvasElement, signal: AbortSignal) {
	const core = await cachedCore();
	throwIfAborted(signal);
	if (!core)
		throw new ToolError(
			'English OCR is not cached or available here. Cover details manually, or save Text recognition (OCR) in Settings before you start.'
		);
	const png = await canvasToBlob(canvas, 'image/png');
	throwIfAborted(signal);
	const lines = await privateOcr(png, assetUrl, core, signal);
	throwIfAborted(signal);
	return locateDetails(lines, canvas);
}

/** The source is already opaque and masked at native resolution. Guides are DOM overlays, not pixels. */
export async function flatten(source: HTMLCanvasElement, framing?: Framing) {
	const target = framing ? document.createElement('canvas') : source;
	try {
		if (framing) {
			if (framing.error) throw new ToolError(framing.error);
			const { width, height } = framing.size ?? screenshotSize(source, framing.frame);
			const g = context(target, width, height);
			g.imageSmoothingQuality = 'high';
			paintGradient(g, framing.gradient);
			drawScreenshot(g, source, framing.frame);
		}
		const { width, height } = target;
		const png = await canvasToBlob(target, 'image/png');
		if (png.type !== 'image/png') throw new ToolError('Could not make a PNG on this device.');
		const pixels = opaquePngPixels(await bytesOf(png));
		const file = makeFile('reviewed-screenshot.png', 'image/png', u8Part(pixels));
		return { file, width, height };
	} finally {
		if (target !== source) target.width = target.height = 0;
	}
}
