import { phrase, baseName, ToolError, type Params, type RunContext, type RunFn, type TFile } from '@tiffin/core';
import { zipSync, type Zippable } from 'fflate';
import { encodeIco, faviconHtml, placeArtwork, webManifest } from '../lib/favicon';
import { createCanvas, ctx2d, decodeImage, resizeTo } from '../lib/image';
import { bool, bytesOf, makeFile, num, str, throwIfAborted, u8Part } from '../lib/util';

type Art = { source: HTMLImageElement | ImageBitmap | HTMLCanvasElement; width: number; height: number; vector: boolean };

/** SVGs render through <img> (scripts never run there) so every size is drawn crisp from vectors. */
async function loadSvg(file: TFile): Promise<{ art: Art; cleanup: () => void }> {
	const url = URL.createObjectURL(new Blob([await file.blob.arrayBuffer()], { type: 'image/svg+xml' }));
	const img = new Image();
	img.src = url;
	try {
		await img.decode();
	} catch {
		URL.revokeObjectURL(url);
		throw new ToolError(phrase("Couldn't render “{name}”.", { name: file.name }), 'The SVG may be invalid.');
	}
	const w = img.naturalWidth || 512;
	const h = img.naturalHeight || 512;
	return { art: { source: img, width: w, height: h, vector: true }, cleanup: () => URL.revokeObjectURL(url) };
}

function icon(art: Art, size: number, padding: number, fill: string | null): OffscreenCanvas {
	const canvas = createCanvas(size, size);
	const g = ctx2d(canvas);
	if (fill) {
		g.fillStyle = fill;
		g.fillRect(0, 0, size, size);
	}
	const at = placeArtwork(art.width, art.height, size, padding);
	g.imageSmoothingQuality = 'high';
	if (art.vector) g.drawImage(art.source, at.x, at.y, at.w, at.h);
	else {
		// Halving steps keep tiny sizes (16 px) sharp instead of aliased.
		const scaled = resizeTo(art.source, Math.max(1, Math.round(at.w)), Math.max(1, Math.round(at.h)));
		g.drawImage(scaled, Math.round(at.x), Math.round(at.y));
	}
	return canvas;
}

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const svg = f.type === 'image/svg+xml';
	let art: Art;
	let cleanup = () => {};
	if (svg) ({ art, cleanup } = await loadSvg(f));
	else {
		const bitmap = await decodeImage(f, ctx.device);
		art = { source: bitmap, width: bitmap.width, height: bitmap.height, vector: false };
		cleanup = () => bitmap.close();
	}
	try {
		if (!svg && Math.min(art.width, art.height) < 64) ctx.log(
			phrase(
				'{name} is only {width}×{height} — larger icons will look soft. A 512 px or SVG logo works best.',
				{ name: f.name, width: art.width, height: art.height }
			)
		);
		ctx.progress(0.2, 'Drawing icons');
		return await faviconSet(art, params, ctx, f);
	} finally {
		cleanup();
	}
};

export async function faviconSet(art: Art, params: Params, ctx: Pick<RunContext, 'signal'> & Partial<Pick<RunContext, 'log' | 'progress'>>, file?: TFile) {
	const padding = Math.max(0, Math.min(30, num(params.padding, 0))) / 100;
	const background = str(params.background, '#ffffff');
	const themeColor = str(params.themeColor, '#ffffff');
	const pageFill = params.transparent === undefined || bool(params.transparent) ? null : background;
	const path = str(params.path, '/');
	const svg = file?.type === 'image/svg+xml';
	async function png(size: number, fill = pageFill, minPad = 0) {
		throwIfAborted(ctx.signal);
		const canvas = icon(art, size, Math.max(padding, minPad), fill);
		try {
			return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
		} finally {
			canvas.width = canvas.height = 0;
		}
	}
	const ico = encodeIco(await Promise.all([16, 32, 48].map(async (s) => ({ width: s, height: s, png: await png(s) }))));
	const entries: [string, Uint8Array][] = [
		['favicon.ico', ico],
		['apple-touch-icon.png', await png(180, background, 0.06)],
		['icon-192.png', await png(192)],
		['icon-512.png', await png(512)],
		// Maskable icons get cropped to a circle or squircle: keep the logo inside the safe zone.
		['icon-maskable-512.png', await png(512, background, 0.2)]
	];
	if (bool(params.launchers)) {
		for (const size of [48, 72, 96, 144, 192])
			entries.push([`android-${size}.png`, await png(size, background)]);
		for (const size of [120, 152, 167, 180, 1024])
			entries.push([`ios-${size}.png`, await png(size, background, 0.06)]);
	}
	if (svg) entries.push(['favicon.svg', await bytesOf(file)]);
	const enc = new TextEncoder();
	entries.push(['site.webmanifest', enc.encode(webManifest({ name: str(params.name), themeColor, backgroundColor: background, path }))]);
	entries.push(['favicon-snippet.html', enc.encode(faviconHtml({ path, svg, themeColor }))]);
	throwIfAborted(ctx.signal);
	ctx.progress?.(0.9, 'Packing');
	const type = (name: string) =>
		name.endsWith('.ico') ? 'image/x-icon' : name.endsWith('.png') ? 'image/png' : name.endsWith('.svg') ? 'image/svg+xml' : name.endsWith('.html') ? 'text/html' : 'application/manifest+json';
	if (file) ctx.log?.(phrase('{name}: {count} icon files', { name: file.name, count: entries.length }));
	if (str(params.output, 'zip') === 'files') return entries.map(([name, data]) => makeFile(name, type(name), u8Part(data)));
	const tree: Zippable = {};
	for (const [name, data] of entries) tree[name] = [data, { level: /\.(png|ico)$/.test(name) ? 0 : 6 }];
	return [makeFile(`${baseName(file?.name || 'site') || 'site'}-favicons.zip`, 'application/zip', u8Part(zipSync(tree)))];
}
