import {
	PDFArray,
	PDFDict,
	PDFDocument,
	PDFName,
	PDFNumber,
	PDFRawStream,
	PDFRef
} from '@cantoo/pdf-lib';
import { phrase, formatBytes, renameFile, ToolError, uiLabel, type RunContext, type RunFn } from '@tiffin/core';
import { unzlibSync } from 'fflate';
import { createCanvas, ctx2d, resizeTo } from '../lib/image';
import { dropUnused, loadPdf, PDF_MIME, savePdf } from '../lib/pdf';
import { numbersIn } from '../lib/pdf-functions';
import { plainPhoto, stripPdfMetadata } from '../lib/pdf-metadata';
import { unpredict } from '../lib/pdf-pixels';
import { fitsSignature, flattenSignatures } from '../lib/pdf-signatures';
import { bool, bytesOf, makeFile, num, str, throwIfAborted, u8Part } from '../lib/util';

interface Preset {
	quality: number;
	maxSide: number;
}

const PRESETS: Record<string, Preset> = {
	balanced: { quality: 70, maxSide: 2200 },
	strong: { quality: 50, maxSide: 1500 }
};

const TARGET_LADDER: Preset[] = [
	{ quality: 75, maxSide: 2400 },
	{ quality: 62, maxSide: 2000 },
	{ quality: 52, maxSide: 1600 },
	{ quality: 42, maxSide: 1300 },
	{ quality: 34, maxSide: 1000 },
	{ quality: 28, maxSide: 800 }
];

const N = (s: string) => PDFName.of(s);

function components(doc: PDFDocument, cs: unknown): number | null {
	const resolved = cs instanceof PDFRef ? doc.context.lookup(cs) : cs;
	if (resolved === N('DeviceRGB')) return 3;
	if (resolved === N('DeviceGray')) return 1;
	if (resolved instanceof PDFArray && resolved.size() === 2 && resolved.get(0) === N('ICCBased')) {
		const stream = doc.context.lookup(resolved.get(1));
		const n = stream instanceof PDFRawStream ? stream.dict.get(N('N')) : undefined;
		const v = n instanceof PDFNumber ? n.asNumber() : 0;
		return v === 1 || v === 3 ? v : null;
	}
	return null;
}

function numberOf(dict: PDFDict, key: string, doc: PDFDocument): number | undefined {
	const v = dict.get(N(key));
	const r = v instanceof PDFRef ? doc.context.lookup(v) : v;
	return r instanceof PDFNumber ? r.asNumber() : undefined;
}

/** A Decode array that changes nothing is as good as none. Any other gives the values a new meaning. */
function readsAsStored(dict: PDFDict, comps: number): boolean {
	const decode = dict.lookup(N('Decode'));
	const values = numbersIn(decode);
	return !decode || (values?.length === comps * 2 && values.every((v, i) => v === i % 2));
}

async function decodeStreamImage(
	doc: PDFDocument,
	stream: PDFRawStream,
	width: number,
	height: number,
	comps: number
): Promise<ImageBitmap | null> {
	const dict = stream.dict;
	const filter = dict.get(N('Filter'));
	const single = filter instanceof PDFArray ? (filter.size() === 1 ? filter.get(0) : null) : filter;
	if (single === N('DCTDecode')) {
		try {
			// A browser would turn a photo that says which way up it goes. PDF readers don't.
			return await createImageBitmap(new Blob([u8Part(plainPhoto(stream.contents))], { type: 'image/jpeg' }));
		} catch {
			return null;
		}
	}
	if (single !== N('FlateDecode')) return null;
	const parms = dict.get(N('DecodeParms'));
	const parmsDict = parms instanceof PDFRef ? doc.context.lookup(parms) : parms;
	let raw: Uint8Array = unzlibSync(stream.contents);
	if (parmsDict instanceof PDFDict) {
		const predictor = numberOf(parmsDict, 'Predictor', doc) ?? 1;
		if (predictor >= 10) raw = unpredict(raw, width, comps);
		else if (predictor !== 1) return null;
	}
	if (raw.length < width * height * comps) return null;
	const rgba = new Uint8ClampedArray(width * height * 4);
	for (let i = 0, j = 0; i < width * height; i++, j += comps) {
		rgba[i * 4] = raw[j]!;
		rgba[i * 4 + 1] = comps === 3 ? raw[j + 1]! : raw[j]!;
		rgba[i * 4 + 2] = comps === 3 ? raw[j + 2]! : raw[j]!;
		rgba[i * 4 + 3] = 255;
	}
	return createImageBitmap(new ImageData(rgba, width, height));
}

async function encodeJpeg(canvas: OffscreenCanvas, quality: number, gray: boolean): Promise<Uint8Array<ArrayBuffer>> {
	const { encode } = await import('@jsquash/jpeg');
	const data = ctx2d(canvas).getImageData(0, 0, canvas.width, canvas.height);
	// MozJPEG colour spaces: 1 = grayscale, 3 = YCbCr.
	const buf = await encode(data, { quality, progressive: true, optimize_coding: true, color_space: gray ? 1 : 3 });
	return new Uint8Array(buf);
}

interface PassStats {
	recompressed: number;
	skipped: number;
}

async function compressImages(doc: PDFDocument, preset: Preset, ctx: RunContext): Promise<PassStats> {
	const stats: PassStats = { recompressed: 0, skipped: 0 };
	const candidates = doc.context
		.enumerateIndirectObjects()
		.filter(([, obj]) => obj instanceof PDFRawStream && obj.dict.get(N('Subtype')) === N('Image')) as [PDFRef, PDFRawStream][];

	for (let i = 0; i < candidates.length; i++) {
		throwIfAborted(ctx.signal);
		const [ref, stream] = candidates[i]!;
		const dict = stream.dict;
		const width = numberOf(dict, 'Width', doc) ?? 0;
		const height = numberOf(dict, 'Height', doc) ?? 0;
		const bpc = numberOf(dict, 'BitsPerComponent', doc) ?? 8;
		const comps = components(doc, dict.get(N('ColorSpace')));
		const unsafe =
			!comps || bpc !== 8 || dict.has(N('ImageMask')) || !readsAsStored(dict, comps) || dict.has(N('Mask')) || width * height < 40_000 || stream.contents.length < 16_000;
		if (unsafe) {
			stats.skipped++;
			continue;
		}
		ctx.progress(i / candidates.length, phrase('Image {index} of {count}', { index: i + 1, count: candidates.length }));
		const bitmap = await decodeStreamImage(doc, stream, width, height, comps);
		if (!bitmap) {
			stats.skipped++;
			continue;
		}
		const scale = Math.min(1, preset.maxSide / Math.max(width, height));
		const w = Math.max(1, Math.round(width * scale));
		const h = Math.max(1, Math.round(height * scale));
		let canvas: OffscreenCanvas;
		if (scale < 1) canvas = resizeTo(bitmap, w, h);
		else {
			canvas = createCanvas(w, h);
			ctx2d(canvas).drawImage(bitmap, 0, 0);
		}
		bitmap.close();
		const jpeg = await encodeJpeg(canvas, preset.quality, comps === 1);
		if (jpeg.length >= stream.contents.length * 0.92) {
			stats.skipped++;
			continue;
		}
		const entries: Record<string, unknown> = {
			Type: 'XObject',
			Subtype: 'Image',
			Width: w,
			Height: h,
			ColorSpace: comps === 1 ? 'DeviceGray' : 'DeviceRGB',
			BitsPerComponent: 8,
			Filter: 'DCTDecode'
		};
		const next = doc.context.stream(jpeg, entries as never);
		for (const key of ['SMask', 'Matte', 'Intent', 'Interpolate', 'OC', 'Metadata']) {
			const v = dict.get(N(key));
			if (v) next.dict.set(N(key), v);
		}
		doc.context.assign(ref, next);
		stats.recompressed++;
	}
	return stats;
}

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const original = await bytesOf(f);
	const mode = str(params.mode, 'balanced');
	const strip = bool(params.strip);
	const password = str(params.password) || undefined;
	let signed = false;
	/** Somebody can verify its signature, but not that of any copy. */
	let valuable = false;

	/** The share of the work that the images of this pass are. */
	let [from, to] = [0, 1];
	const progress: RunContext['progress'] = (fraction, message) => ctx.progress(from + fraction * (to - from), message);
	const pass = async (preset: Preset | null) => {
		const doc = await loadPdf(original, f.name, password);
		if (doc.isEncrypted && !password) {
			throw new ToolError(phrase('“{name}” is password-protected.', { name: f.name }), 'Add its password in Options.');
		}
		const fits = fitsSignature(doc, original);
		signed = await flattenSignatures(doc);
		valuable = signed && fits;
		if (strip) await stripPdfMetadata(doc);
		const stats = preset ? await compressImages(doc, preset, { ...ctx, progress }) : { recompressed: 0, skipped: 0 };
		await dropUnused(doc);
		return { bytes: await savePdf(doc), stats };
	};

	let result: { bytes: Uint8Array; stats: PassStats };
	if (mode === 'target' || mode === 'target-kb') {
		const target = mode === 'target-kb' ? num(params.targetKB, 200) * 1000 : num(params.targetMB, 18) * 1_000_000;
		result = await pass(null);
		if (valuable && original.length <= target) return [{ ...f, note: uiLabel('This PDF is digitally signed and already fits the limit, so it stays exactly as it is.') }];
		ctx.log(phrase('Lossless pass: {count}', { count: formatBytes(result.bytes.length) }));
		to = 0;
		const attempt = async (preset: Preset) => {
			throwIfAborted(ctx.signal);
			// Nobody knows how many attempts it takes, so each gets half of what is left.
			[from, to] = [to, (1 + to) / 2];
			const started = performance.now();
			return { ...(await pass(preset)), took: performance.now() - started };
		};
		let tooLarge: Preset | undefined;
		for (const preset of TARGET_LADDER) {
			if (result.bytes.length <= target) break;
			const tried = await attempt(preset);
			if (tried.bytes.length < result.bytes.length) result = tried;
			if (tried.bytes.length > target) {
				tooLarge = preset;
				continue;
			}
			// The steps are far apart. Up to two settings between this one and the one before keep more detail, unless each takes long.
			let [above, below, took] = [tooLarge, preset, tried.took];
			for (let i = 0; i < 2 && above && took < 5000; i++) {
				const between: Preset = { quality: Math.round((above.quality + below.quality) / 2), maxSide: Math.round((above.maxSide + below.maxSide) / 2) };
				const finer = await attempt(between);
				took = finer.took;
				if (finer.bytes.length > target) above = between;
				else {
					below = between;
					if (finer.bytes.length > result.bytes.length) result = finer;
				}
			}
			break;
		}
		if (result.bytes.length > target && (strip || original.length > target)) {
			ctx.log(phrase("Couldn't reach {target} bytes. Text-heavy PDFs shrink less.", { target }));
		}
	} else {
		result = await pass(mode === 'lossless' ? null : (PRESETS[mode] ?? PRESETS.balanced!));
	}

	let bytes = result.bytes;
	if (bytes.length >= original.length && (valuable || !strip)) {
		ctx.log('This PDF is already well compressed — keeping the original.');
		bytes = original;
	} else if (signed) ctx.log('This PDF is digitally signed. In the smaller copy, the signature can’t be verified any more. Keep the original, too.', true);
	if (bytes !== original && result.stats.recompressed) ctx.log(phrase('Recompressed {recompressed} image(s)', { recompressed: result.stats.recompressed }));
	ctx.log(`${formatBytes(original.length)} → ${formatBytes(bytes.length)}`);
	return [makeFile(renameFile(f.name, { suffix: 'compressed' }), PDF_MIME, u8Part(bytes))];
};
