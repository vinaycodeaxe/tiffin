import { phrase, renameFile, type RunFn } from '@tiffin/core';
import { createCanvas, ctx2d, decodeImage, encodeImage, FORMAT_EXT, FORMAT_MIME, keepFormat, toCanvas } from '../lib/image';
import { thresholdFor, type FaceBox } from '../lib/faces';
import { detectFaces } from '../lib/face-detect';
import { makeFile, num, str, throwIfAborted } from '../lib/util';


function parseBoxes(json: string): FaceBox[] {
	try {
		const arr = JSON.parse(json || '[]') as unknown;
		return Array.isArray(arr)
			? arr.filter((b): b is FaceBox => !!b && ['x', 'y', 'w', 'h'].every((k) => typeof (b as Record<string, unknown>)[k] === 'number')).map((b) => ({ ...b, score: 1 }))
			: [];
	} catch {
		return [];
	}
}

/** Blur a region by repeated down/up-scaling (works without ctx.filter, which Safari lacks). */
function blurRegion(src: OffscreenCanvas, x: number, y: number, w: number, h: number, strength: number, pixelate: boolean): OffscreenCanvas {
	const factor = pixelate ? Math.max(4, Math.round((Math.max(w, h) / 6) * (strength / 100))) : Math.max(2, Math.round(Math.max(w, h) / (12 - strength / 12)));
	const sw = Math.max(1, Math.round(w / factor));
	const sh = Math.max(1, Math.round(h / factor));
	const tiny = createCanvas(sw, sh);
	const tg = ctx2d(tiny);
	tg.imageSmoothingEnabled = true;
	tg.imageSmoothingQuality = 'high';
	tg.drawImage(src, x, y, w, h, 0, 0, sw, sh);
	const out = createCanvas(w, h);
	const og = ctx2d(out);
	if (pixelate) {
		og.imageSmoothingEnabled = false;
		og.drawImage(tiny, 0, 0, w, h);
		return out;
	}
	// Two smooth passes give a soft, even blur.
	const mid = createCanvas(Math.max(1, sw * 2), Math.max(1, sh * 2));
	const mg = ctx2d(mid);
	mg.imageSmoothingQuality = 'high';
	mg.drawImage(tiny, 0, 0, mid.width, mid.height);
	og.imageSmoothingQuality = 'high';
	og.drawImage(mid, 0, 0, w, h);
	return out;
}

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const bitmap = await decodeImage(f, ctx.device);
	const W = bitmap.width;
	const H = bitmap.height;
	throwIfAborted(ctx.signal);
	ctx.progress(0.6, 'Looking for faces');
	const detected = await detectFaces(bitmap, ctx, thresholdFor(num(params.sensitivity, 60)));
	throwIfAborted(ctx.signal);
	const boxes = [...detected, ...parseBoxes(str(params.boxes))];

	const canvas = toCanvas(bitmap);
	bitmap.close();
	const g = ctx2d(canvas);
	const style = str(params.style, 'blur');
	const strength = num(params.strength, 70);
	for (const b of boxes) {
		// Grow the box a little to cover hairline and chin.
		const gx = Math.max(0, Math.round(b.x - b.w * 0.12));
		const gy = Math.max(0, Math.round(b.y - b.h * 0.18));
		const gw = Math.min(W - gx, Math.round(b.w * 1.24));
		const gh = Math.min(H - gy, Math.round(b.h * 1.32));
		if (gw < 2 || gh < 2) continue;
		g.save();
		if (b.score < 1) {
			g.beginPath();
			g.ellipse(gx + gw / 2, gy + gh / 2, gw / 2, gh / 2, 0, 0, Math.PI * 2);
			g.clip();
		}
		if (style === 'box') {
			g.fillStyle = '#000';
			g.fillRect(gx, gy, gw, gh);
		} else {
			g.drawImage(blurRegion(canvas, gx, gy, gw, gh, strength, style === 'pixelate'), gx, gy);
		}
		g.restore();
	}
	const format = keepFormat(f.type, false);
	const blob = await encodeImage(canvas, format, 90);
	ctx.log(
		phrase('{name}: {count} face(s) found{value}', {
			name: f.name,
			count: detected.length,
			value: boxes.length > detected.length ? phrase(', {value} extra area(s)', { value: boxes.length - detected.length }) : ''
		})
	);
	return [makeFile(renameFile(f.name, { ext: FORMAT_EXT[format], suffix: 'blurred' }), FORMAT_MIME[format], blob)];
};
