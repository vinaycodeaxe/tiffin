/** Certificates as one PDF, or a ZIP with a PDF for each person. */
import { PDFDocument, type PDFPage } from '@cantoo/pdf-lib';
import { phrase, ToolError, type TFile, type UiMessage } from '@tiffin/core';
import { certificateSheet, checkJob, designShapes, fillField, usesList, type CertificateJob, type Field, type Misfit } from './certificates';
import { renamePlan } from './file-set';
import { requireGlyphs } from './page-art';
import { addSheet, drawArt, printDocument } from './page-pdf';
import { PDF_MIME, savePdf } from './pdf';
import { MM } from './pdf-crop';
import { embedPage } from './pdf-print';
import { pdfTextFonts, type AssetContext, type PdfTextFonts } from './pdf-text';
import { embedPicture } from './picture';
import { makeFile, throwIfAborted, tick, u8Part } from './util';
import { writeZip } from './zip';

/** A ZIP repeats the background in every file, and has to fit in memory before it can be saved. */
const MAX_ZIP = 400_000_000;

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

/** The page's own picture or PDF, drawn once in the document and placed on every sheet. */
async function backdrop(doc: PDFDocument, job: CertificateJob): Promise<((page: PDFPage) => void) | null> {
	const { background: b, width, height } = job;
	if (b.kind === 'design') return null;
	const whole = { x: 0, y: 0, width: width * MM, height: height * MM };
	if (b.kind === 'pdf') {
		const draw = await embedPage(b.bytes, b.name, b.page, doc);
		return (page) => draw(page, whole);
	}
	const draw = await embedPicture(doc, b.picture.data);
	const scale = Math.min(whole.width / b.picture.width, whole.height / b.picture.height);
	const w = b.picture.width * scale;
	const h = b.picture.height * scale;
	return (page) => draw(page, { x: (whole.width - w) / 2, y: (whole.height - h) / 2, width: w, height: h });
}

function misfitError(row: number, { field, off }: Misfit, headers: string[], values: string[]) {
	const where = { row: row + 1, text: fillField(field, headers, values).slice(0, 60) };
	return off
		? new ToolError(phrase('Row {row}: “{text}” runs off the page.', where), 'Move that text, or make its box narrower.')
		: new ToolError(phrase('Row {row}: “{text}” is too long for its place.', where), 'Widen that text, allow more lines or shorten the entry.');
}

async function drawRows(doc: PDFDocument, job: CertificateJob, from: number, to: number, fonts: PdfTextFonts, each: (done: number) => Promise<void>) {
	const shapes = designShapes(job);
	const behind = await backdrop(doc, job);
	for (let i = from; i < to; i++) {
		await each(i);
		const row = job.rows[i]!;
		const { art, misfits } = certificateSheet(job, shapes, job.fields, job.headers, row, fonts);
		if (misfits[0]) throw misfitError(i, misfits[0], job.headers, row);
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
