import { phrase, renameFile, ToolError, type RunFn } from '@tiffin/core';
import { createCanvas, ctx2d, decodeImage, encodeImage, encodeToTarget } from '../lib/image';
import { padJpeg } from '../lib/jpeg';
import { compose, hexColour, inkAlpha, inkBounds, inkColour, luminance, paperLevel, removeSpecks } from '../lib/signature';
import { makeFile, num, str, throwIfAborted, u8Part } from '../lib/util';

const MAX_SIDE = 2400;
const INKS: Record<string, string> = { black: '#111827', blue: '#1d3fbf' };
/** Keep the original fixed, padded output for existing recipes. */
const FORM = { w: 140, h: 60, minKb: 10, maxKb: 20 };

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const bitmap = await decodeImage(f, ctx.device);
	throwIfAborted(ctx.signal);
	const k = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
	const W = Math.max(1, Math.round(bitmap.width * k));
	const H = Math.max(1, Math.round(bitmap.height * k));
	const photo = createCanvas(W, H);
	const pg = ctx2d(photo);
	pg.imageSmoothingQuality = 'high';
	pg.drawImage(bitmap, 0, 0, W, H);
	bitmap.close();
	const rgba = pg.getImageData(0, 0, W, H).data;

	ctx.progress(0.3, 'Separating ink from paper');
	const lum = luminance(rgba, W, H);
	const alpha = inkAlpha(lum, paperLevel(lum, W, H), num(params.sensitivity, 50));
	throwIfAborted(ctx.signal);
	if (params.specks !== false) {
		const n = removeSpecks(alpha, W, H, Math.max(8, Math.round(W * H * 0.00002)));
		if (n) ctx.log(phrase(n === 1 ? 'Removed {count} speck.' : 'Removed {count} specks.', { count: n }));
	}
	const box = inkBounds(alpha, W, H);
	if (!box) {
		throw new ToolError(
			"We couldn't find a signature in this photo.",
			'Sign with a dark pen on plain paper and photograph it in good light — or raise the sensitivity.'
		);
	}
	let inked = 0;
	for (let y = box.y; y < box.y + box.h; y++) for (let x = box.x; x < box.x + box.w; x++) if (alpha[y * W + x]! > 127) inked++;
	if (inked / (box.w * box.h) > 0.35) ctx.log("This doesn't look like ink on plain paper, so the result may be noisy — try lowering the sensitivity.");

	const ink = str(params.ink, 'auto');
	const colour = ink === 'auto' ? inkColour(rgba, alpha) : hexColour(ink === 'custom' ? str(params.color, '#1d3fbf') : (INKS[ink] ?? INKS.black!));
	let sig = createCanvas(box.w, box.h);
	ctx2d(sig).putImageData(new ImageData(compose(alpha, W, box, colour), box.w, box.h), 0, 0);

	ctx.progress(0.8, 'Saving');
	const output = str(params.output, 'png');
	if (output === 'form' || output === 'custom-form') {
		const { w, h, minKb, maxKb } = output === 'form' ? FORM : {
			w: num(params.formWidth, 480), h: num(params.formHeight, 160),
			minKb: num(params.minKB), maxKb: num(params.maxKB, 20)
		};
		if (![w, h, minKb, maxKb].every(Number.isInteger) || minKb > maxKb)
			throw new ToolError('Use whole numbers and a minimum no higher than the maximum.');
		const card = createCanvas(w, h);
		const g = ctx2d(card);
		g.fillStyle = '#ffffff';
		g.fillRect(0, 0, w, h);
		const pad = 4;
		const s = Math.min((w - 2 * pad) / box.w, (h - 2 * pad) / box.h);
		const dw = box.w * s;
		const dh = box.h * s;
		g.imageSmoothingQuality = 'high';
		g.drawImage(sig, (w - dw) / 2, (h - dh) / 2, dw, dh);
		const fit = await encodeToTarget(card, 'jpeg', maxKb * 1000, '#ffffff');
		let bytes = new Uint8Array(await fit.blob.arrayBuffer());
		if (output === 'form' && bytes.length < minKb * 1024) bytes = padJpeg(bytes, minKb * 1024);
		ctx.log(phrase('{w}×{h} px, {count} bytes', { w, h, count: bytes.length }));
		return [makeFile(renameFile(f.name, { ext: 'jpg', suffix: 'signature' }), 'image/jpeg', u8Part(bytes))];
	}

	const maxW = num(params.width, 0);
	if (maxW > 0 && box.w > maxW) {
		const small = createCanvas(maxW, (box.h * maxW) / box.w);
		const sg = ctx2d(small);
		sg.imageSmoothingQuality = 'high';
		sg.drawImage(sig, 0, 0, small.width, small.height);
		sig = small;
	}
	ctx.log(phrase('{width}×{height} px, ink rgb({value})', { width: sig.width, height: sig.height, value: colour.join(', ') }));
	if (output === 'jpg') {
		const blob = await encodeImage(sig, 'jpeg', 92, '#ffffff');
		return [makeFile(renameFile(f.name, { ext: 'jpg', suffix: 'signature' }), 'image/jpeg', blob)];
	}
	const blob = await encodeImage(sig, 'png');
	return [makeFile(renameFile(f.name, { ext: 'png', suffix: 'signature' }), 'image/png', blob)];
};
