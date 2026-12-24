/** Certificates for everyone on a list: a design or the person's own page, with fields filled from each row. */
import { PDFDocument, type PDFPage } from '@cantoo/pdf-lib';
import { phrase, ToolError, type TFile, type UiMessage } from '@tiffin/core';
import { renamePlan } from './file-set';
import {
	addSheet, box, capsule, circle, drawArt, fitText, line, polygon, printDocument, requireGlyphs, textLines,
	type Label, type PageArt, type PathStep, type Shape
} from './page-art';
import { loadUnlockedPdf, PDF_MIME, savePdf } from './pdf';
import { MM } from './pdf-crop';
import { drawFit, printPages } from './pdf-print';
import { pdfTextFonts, type AssetContext, type PdfTextFonts, type TextStyle } from './pdf-text';
import { embedPicture, type DrawPicture, type Picture } from './picture';
import { makeFile, throwIfAborted, tick, u8Part } from './util';
import { writeZip } from './zip';

export const MAX_ROWS = 500;
export const MAX_FIELDS = 20;
/** A ZIP repeats the background in every file, and has to fit in memory before it can be saved. */
const MAX_ZIP = 400_000_000;

export interface Field extends TextStyle {
	id: string;
	/** Values from the list go where {Column} stands. */
	text: string;
	/** Left edge, first baseline and width, in millimetres. */
	x: number;
	y: number;
	width: number;
	/** Points. Long entries print smaller, down to two fifths of it. */
	size: number;
	align: 'left' | 'center' | 'right';
	colour: string;
	/** Lines it may take before it's made smaller. */
	lines: number;
	rule: 'none' | 'above' | 'below';
}

const LEADING = 1.3;
const dark = '#1f2530';

/** A colour mixed with white. 0 is white, 1 is the colour. */
function tint(colour: string, strength: number): string {
	const n = parseInt(colour.slice(1), 16);
	return `#${[n >> 16, (n >> 8) & 255, n & 255].map((c) => Math.round(255 - (255 - c) * strength).toString(16).padStart(2, '0')).join('')}`;
}

function star(x: number, y: number, r: number, turn: number): PathStep[] {
	return polygon(Array.from({ length: 10 }, (_, i): [number, number] => {
		const angle = turn + (i * Math.PI) / 5 - Math.PI / 2;
		const reach = i % 2 ? r * 0.45 : r;
		return [x + reach * Math.cos(angle), y + reach * Math.sin(angle)];
	}));
}

/** A frame with its corners scooped out in quarter circles. */
function scooped(x: number, y: number, w: number, h: number, r: number): PathStep[] {
	const k = 0.5522847498 * r;
	const [l, t, e, b] = [x, y, x + w, y + h];
	return [
		['M', l + r, t], ['L', e - r, t], ['C', e - r, t + k, e - k, t + r, e, t + r],
		['L', e, b - r], ['C', e - k, b - r, e - r, b - k, e - r, b],
		['L', l + r, b], ['C', l + r, b - k, l + k, b - r, l, b - r],
		['L', l, t + r], ['C', l + k, t + r, l + r, t + k, l + r, t], ['Z']
	];
}

interface Design {
	id: string;
	label: string;
	family: 'sans' | 'serif';
	/** Text runs from this far in to as far from the right edge, or sits in the middle. */
	left?: number;
	shapes: (w: number, h: number, colour: string) => Shape[];
}

export const designs: Design[] = [
	{
		id: 'classic', label: 'Classic frame', family: 'serif',
		shapes: (w, h, c) => [
			{ path: box(8, 8, w - 16, h - 16), stroke: c, width: 1.6 },
			{ path: scooped(12, 12, w - 24, h - 24, 11), stroke: c, width: 0.45 },
			{ path: scooped(14, 14, w - 28, h - 28, 11), stroke: tint(c, 0.45), width: 0.25 },
			{ path: [[14.5, 14.5], [w - 14.5, 14.5], [14.5, h - 14.5], [w - 14.5, h - 14.5]].flatMap(([x, y]) => polygon([[x!, y! - 3], [x! + 3, y!], [x!, y! + 3], [x! - 3, y!]])), fill: c }
		]
	},
	{
		id: 'band', label: 'Side band', family: 'sans', left: 58,
		shapes: (w, h, c) => [
			{ path: box(8, 8, 28, h - 16), fill: c },
			{ path: box(38, 8, 3, h - 16), fill: tint(c, 0.4) },
			{ path: box(43, 8, 1.2, h - 16), fill: tint(c, 0.2) },
			{ path: [0.2, 0.5, 0.8].flatMap((at) => polygon([[22, h * at - 7], [29, h * at], [22, h * at + 7], [15, h * at]])), stroke: '#ffffff', width: 0.8 },
			{ path: line(w - 8, 8, w - 8, h - 8), stroke: tint(c, 0.4), width: 0.5 }
		]
	},
	{
		id: 'corners', label: 'Bold corners', family: 'sans',
		shapes: (w, h, c) => {
			const reach = Math.min(w, h) * 0.42;
			const turned = (path: [number, number][]): [number, number][] => path.map(([x, y]) => [w - x, h - y]);
			const wide: [number, number][] = [[8, 8], [8 + reach, 8], [8, 8 + reach * 0.72]];
			const steep: [number, number][] = [[8, 8], [8 + reach * 0.62, 8], [8, 8 + reach * 1.15]];
			return [
				{ path: [...polygon(steep), ...polygon(turned(steep))], fill: tint(c, 0.28) },
				{ path: [...polygon(wide), ...polygon(turned(wide))], fill: c },
				{ path: box(8, 8, w - 16, h - 16), stroke: c, width: 0.6 }
			];
		}
	},
	{
		id: 'stars', label: 'Stars', family: 'sans',
		shapes: (w, h, c) => {
			const inset = 13;
			const spots: [number, number, number, number][] = [
				[inset, inset, 7, 0.2], [w - inset, inset, 7, -0.2], [inset, h - inset, 7, -0.3], [w - inset, h - inset, 7, 0.3],
				[w * 0.27, inset, 3.6, 0.5], [w * 0.73, inset, 3.6, 0.1], [w * 0.27, h - inset, 3.6, 0], [w * 0.73, h - inset, 3.6, 0.4],
				[inset, h * 0.36, 3.6, 0.3], [w - inset, h * 0.36, 3.6, 0], [inset, h * 0.66, 3.6, 0.1], [w - inset, h * 0.66, 3.6, 0.5]
			];
			const big = spots.slice(0, 4).flatMap((s) => star(...s));
			const small = spots.slice(4).flatMap((s) => star(...s));
			const gap = 11;
			// The dotted frame stops short of each star.
			const sides = [
				line(inset + gap, inset, w * 0.27 - 6, inset), line(w * 0.27 + 6, inset, w * 0.73 - 6, inset), line(w * 0.73 + 6, inset, w - inset - gap, inset),
				line(inset + gap, h - inset, w * 0.27 - 6, h - inset), line(w * 0.27 + 6, h - inset, w * 0.73 - 6, h - inset), line(w * 0.73 + 6, h - inset, w - inset - gap, h - inset),
				...[inset, w - inset].flatMap((x) => [line(x, inset + gap, x, h * 0.36 - 6), line(x, h * 0.36 + 6, x, h * 0.66 - 6), line(x, h * 0.66 + 6, x, h - inset - gap)])
			].flat();
			return [
				{ path: sides, stroke: tint(c, 0.6), width: 1, dash: [0.01, 3], round: true },
				{ path: big, fill: c },
				{ path: small, fill: tint(c, 0.5) }
			];
		}
	},
	{
		id: 'plain', label: 'Plain line', family: 'serif',
		shapes: (w, h, c) => [
			{ path: box(12, 12, w - 24, h - 24), stroke: c, width: 0.5 },
			{ path: capsule(w / 2 - 14, h * 0.325, w / 2 + 14, h * 0.325, 0.6), fill: c },
			{ path: [...circle(w / 2, 12, 1.4), ...circle(w / 2, h - 12, 1.4)], fill: c }
		]
	}
];

const NAME = /name|student|participant|recipient|नाम|பெயர்|పేరు|ಹೆಸರು|നാമം|പേര്|নাম|નામ|ਨਾਮ|ନାମ/iu;
const AWARD = /award|reason|achievement|event|course|subject|category|position|prize|for\b|पुरस्कार|विषय|कार्यक्रम/iu;
const DATE = /date|day\b|दिनांक|तारीख|तिथि/iu;

/** Which column is the name, the award and the date, from their headings. */
export function guessColumns(headers: string[]) {
	const name = headers.find((h) => NAME.test(h)) ?? headers[0];
	const rest = headers.filter((h) => h !== name);
	const date = rest.find((h) => DATE.test(h));
	const award = rest.find((h) => h !== date && AWARD.test(h)) ?? rest.find((h) => h !== date);
	return { name, award, date };
}

export function starterFields(design: Design | undefined, headers: string[], w: number, h: number, colour: string): Field[] {
	const { name, award, date } = guessColumns(headers);
	const family = design?.family ?? 'sans';
	const scale = Math.min(1, w / 297, h / 190);
	const left = design?.left ?? 26;
	const width = w - left - (design?.left ? 22 : 26);
	const align = design?.left ? 'left' : 'center';
	const field = (id: string, text: string, y: number, size: number, more: Partial<Field> = {}): Field => ({
		id, text, x: left, y: h * y, width, size: Math.round(size * scale), align, colour: dark, lines: 1, rule: 'none', family, ...more
	});
	const who = `{${name}}`;
	// On the person's own page, only what the list supplies. The page already says the rest.
	if (!design) return [
		field('name', who, 0.52, 36, { bold: true }),
		...(award ? [field('award', `{${award}}`, 0.64, 18, { lines: 2 })] : []),
		...(date ? [field('date', `{${date}}`, 0.82, 14)] : [])
	];
	const third = width * 0.32;
	return [
		field('title', 'Certificate of Achievement', 0.27, 36, { bold: true, colour }),
		field('intro', 'This certificate is presented to', 0.4, 15),
		field('name', who, 0.53, 38, { bold: true, rule: 'below' }),
		field('award', award ? `for {${award}}` : 'for outstanding work and effort', 0.66, 17, { lines: 2 }),
		field('date', date ? `{${date}}` : 'Date', 0.85, 13, { width: third, align: 'center', rule: 'above' }),
		field('signature', 'Signature', 0.85, 13, { x: left + width - third, width: third, align: 'center', rule: 'above' })
	];
}

const column = /\{([^{}]+)\}/g;

function findColumn(name: string, headers: string[]): number {
	const key = name.trim().toLowerCase();
	return headers.findIndex((h) => h.toLowerCase() === key);
}

/** Names in braces that no column has. */
export function unknownColumns(fields: Field[], headers: string[]): string[] {
	const all = fields.flatMap((f) => [...f.text.matchAll(column)].map((m) => m[1]!.trim()));
	return [...new Set(all.filter((name) => findColumn(name, headers) < 0))];
}

export const usesList = (field: Field) => new RegExp(column.source).test(field.text);

/** The text with a row's values in it. A line whose columns are all empty is left out, not printed half done. */
export function fillField(field: Pick<Field, 'text'>, headers: string[], row: string[]): string {
	let columns = 0;
	let filled = 0;
	const text = field.text.replace(column, (_, name: string) => {
		columns++;
		const value = (row[findColumn(name, headers)] ?? '').replace(/\s*\n\s*/g, ' ');
		if (value) filled++;
		return value;
	});
	return columns && !filled ? '' : text.trim();
}

export interface CertificateSheet {
	art: PageArt;
	/** Fields too long for their place even at the smallest size. */
	tight: Field[];
}

export function certificateSheet(
	size: { width: number; height: number },
	shapes: Shape[],
	fields: Field[],
	headers: string[],
	row: string[],
	fonts: PdfTextFonts
): CertificateSheet {
	const labels: Label[] = [];
	const rules: PathStep[] = [];
	const tight: Field[] = [];
	for (const f of fields) {
		const text = fillField(f, headers, row);
		const line1 = f.size / MM;
		if (f.rule === 'below') rules.push(...line(f.x, f.y + line1 * 0.36, f.x + f.width, f.y + line1 * 0.36));
		if (f.rule === 'above') rules.push(...line(f.x, f.y - line1 * 1.25, f.x + f.width, f.y - line1 * 1.25));
		if (!text) continue;
		const fitted = fitText(fonts, text, { ...f, min: Math.max(6, f.size * 0.4), leading: LEADING });
		if (!fitted.fits) tight.push(f);
		const x = f.align === 'center' ? f.x + f.width / 2 : f.align === 'right' ? f.x + f.width : f.x;
		labels.push(...textLines(fonts, fitted, { x, y: f.y, align: f.align, colour: f.colour, bold: f.bold, italic: f.italic, family: f.family }, LEADING));
	}
	return {
		art: { ...size, shapes: rules.length ? [...shapes, { path: rules, stroke: '#6b7280', width: 0.3 }] : shapes, labels },
		tight
	};
}

/** The row that needs the most shrinking, which is the one worth checking first. */
export function longestRow(fields: Field[], headers: string[], rows: string[][], fonts: PdfTextFonts): number {
	let longest = 0;
	let most = -1;
	const listed = fields.filter(usesList);
	rows.forEach((row, i) => {
		for (const f of listed) {
			const need = fonts.measure(fillField(f, headers, row), 10, f) / (f.width * f.lines);
			const ratio = need * f.size;
			if (ratio > most) {
				most = ratio;
				longest = i;
			}
		}
	});
	return longest;
}

/** Fonts for these rows, in each style the fields use. */
export async function certificateFonts(
	doc: PDFDocument, fields: Field[], headers: string[], rows: string[][], assets: AssetContext, mode?: 'standard' | 'shaped'
): Promise<PdfTextFonts> {
	const texts = new Map(fields.map((f) => [f, usesList(f) ? rows.map((row) => fillField(f, headers, row)) : [f.text]]));
	const all = [...texts.values()].flat();
	const fonts = await pdfTextFonts(doc, assets, all, { mode });
	for (const [f, own] of texts) await fonts.prepare?.(own, f);
	requireGlyphs(fonts, all);
	return fonts;
}

export type Background =
	| { kind: 'design'; id: string; colour: string }
	| { kind: 'picture'; picture: Picture }
	| { kind: 'pdf'; bytes: Uint8Array; name: string; page: number };

export interface CertificateJob {
	width: number;
	height: number;
	background: Background;
	fields: Field[];
	headers: string[];
	rows: string[][];
}

export const designShapes = (job: Pick<CertificateJob, 'width' | 'height' | 'background'>): Shape[] => {
	const { background: b, width, height } = job;
	return b.kind === 'design' ? designs.find((d) => d.id === b.id)!.shapes(width, height, b.colour) : [];
};

/** The page's own picture or PDF, drawn once in the document and placed on every sheet. */
async function backdrop(doc: PDFDocument, job: CertificateJob): Promise<((page: PDFPage) => void) | null> {
	const { background: b, width, height } = job;
	if (b.kind === 'design') return null;
	const whole = { x: 0, y: 0, width: width * MM, height: height * MM };
	if (b.kind === 'pdf') {
		const { views, embedded } = await printPages(await loadUnlockedPdf(b.bytes, b.name), doc, b.page);
		return (page) => void drawFit(page, embedded[0]!, views[0]!, whole);
	}
	const draw: DrawPicture = await embedPicture(doc, b.picture.data);
	const scale = Math.min(whole.width / b.picture.width, whole.height / b.picture.height);
	const w = b.picture.width * scale;
	const h = b.picture.height * scale;
	return (page) => draw(page, { x: (whole.width - w) / 2, y: (whole.height - h) / 2, width: w, height: h });
}

export function checkJob(job: CertificateJob) {
	if (!job.rows.length) throw new ToolError('Add at least one row to the list.');
	if (!job.fields.length) throw new ToolError('Add at least one text to the page.');
	if (!job.fields.some(usesList)) throw new ToolError('Put a column from your list in at least one text, such as {Name}.');
	const [unknown] = unknownColumns(job.fields, job.headers);
	if (unknown) throw new ToolError(phrase('Your list has no column called “{name}”. Choose one of its columns.', { name: unknown }));
	const wrong = job.fields.some((f) => ![f.x, f.y, f.width, f.size].every(Number.isFinite) || f.width < 5 || f.size < 6 || f.size > 200 || !/^#[0-9a-f]{6}$/i.test(f.colour));
	if (wrong) throw new ToolError('Check each text’s place, size and colour. Widths start at 5 mm and sizes run from 6 to 200 points.');
}

function tooLong(row: number, f: Field, headers: string[], values: string[]) {
	return new ToolError(
		phrase('Row {row}: “{text}” is too long for its place.', { row: row + 1, text: fillField(f, headers, values).slice(0, 60) }),
		'Widen that text, allow more lines or shorten the entry.'
	);
}

async function drawRows(doc: PDFDocument, job: CertificateJob, from: number, to: number, fonts: PdfTextFonts, each: (done: number) => Promise<void>) {
	const shapes = designShapes(job);
	const behind = await backdrop(doc, job);
	for (let i = from; i < to; i++) {
		await each(i);
		const row = job.rows[i]!;
		const { art, tight } = certificateSheet(job, shapes, job.fields, job.headers, row, fonts);
		if (tight[0]) throw tooLong(i, tight[0], job.headers, row);
		const page = addSheet(doc, art);
		behind?.(page);
		drawArt(page, art, fonts);
	}
}

type Progress = (message: UiMessage) => void;

function pacer(count: number, signal: AbortSignal, progress: Progress) {
	return async (i: number) => {
		throwIfAborted(signal);
		if (i % 5) return;
		progress(phrase('Certificate {index} of {count}…', { index: i + 1, count }));
		await tick();
		throwIfAborted(signal);
	};
}

/** One PDF with a page for each row. */
export async function certificatesPdf(job: CertificateJob, assets: AssetContext, signal: AbortSignal, progress: Progress): Promise<TFile> {
	checkJob(job);
	const doc = await printDocument('Certificates');
	const fonts = await certificateFonts(doc, job.fields, job.headers, job.rows, assets);
	await drawRows(doc, job, 0, job.rows.length, fonts, pacer(job.rows.length, signal, progress));
	throwIfAborted(signal);
	return makeFile('certificates.pdf', PDF_MIME, u8Part(await savePdf(doc)));
}

/** File names from one column, safe on every system and never the same twice. */
export function certificateNames(rows: string[][], column: number): string[] {
	const blank = { type: PDF_MIME, blob: new Blob() };
	const files = rows.map((row, i) => ({ ...blank, name: `${(row[column] ?? '').replace(/[\\/]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80) || `certificate ${i + 1}`}.pdf` }));
	return renamePlan(files, { prefix: '', suffix: '', find: '', replacement: '', numbering: 'none' }).map((f) => f.name);
}

/** A ZIP with a separate PDF for each row. */
export async function certificatesZip(job: CertificateJob, column: number, assets: AssetContext, signal: AbortSignal, progress: Progress): Promise<TFile> {
	checkJob(job);
	const { background: b } = job;
	const heavy = b.kind === 'picture' ? b.picture.data.bytes.length : b.kind === 'pdf' ? b.bytes.length : 0;
	if (heavy * job.rows.length > MAX_ZIP) throw new ToolError(
		phrase('Separate files would repeat your background {count} times, about {size} MB in all.', { count: job.rows.length, size: Math.round((heavy * job.rows.length) / 1e6) }),
		'Save one PDF instead, or use a smaller background.'
	);
	const names = certificateNames(job.rows, column);
	const pace = pacer(job.rows.length, signal, progress);
	const files: TFile[] = [];
	// Decide the fonts from the whole list, so a set looks the same whichever scripts each name uses.
	const { shaped } = await certificateFonts(await PDFDocument.create(), job.fields, job.headers, job.rows, assets);
	for (let i = 0; i < job.rows.length; i++) {
		const doc = await printDocument(names[i]!.replace(/\.pdf$/, ''));
		const fonts = await certificateFonts(doc, job.fields, job.headers, [job.rows[i]!], assets, shaped ? 'shaped' : 'standard');
		await drawRows(doc, job, i, i + 1, fonts, pace);
		files.push(makeFile(names[i]!, PDF_MIME, u8Part(await savePdf(doc))));
	}
	throwIfAborted(signal);
	progress('Packing the ZIP…');
	return makeFile('certificates.zip', 'application/zip', await writeZip(files, { level: 'store', signal }));
}
