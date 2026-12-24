import { phrase, renameFile, ToolError, type Params, type RunContext, type RunFn, type TFile } from '@tiffin/core';
import { createCanvas, ctx2d, decodeImage, encodeImage, encodeToRange, encodeToTarget, resizeTo } from '../lib/image';
import { padJpeg } from '../lib/jpeg';
import {
	compose,
	hexColour,
	inkAlpha,
	inkBounds,
	inkColour,
	likeness,
	luminance,
	paperLevel,
	removeSpecks,
	stackedSignatures,
	stackLayout,
	type Mark
} from '../lib/signature';
import { makeFile, num, str, throwIfAborted, u8Part } from '../lib/util';

const MAX_SIDE = 2400;
const INKS: Record<string, string> = { black: '#111827', blue: '#1d3fbf' };
/** Keep the original fixed, padded output for existing recipes. */
const FORM = { w: 140, h: 60, minKb: 10, maxKb: 20 };

/** Copies of one signature match this closely, at any size. Signing again doesn't, however steady the hand. */
const SAME = 0.965;

interface Ink extends Mark {
	h: number;
	colour: [number, number, number];
}

/** Find the ink in one photo: how much covers each pixel, where it is, and its colour. */
async function readInk(f: TFile, params: Params, ctx: RunContext): Promise<Ink> {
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
	return { alpha, w: W, h: H, box, colour };
}

function cutOut({ alpha, w, box, colour }: Omit<Ink, 'h'>): OffscreenCanvas {
	const sig = createCanvas(box.w, box.h);
	ctx2d(sig).putImageData(new ImageData(compose(alpha, w, box, colour), box.w, box.h), 0, 0);
	return sig;
}

function whiteCard(w: number, h: number): OffscreenCanvas {
	const card = createCanvas(w, h);
	const g = ctx2d(card);
	g.fillStyle = '#ffffff';
	g.fillRect(0, 0, w, h);
	g.imageSmoothingQuality = 'high';
	return card;
}

function checkForm(sizes: number[], minKb: number, maxKb: number) {
	if (![...sizes, minKb, maxKb].every(Number.isInteger) || minKb > maxKb)
		throw new ToolError('Use whole numbers and a minimum no higher than the maximum.');
}

/** Three signatures, each of them signed, one below the other on one form image. */
async function threeSignatures(files: TFile[], params: Params, ctx: RunContext): Promise<TFile[]> {
	const [w, h, minKb, maxKb] = [num(params.threeWidth, 400), num(params.threeHeight, 500), num(params.threeMinKB, 20), num(params.threeMaxKB, 100)];
	checkForm([w, h], minKb, maxKb);
	if (minKb * 1024 > maxKb * 1000) throw new ToolError('Leave more room between the minimum and the maximum.');
	if (files.length !== 1 && files.length !== 3)
		throw new ToolError(
			phrase('Add three photos, or one photo that shows all three signatures. You added {count}.', { count: files.length }),
			'A form that asks for three wants each one signed, so one signature is never repeated for you.'
		);
	const photos: Ink[] = [];
	for (const [i, f] of files.entries()) {
		ctx.progress((0.8 * i) / files.length, 'Separating ink from paper');
		photos.push(await readInk(f, params, ctx));
	}
	const signatures: Omit<Ink, 'h'>[] = [...photos];
	if (files.length === 1) {
		const photo = photos[0]!;
		const rows = stackedSignatures(photo.alpha, photo.w, photo.h);
		if (!rows)
			throw new ToolError(
				'We couldn’t see three separate signatures in this photo.',
				'Sign three times, one below the other, about the same size and with clear gaps. Hold the camera straight above the page. Or add three photos, one of each signature.'
			);
		signatures.splice(0, 1, ...rows.map((box) => ({ ...photo, box })));
	}
	for (const [a, b] of [[0, 1], [0, 2], [1, 2]] as const)
		if (likeness(signatures[a]!, signatures[b]!) > SAME)
			throw new ToolError(
				phrase('Signatures {a} and {b} are copies of the same one.', { a: a + 1, b: b + 1 }),
				'A form that asks for three wants each one signed. Sign again and take a new photo of each.'
			);
	throwIfAborted(ctx.signal);

	ctx.progress(0.8, 'Saving');
	const card = whiteCard(w, h);
	// From one photo, keep how large the three are beside each other. Three photos have no common scale.
	stackLayout(signatures.map((s) => s.box), w, h, files.length === 1).forEach((place, i) => {
		const sig = resizeTo(cutOut(signatures[i]!), Math.max(1, Math.round(place.w)), Math.max(1, Math.round(place.h)));
		ctx2d(card).drawImage(sig, Math.round(place.x), Math.round(place.y));
	});
	const { blob, quality } = await encodeToRange(card, 'jpeg', minKb * 1024, maxKb * 1000, '#ffffff');
	ctx.log(phrase('Three signatures, top to bottom. {w}×{h} px, {count} bytes. Check that each one is complete.', { w, h, count: blob.size }));
	if (blob.size < minKb * 1024)
		ctx.log(
			quality < 100
				? phrase('This is below {min} KB, and a higher quality would go over {max} KB. Allow a wider range.', { min: minKb, max: maxKb })
				: phrase('This is below {min} KB even at full quality. Use a larger form width and height if your form allows it.', { min: minKb })
		);
	return [makeFile('signature.jpg', 'image/jpeg', blob)];
}

export const run: RunFn = async (files, params, ctx) => {
	const output = str(params.output, 'png');
	if (output === 'three-form') return threeSignatures(files, params, ctx);
	const f = files[0]!;
	ctx.progress(0.3, 'Separating ink from paper');
	const ink = await readInk(f, params, ctx);
	const { box, colour } = ink;
	let sig = cutOut(ink);

	ctx.progress(0.8, 'Saving');
	if (output === 'form' || output === 'custom-form') {
		const { w, h, minKb, maxKb } = output === 'form' ? FORM : {
			w: num(params.formWidth, 480), h: num(params.formHeight, 160),
			minKb: num(params.minKB), maxKb: num(params.maxKB, 20)
		};
		checkForm([w, h], minKb, maxKb);
		const card = whiteCard(w, h);
		const pad = 4;
		const s = Math.min((w - 2 * pad) / box.w, (h - 2 * pad) / box.h);
		const dw = box.w * s;
		const dh = box.h * s;
		ctx2d(card).drawImage(sig, (w - dw) / 2, (h - dh) / 2, dw, dh);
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
