/** Fill forms and stamp text / signatures onto PDFs (used by the Edit & Sign studio). */
import { degrees, PDFCheckBox, PDFDropdown, PDFOptionList, PDFRadioGroup, PDFTextField, rgb, StandardFonts, type PDFDocument, type PDFPage } from '@cantoo/pdf-lib';
import { ToolError } from '@tiffin/core';
import { loadPdf, savePdf } from './pdf';

export interface EditItem {
	/** 1-based page number. */
	page: number;
	kind: 'text' | 'image' | 'check';
	/** Box in points, measured from the top-left of the page *as displayed* (after /Rotate). */
	x: number;
	y: number;
	w: number;
	h: number;
	text?: string;
	/** Font size in points. */
	size?: number;
	/** #rrggbb */
	color?: string;
	png?: Uint8Array;
}

export type FieldValue = string | boolean | string[];

export interface FormField {
	name: string;
	kind: 'text' | 'check' | 'select' | 'radio' | 'list';
	value: FieldValue;
	options?: string[];
	readOnly: boolean;
	multiline?: boolean;
	maxLength?: number;
}

export interface PageGeometry {
	/** Unrotated crop box. */
	x: number;
	y: number;
	width: number;
	height: number;
	rotation: 0 | 90 | 180 | 270;
}

export function pageGeometry(page: PDFPage): PageGeometry {
	const box = page.getCropBox();
	const r = (((page.getRotation().angle % 360) + 360) % 360) as PageGeometry['rotation'];
	return { x: box.x, y: box.y, width: box.width, height: box.height, rotation: r };
}

/** Size of the page as the reader sees it. */
export function displaySize(g: PageGeometry): { width: number; height: number } {
	return g.rotation % 180 ? { width: g.height, height: g.width } : { width: g.width, height: g.height };
}

/** Display point (points from the top-left as shown) → PDF user-space point. */
export function displayToPdf(g: PageGeometry, dx: number, dy: number): { x: number; y: number } {
	const d = displaySize(g);
	const u = dx / d.width;
	const v = dy / d.height;
	const { width: W, height: H } = g;
	const [px, py] = g.rotation === 0 ? [u * W, (1 - v) * H] : g.rotation === 90 ? [v * W, u * H] : g.rotation === 180 ? [(1 - u) * W, v * H] : [(1 - v) * W, (1 - u) * H];
	return { x: g.x + px, y: g.y + py };
}

function hexColor(hex = '#000000') {
	const n = parseInt(hex.replace('#', ''), 16) || 0;
	return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

export function readForm(doc: PDFDocument): FormField[] {
	let fields;
	try {
		fields = doc.getForm().getFields();
	} catch {
		return [];
	}
	const out: FormField[] = [];
	for (const f of fields) {
		const name = f.getName();
		const readOnly = f.isReadOnly();
		if (f instanceof PDFTextField) out.push({ name, kind: 'text', value: f.getText() ?? '', readOnly, multiline: f.isMultiline(), maxLength: f.getMaxLength() });
		else if (f instanceof PDFCheckBox) out.push({ name, kind: 'check', value: f.isChecked(), readOnly });
		else if (f instanceof PDFDropdown) out.push({ name, kind: 'select', value: f.getSelected()[0] ?? '', options: f.getOptions(), readOnly });
		else if (f instanceof PDFRadioGroup) out.push({ name, kind: 'radio', value: f.getSelected() ?? '', options: f.getOptions(), readOnly });
		else if (f instanceof PDFOptionList) out.push({ name, kind: 'list', value: f.getSelected(), options: f.getOptions(), readOnly });
	}
	return out;
}

function fillForm(doc: PDFDocument, values: Record<string, FieldValue>) {
	const form = doc.getForm();
	for (const [name, value] of Object.entries(values)) {
		const f = form.getFieldMaybe(name);
		if (!f || f.isReadOnly()) continue;
		if (f instanceof PDFTextField) {
			const text = String(value);
			const max = f.getMaxLength();
			f.setText(max !== undefined ? text.slice(0, max) : text);
		} else if (f instanceof PDFCheckBox) {
			if (value) f.check();
			else f.uncheck();
		} else if (f instanceof PDFDropdown || f instanceof PDFRadioGroup) {
			if (value) f.select(String(value));
			else f.clear();
		} else if (f instanceof PDFOptionList) {
			const list = Array.isArray(value) ? value : value ? [String(value)] : [];
			if (list.length) f.select(list);
			else f.clear();
		}
	}
}

/** The standard fonts only cover Latin-1-ish text; refuse rather than silently printing “?”. */
function assertWritable(texts: string[], supported: Set<number>) {
	const bad = new Set<string>();
	for (const t of texts) for (const ch of t) if (ch !== '\n' && !supported.has(ch.codePointAt(0)!)) bad.add(ch);
	if (!bad.size) return;
	throw new ToolError(
		`The built-in PDF font can't write “${[...bad].slice(0, 8).join('')}”.`,
		'Typed text and form answers currently support Latin characters. Use a drawn or uploaded signature for other scripts.'
	);
}

export async function applyEdits(
	bytes: Uint8Array,
	name: string,
	opts: { password?: string; items: EditItem[]; values?: Record<string, FieldValue>; flatten?: boolean }
): Promise<Uint8Array> {
	const doc = await loadPdf(bytes, name, opts.password);
	const helvetica = await doc.embedFont(StandardFonts.Helvetica);
	const texts = opts.items.filter((i) => i.kind === 'text' && i.text).map((i) => i.text!);
	for (const v of Object.values(opts.values ?? {})) if (typeof v === 'string') texts.push(v);
	assertWritable(texts, new Set(helvetica.getCharacterSet()));
	if (opts.values && Object.keys(opts.values).length) fillForm(doc, opts.values);
	const dingbats = opts.items.some((i) => i.kind === 'check') ? await doc.embedFont(StandardFonts.ZapfDingbats) : null;
	const images = new Map<Uint8Array, Awaited<ReturnType<PDFDocument['embedPng']>>>();

	for (const item of opts.items) {
		if (item.page < 1 || item.page > doc.getPageCount()) continue;
		const page = doc.getPage(item.page - 1);
		const g = pageGeometry(page);
		const rotate = degrees(g.rotation);
		const color = hexColor(item.color);
		if (item.kind === 'image' && item.png) {
			let img = images.get(item.png);
			if (!img) {
				img = await doc.embedPng(item.png);
				images.set(item.png, img);
			}
			const at = displayToPdf(g, item.x, item.y + item.h);
			page.drawImage(img, { x: at.x, y: at.y, width: item.w, height: item.h, rotate });
		} else if (item.kind === 'check' && dingbats) {
			const size = item.size ?? item.h;
			const at = displayToPdf(g, item.x, item.y + size * 0.85);
			page.drawText('✔', { x: at.x, y: at.y, size, font: dingbats, color, rotate });
		} else if (item.kind === 'text' && item.text) {
			const size = item.size ?? 12;
			item.text.split('\n').forEach((line, i) => {
				// Baseline sits ~1.05em below the top of a 1.4em line box (matches the on-screen editor).
				const at = displayToPdf(g, item.x, item.y + size * (1.05 + i * 1.4));
				page.drawText(line, { x: at.x, y: at.y, size, font: helvetica, color, rotate });
			});
		}
	}
	if (opts.flatten) doc.getForm().flatten();
	return await savePdf(doc);
}
