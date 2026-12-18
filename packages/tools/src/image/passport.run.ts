import { PDFDocument, rgb, StandardFonts } from '@cantoo/pdf-lib';
import { phrase, renameFile, ToolError, type RunFn } from '@tiffin/core';
import type { FaceBox } from '../lib/faces';
import { detectFaces } from '../lib/face-detect';
import { createCanvas, ctx2d, decodeImage, encodeImage, encodeToTarget } from '../lib/image';
import { applyMask, subjectMask, tightenMask } from '../lib/matting';
import {
	BACKGROUNDS,
	customSpec,
	cutMarks,
	estimateCrown,
	faceLandmarks,
	PHOTO_SPECS,
	placeFace,
	printSize,
	sheetLayout,
	SHEETS,
	uncoveredEdges,
	type Placement,
	type PhotoBackground,
	type PhotoSpec
} from '../lib/passport';
import { padJpeg, setJpegDpi } from '../lib/jpeg';
import { PDF_MIME, savePdf } from '../lib/pdf';
import { makeFile, num, str, throwIfAborted, u8Part } from '../lib/util';

const MAX_SIDE = 3000;
const PRINT_DPI = 300;
const MM = 25.4;

function resolveSpec(params: Record<string, unknown>): PhotoSpec {
	const id = str(params.preset, 'in-passport');
	if (id === 'custom') return customSpec(num(params.width, 600), num(params.height, 600), num(params.head, 75));
	return PHOTO_SPECS.find((s) => s.id === id) ?? PHOTO_SPECS[0]!;
}

/** Top of the subject (hair) above the face, from the matting mask. */
function hairTop(mask: OffscreenCanvas, face: FaceBox, W: number, H: number): number | undefined {
	const M = mask.width;
	const N = mask.height;
	const a = ctx2d(mask).getImageData(0, 0, M, N).data;
	const x0 = Math.max(0, Math.floor(((face.x + face.w * 0.3) / W) * M));
	const x1 = Math.min(M - 1, Math.ceil(((face.x + face.w * 0.7) / W) * M));
	const last = Math.min(N - 1, Math.floor(((face.y + face.h * 0.4) / H) * N));
	const need = Math.max(1, (x1 - x0 + 1) * 0.15);
	for (let r = 0; r <= last; r++) {
		let on = 0;
		for (let x = x0; x <= x1; x++) if (a[(r * M + x) * 4 + 3]! > 127) on++;
		// Subject touching the top edge: the head is probably cut off, so the mask can't tell.
		if (on >= need) return r === 0 ? undefined : ((r + 0.5) / N) * H;
	}
	return undefined;
}

function render(source: OffscreenCanvas, place: Placement, w: number, h: number, colour: string): OffscreenCanvas {
	// Step down large reductions in halves so fine detail doesn't alias (Safari's smoothing is basic).
	let src = source;
	let p = place;
	while (p.scale < 0.5 && src.width > 64 && src.height > 64) {
		const half = createCanvas(src.width / 2, src.height / 2);
		const hg = ctx2d(half);
		hg.imageSmoothingQuality = 'high';
		hg.drawImage(src, 0, 0, half.width, half.height);
		const fx = half.width / src.width;
		const fy = half.height / src.height;
		p = { ...p, scale: p.scale / fx, eye: [p.eye[0] * fx, p.eye[1] * fy] };
		src = half;
	}
	const out = createCanvas(w, h);
	const g = ctx2d(out);
	g.fillStyle = colour;
	g.fillRect(0, 0, w, h);
	g.imageSmoothingQuality = 'high';
	g.translate(p.at[0], p.at[1]);
	g.rotate(p.rotate);
	g.scale(p.scale, p.scale);
	g.translate(-p.eye[0], -p.eye[1]);
	g.drawImage(src, 0, 0);
	return out;
}

async function jpegBytes(canvas: OffscreenCanvas, quality: number, colour: string): Promise<Uint8Array<ArrayBuffer>> {
	return new Uint8Array(await (await encodeImage(canvas, 'jpeg', quality, colour)).arrayBuffer());
}

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const spec = resolveSpec(params);
	const bgChoice = str(params.background, 'auto');
	const keep = bgChoice === 'keep';
	const colour = BACKGROUNDS[(bgChoice === 'auto' || keep ? spec.bg : bgChoice) as PhotoBackground] ?? '#ffffff';

	const bitmap = await decodeImage(f, ctx.device);
	throwIfAborted(ctx.signal);
	const k = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
	const W = Math.round(bitmap.width * k);
	const H = Math.round(bitmap.height * k);
	const photo = createCanvas(W, H);
	const pg = ctx2d(photo);
	pg.imageSmoothingQuality = 'high';
	pg.drawImage(bitmap, 0, 0, W, H);
	bitmap.close();

	ctx.progress(0.2, 'Finding your face');
	const faces = await detectFaces(photo, ctx, 0.6);
	throwIfAborted(ctx.signal);
	if (!faces.length) {
		throw new ToolError("We couldn't find a face in this photo.", 'Use a clear, front-facing photo in good light, with your whole head in the picture.');
	}
	const face = faces.reduce((a, b) => (b.w * b.h > a.w * a.h ? b : a));
	if (faces.length > 1) ctx.log(phrase('Found {count} faces — using the largest.', { count: faces.length }));
	const marks = faceLandmarks(face, face.landmarks);

	let subject = photo;
	let hair: number | undefined;
	if (!keep) {
		ctx.progress(0.45, 'Replacing the background');
		const mask = await subjectMask(photo, ctx, str(params.model, 'fast') === 'best' ? 'best' : 'fast');
		throwIfAborted(ctx.signal);
		hair = hairTop(mask, face, W, H);
		tightenMask(mask);
		subject = createCanvas(W, H);
		ctx2d(subject).drawImage(photo, 0, 0);
		applyMask(subject, mask);
	}
	const crown = estimateCrown(marks.eye[1], marks.chin, hair);
	if (Math.abs(marks.roll) > 0.02) ctx.log(
		phrase('Straightened a {value}° head tilt.', {
			value: Math.abs((marks.roll * 180) / Math.PI).toFixed(1)
		})
	);

	ctx.progress(0.8, 'Framing the photo');
	const place = placeFace(marks, crown, spec);
	const gaps = uncoveredEdges(place, W, H, spec.w, spec.h);
	if (gaps.top) ctx.log('Tip: leave space above your head — part of the top was filled with the background colour.');
	if (gaps.bottom) ctx.log('Tip: include your shoulders — the bottom of the photo was filled with the background colour.');
	if (gaps.sides) ctx.log('Tip: stand further from the camera so the photo is wide enough.');
	const out = render(subject, place, spec.w, spec.h, colour);

	const maxKb = num(params.maxKb, 0) || spec.maxKb || 0;
	// Count a maximum as 1000-byte KB and a minimum as 1024-byte KB so either reading passes.
	let bytes: Uint8Array<ArrayBuffer>;
	if (maxKb) {
		const fit = await encodeToTarget(out, 'jpeg', maxKb * 1000, colour);
		bytes = new Uint8Array(await fit.blob.arrayBuffer());
		if (!fit.fits) ctx.log(phrase("Couldn't get the photo under {maxKb} KB — try a smaller pixel size.", { maxKb }));
	} else {
		bytes = await jpegBytes(out, 92, colour);
	}
	const mm = printSize(spec);
	bytes = setJpegDpi(bytes, spec.w / (mm[0] / MM));
	const minKb = spec.minKb ?? 0;
	if (minKb && bytes.length < minKb * 1024) {
		bytes = padJpeg(bytes, minKb * 1024);
		ctx.log(phrase("Padded the file to {minKb} KB to meet the form's minimum size (the image is unchanged).", { minKb }));
	}
	ctx.log(phrase('{w}×{h} px, {value} KB', { w: spec.w, h: spec.h, value: (bytes.length / 1024).toFixed(1) }));
	const results = [makeFile(renameFile(f.name, { ext: 'jpg', suffix: 'passport-photo' }), 'image/jpeg', u8Part(bytes))];

	const sheet = str(params.sheet, 'none');
	if (sheet === '4x6' || sheet === 'a4') {
		ctx.progress(0.9, 'Laying out the print sheet');
		const pw = Math.round((mm[0] / MM) * PRINT_DPI);
		const ph = Math.round((mm[1] / MM) * PRINT_DPI);
		const printed = render(subject, placeFace(marks, crown, { ...spec, w: pw, h: ph }), pw, ph, colour);
		const layout = sheetLayout(SHEETS[sheet], mm);
		if (!layout.cells.length) throw new ToolError(
			phrase("This photo size doesn't fit on a {value} sheet.", { value: phrase(SHEETS[sheet].label) })
		);
		const cuts = cutMarks(layout, mm);
		if (sheet === '4x6') {
			const px = PRINT_DPI / MM;
			const page = createCanvas(layout.w * px, layout.h * px);
			const g = ctx2d(page);
			g.fillStyle = '#ffffff';
			g.fillRect(0, 0, page.width, page.height);
			for (const [x, y] of layout.cells) g.drawImage(printed, Math.round(x * px), Math.round(y * px), pw, ph);
			g.strokeStyle = '#8a8a8a';
			g.lineWidth = 2;
			g.beginPath();
			for (const [x1, y1, x2, y2] of cuts) {
				g.moveTo(x1 * px, y1 * px);
				g.lineTo(x2 * px, y2 * px);
			}
			g.stroke();
			const sheetBytes = setJpegDpi(await jpegBytes(page, 95, '#ffffff'), PRINT_DPI);
			results.push(makeFile(renameFile(f.name, { ext: 'jpg', suffix: 'print-4x6' }), 'image/jpeg', u8Part(sheetBytes)));
		} else {
			const pt = 72 / MM;
			const pdf = await PDFDocument.create();
			pdf.setTitle('Passport photos');
			const image = await pdf.embedJpg(await jpegBytes(printed, 95, colour));
			const page = pdf.addPage([layout.w * pt, layout.h * pt]);
			for (const [x, y] of layout.cells) page.drawImage(image, { x: x * pt, y: (layout.h - y - mm[1]) * pt, width: mm[0] * pt, height: mm[1] * pt });
			for (const [x1, y1, x2, y2] of cuts) {
				page.drawLine({ start: { x: x1 * pt, y: (layout.h - y1) * pt }, end: { x: x2 * pt, y: (layout.h - y2) * pt }, thickness: 0.4, color: rgb(0.55, 0.55, 0.55) });
			}
			const font = await pdf.embedFont(StandardFonts.Helvetica);
			page.drawText('Print at 100% (actual size), then cut along the marks.', { x: 10 * pt, y: 2.5 * pt, size: 7, font, color: rgb(0.45, 0.45, 0.45) });
			results.push(makeFile(renameFile(f.name, { ext: 'pdf', suffix: 'print-a4' }), PDF_MIME, u8Part(await savePdf(pdf))));
		}
		ctx.log(phrase('Print sheet: {count} photos on {value}.', { count: layout.cells.length, value: phrase(SHEETS[sheet].label) }));
	}
	return results;
};
