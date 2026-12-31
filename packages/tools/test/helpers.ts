import { PDFDocument, PDFName, PDFRawStream } from '@cantoo/pdf-lib';
import { renderMessage, type DeviceInfo, type RunContext, type TFile } from '@tiffin/core';
import { strFromU8, strToU8, unzipSync, unzlibSync, zipSync } from 'fflate';
import { assetUrl, serveFonts } from './assets';

export const device: DeviceInfo = { platform: 'desktop', memoryBudget: 2 ** 31, bigTasks: 1, poolSize: 2, webgpu: false, threads: false, opfs: false };

/** A run context; its assets are the vendored ones (HarfBuzz, fonts), see assets.ts. */
export function ctx(logs: string[] = []): RunContext {
	serveFonts();
	return {
		signal: new AbortController().signal,
		progress: () => {},
		log: (m) => logs.push(renderMessage(m)),
		device,
		assetUrl
	};
}

export const file = (name: string, type: string, data: BlobPart | BlobPart[]): TFile => ({
	name,
	type,
	blob: new Blob(Array.isArray(data) ? data : [data], { type })
});

/** A ZIP (or Office file) with some of its parts changed or added. */
export function editZip(data: Uint8Array, changes: Record<string, string | ((text: string) => string)>): Uint8Array {
	const parts = unzipSync(data);
	for (const [name, change] of Object.entries(changes)) parts[name] = strToU8(typeof change === 'string' ? change : change(strFromU8(parts[name]!)));
	return zipSync(parts);
}

export const bytes = async (f: TFile) => new Uint8Array(await f.blob.arrayBuffer());

/** Every page's text as pdf.js extracts it (as copying or searching it would), one string per line. */
export async function pdfLines(bytes: Uint8Array): Promise<string[][]> {
	const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const task = getDocument({ data: bytes.slice(), useSystemFonts: false });
	const doc = await task.promise;
	const pages: string[][] = [];
	for (let i = 1; i <= doc.numPages; i++) {
		const content = await (await doc.getPage(i)).getTextContent({ disableNormalization: true });
		let text = '';
		for (const item of content.items) if ('str' in item) text += item.str + (item.hasEOL ? '\n' : '');
		pages.push(text.split('\n').filter((l) => l.trim()));
	}
	await task.destroy();
	return pages;
}

/** Every page's size and text with where each piece starts, in millimetres from the top left. */
export async function pdfPlaces(bytes: Uint8Array): Promise<{ width: number; height: number; text: { str: string; x: number; y: number; width: number; turned: boolean }[] }[]> {
	const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const task = getDocument({ data: bytes.slice(), useSystemFonts: false });
	const doc = await task.promise;
	const mm = (n: number) => (n * 25.4) / 72;
	const pages = [];
	for (let i = 1; i <= doc.numPages; i++) {
		const page = await doc.getPage(i);
		const { width, height } = page.getViewport({ scale: 1 });
		const { items } = await page.getTextContent({ disableNormalization: true });
		pages.push({
			width: mm(width), height: mm(height),
			text: items.flatMap((t) => ('str' in t && t.str.trim()
				? [{ str: t.str, x: mm(t.transform[4] as number), y: mm(height - (t.transform[5] as number)), width: mm(t.width), turned: (t.transform[0] as number) < 0 }]
				: []))
		});
	}
	await task.destroy();
	return pages;
}

/** Straight strokes on a page, in millimetres from the top left, as the page's own operators draw them. */
export async function pdfStrokes(bytes: Uint8Array, index = 0): Promise<{ x1: number; y1: number; x2: number; y2: number; width: number }[]> {
	const { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream } = await import('@cantoo/pdf-lib');
	const doc = await PDFDocument.load(bytes);
	const page = doc.getPage(index);
	const contents = page.node.Contents();
	const streams = contents instanceof PDFArray ? contents.asArray().map((ref) => doc.context.lookup(ref)) : [contents];
	const text = streams.map((s) => (s instanceof PDFRawStream ? new TextDecoder().decode(decodePDFRawStream(s).decode()) : '')).join('\n');
	const mm = (n: string) => (Number(n) * 25.4) / 72;
	const tall = (page.getHeight() * 25.4) / 72;
	const strokes = [];
	let width = 0;
	let at: [number, number] = [0, 0];
	let open: { x1: number; y1: number; x2: number; y2: number; width: number }[] = [];
	for (const row of text.split('\n')) {
		const args = row.trim().split(/\s+/);
		const op = args.pop();
		if (op === 'w') width = mm(args[0]!);
		else if (op === 'm') at = [mm(args[0]!), tall - mm(args[1]!)];
		else if (op === 'l') {
			const to: [number, number] = [mm(args[0]!), tall - mm(args[1]!)];
			open.push({ x1: at[0], y1: at[1], x2: to[0], y2: to[1], width });
			at = to;
		} else if (op === 'S' || op === 'B') {
			strokes.push(...open);
			open = [];
		} else if (op === 'f' || op === 'n') open = [];
	}
	return strokes;
}

export interface PdfBox { text: string; x0: number; x1: number; y: number; size: number }

/**
 * Every text drawn in the standard fonts, page by page in drawing order, with where it starts and ends in
 * points. pdf.js joins texts that touch, so this reads the page's own commands. An invoice draws ₹ as strokes
 * between two texts; they're joined again here.
 */
export async function pdfBoxes(bytes: Uint8Array): Promise<PdfBox[][]> {
	const { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream, StandardFonts } = await import('@cantoo/pdf-lib');
	const pdf = await PDFDocument.load(bytes);
	const [regular, bold] = await Promise.all([pdf.embedFont(StandardFonts.Helvetica), pdf.embedFont(StandardFonts.HelveticaBold)]);
	return pdf.getPages().map((page) => {
		const contents = page.node.Contents();
		const streams = contents instanceof PDFArray ? contents.asArray().map((ref) => pdf.context.lookup(ref)) : [contents];
		const boxes: PdfBox[] = [];
		let font = regular;
		let [size, x, y, scale] = [0, 0, 0, 0];
		const add = (text: string, width: number, height: number) => {
			const last = boxes.at(-1);
			// "-", "₹" and "1,234.00" are one amount, but two amounts that touch are still two.
			if (last?.y === y && Math.abs(last.x1 - x) < 0.3 && (text === '₹' ? /[-+ ]$/ : /₹$/).test(last.text)) {
				last.text += text;
				last.x1 = x + width;
			} else boxes.push({ text, x0: x, x1: x + width, y, size: height });
		};
		for (const stream of streams) {
			if (!(stream instanceof PDFRawStream)) continue;
			for (const row of new TextDecoder().decode(decodePDFRawStream(stream).decode()).split('\n')) {
				const args = row.trim().split(' ');
				const op = args.pop();
				const n = args.map(Number);
				if (op === 'Tf') [font, size] = [args[0]!.includes('Bold') ? bold : regular, n[1]!];
				else if (op === 'Tm') [x, y] = [n[4]!, n[5]!];
				else if (op === 'cm' && (n[4] || n[5])) [x, y] = [n[4]!, n[5]!];
				else if (op === 'cm' && n[3]! < 0) scale = n[0]!;
				else if (row === '40 -700 m') add('₹', 556 * scale, 1000 * scale);
				else if (op === 'Tj') {
					const text = Buffer.from(args[0]!.slice(1, -1), 'hex').toString('latin1');
					// Letter by letter: pdf-lib measures kerned text, but draws it unkerned.
					add(text, [...text].reduce((w, ch) => w + font.widthOfTextAtSize(ch, size), 0), size);
				}
			}
		}
		return boxes;
	});
}

/** All that's in a PDF: its bytes as they are, and every object with nothing compressed, locked or in hexadecimal. */
export async function insidePdf(data: Uint8Array, password?: string): Promise<string> {
	const doc = await PDFDocument.load(data, { updateMetadata: false, ...(password ? { password } : {}) });
	const objects = doc.context.enumerateIndirectObjects().map(([, object]) => {
		if (!(object instanceof PDFRawStream)) return String(object);
		const packed = String(object.dict.get(PDFName.of('Filter'))).includes('Flate');
		return `${object.dict} ${strFromU8(packed ? unzlibSync(object.contents) : object.contents, true)}`;
	});
	const all = [strFromU8(data, true), ...objects, String(doc.context.trailerInfo.Info)].join('\n');
	return all.replace(/<FEFF((?:[\dA-F]{4})+)>/gi, (_, hex: string) => hex.replace(/.{4}/g, (code) => String.fromCharCode(parseInt(code, 16))));
}

/** A JPEG of 8 × 8 pixels whose EXIF holds a camera make (Acme) and a GPS position, with some stray bytes after it if asked. */
export function jpegWithGps(stray = 0): Uint8Array {
	const t = new Uint8Array(168);
	const v = new DataView(t.buffer);
	t.set([0x49, 0x49], 0);
	v.setUint16(2, 42, true);
	v.setUint32(4, 8, true);
	v.setUint16(8, 2, true);
	const entry = (o: number, tag: number, type: number, count: number, value: number) => {
		v.setUint16(o, tag, true);
		v.setUint16(o + 2, type, true);
		v.setUint32(o + 4, count, true);
		v.setUint32(o + 8, value, true);
	};
	entry(10, 0x010f, 2, 4, 0);
	t.set([0x41, 0x63, 0x6d, 0x65], 18);
	entry(22, 0x8825, 4, 1, 40);
	v.setUint32(34, 0, true);
	v.setUint16(40, 4, true);
	entry(42, 1, 2, 2, 0);
	t[50] = 0x4e;
	entry(54, 2, 5, 3, 100);
	entry(66, 3, 2, 2, 0);
	t[74] = 0x45;
	entry(78, 4, 5, 3, 124);
	v.setUint32(90, 0, true);
	[18, 31, 0].forEach((n, i) => (v.setUint32(100 + i * 8, n, true), v.setUint32(104 + i * 8, 1, true)));
	[73, 51, 0].forEach((n, i) => (v.setUint32(124 + i * 8, n, true), v.setUint32(128 + i * 8, 1, true)));
	const body = new Uint8Array([0x45, 0x78, 0x69, 0x66, 0, 0, ...t]);
	const len = body.length + 2;
	return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, len >> 8, len & 255, ...body, ...new Uint8Array(stray), 0xff, 0xc0, 0, 11, 8, 0, 8, 0, 8, 1, 1, 0x11, 0, 0xff, 0xda, 0, 2, 1, 2, 0xff, 0xd9]);
}
