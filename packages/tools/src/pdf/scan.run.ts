import { PDFDocument } from '@cantoo/pdf-lib';
import { phrase, ToolError, type RunFn } from '@tiffin/core';
import { createCanvas, ctx2d, decodeImage, encodeImage, resizeTo, toCanvas } from '../lib/image';
import { PDF_MIME, savePdf } from '../lib/pdf';
import { cornerKey, enhance, findQuad, FULL, parseCorners, quadSize, warp, type Enhance, type Quad } from '../lib/scan';
import { bool, makeFile, num, str, throwIfAborted, u8Part } from '../lib/util';

const SIZES: Record<string, [number, number]> = { a4: [595.28, 841.89], letter: [612, 792] };
/** Longest side of a flattened page (≈ A4 at 210 dpi). */
const MAX_SIDE = 2480;
const MODES: Enhance[] = ['color', 'gray', 'bw', 'none'];

export const run: RunFn = async (files, params, ctx) => {
	const doc = await PDFDocument.create({ updateMetadata: false });
	const saved = parseCorners(str(params.corners));
	const mode = MODES.find((m) => m === str(params.enhance, 'color')) ?? 'color';
	const pageSize = str(params.pageSize, 'a4');
	const detect = bool(params.detect);
	for (let i = 0; i < files.length; i++) {
		throwIfAborted(ctx.signal);
		const f = files[i]!;
		ctx.progress(i / files.length, phrase('Scanning {name}', { name: f.name }));
		const bitmap = await decodeImage(f, ctx.device);
		let quad: Quad | null = saved[cornerKey(f)] ?? null;
		if (!quad && detect) {
			const s = Math.min(1, 480 / Math.max(bitmap.width, bitmap.height));
			const small = resizeTo(bitmap, Math.max(1, Math.round(bitmap.width * s)), Math.max(1, Math.round(bitmap.height * s)));
			quad = findQuad(ctx2d(small).getImageData(0, 0, small.width, small.height).data, small.width, small.height);
		}
		const found = !!quad && quad !== FULL;
		quad ??= FULL;
		const full = toCanvas(bitmap);
		bitmap.close();
		const src = ctx2d(full).getImageData(0, 0, full.width, full.height);
		const corners = quad.map(([x, y]) => [x * full.width, y * full.height]) as Quad;
		const size = quadSize(corners);
		const scale = Math.min(1, MAX_SIDE / Math.max(size.width, size.height));
		const w = Math.max(1, Math.round(size.width * scale));
		const h = Math.max(1, Math.round(size.height * scale));
		const data = warp(src, corners, w, h);
		throwIfAborted(ctx.signal);
		enhance(data, w, h, mode);
		const out = createCanvas(w, h);
		ctx2d(out).putImageData(new ImageData(data, w, h), 0, 0);
		const bytes = new Uint8Array(await (mode === 'bw' ? await out.convertToBlob({ type: 'image/png' }) : await encodeImage(out, 'jpeg', num(params.quality, 82))).arrayBuffer());
		const image = mode === 'bw' ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
		if (pageSize === 'fit') {
			// 200 dpi keeps a phone-photo page close to its real size.
			const pw = (w * 72) / 200;
			const ph = (h * 72) / 200;
			doc.addPage([pw, ph]).drawImage(image, { x: 0, y: 0, width: pw, height: ph });
		} else {
			const [sw, sh] = SIZES[pageSize] ?? SIZES.a4!;
			const [pw, ph] = w > h ? [sh, sw] : [sw, sh];
			const fit = Math.min(pw / w, ph / h);
			doc.addPage([pw, ph]).drawImage(image, { x: (pw - w * fit) / 2, y: (ph - h * fit) / 2, width: w * fit, height: h * fit });
		}
		ctx.log(
			phrase('{name}: {value} ({w}×{h})', {
				name: f.name,
				value: found ? phrase('page found and straightened') : phrase('used the whole photo'),
				w,
				h
			})
		);
	}
	if (!doc.getPageCount()) throw new ToolError('No photos to scan.');
	let name = str(params.name, 'scan.pdf').trim() || 'scan.pdf';
	if (!/\.pdf$/i.test(name)) name += '.pdf';
	return [makeFile(name, PDF_MIME, u8Part(await savePdf(doc)))];
};
