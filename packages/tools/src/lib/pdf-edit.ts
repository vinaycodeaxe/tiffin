/** Fill forms and stamp text / signatures onto PDFs (used by the Edit & Sign studio). */
import {
	cmyk,
	degrees,
	grayscale,
	PDFBool,
	PDFCheckBox,
	PDFDropdown,
	PDFHexString,
	PDFName,
	PDFOptionList,
	PDFRadioGroup,
	PDFTextField,
	rgb,
	StandardFonts,
	type Color,
	type PDFDocument,
	type PDFField,
	type PDFPage
} from '@cantoo/pdf-lib';
import { phrase, ToolError } from '@tiffin/core';
import { loadPdf, savePdf } from './pdf';
import { flattenSignatures } from './pdf-signatures';
import { isWinAnsi, pdfTextFonts, type AssetContext, type PdfTextFonts } from './pdf-text';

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

/** PDF readers display the crop intersected with the media box. */
export function visiblePage(page: PDFPage, index: number) {
	const unusable = () => new ToolError(
		phrase('Page {index} has an invalid printable area or rotation.', { index: index + 1 }),
		'Try re-saving this PDF.'
	);
	let crop: PageGeometry;
	let media: ReturnType<PDFPage['getMediaBox']>;
	try {
		crop = pageGeometry(page);
		media = page.getMediaBox();
	} catch {
		throw unusable();
	}
	const left = Math.max(crop.x, media.x);
	const bottom = Math.max(crop.y, media.y);
	const right = Math.min(crop.x + crop.width, media.x + media.width);
	const top = Math.min(crop.y + crop.height, media.y + media.height);
	const { rotation } = crop;
	if (![left, bottom, right, top].every(Number.isFinite) || right <= left || top <= bottom || rotation % 90 !== 0) throw unusable();
	const geometry = { x: left, y: bottom, width: right - left, height: top - bottom, rotation };
	return { box: { left, bottom, right, top }, rotation, geometry, ...displaySize(geometry) };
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

/** PDF user-space point → display point, the other way round. */
export function pdfToDisplay(g: PageGeometry, x: number, y: number): { x: number; y: number } {
	const px = x - g.x;
	const py = y - g.y;
	const [dx, dy] = g.rotation === 0 ? [px, g.height - py] : g.rotation === 90 ? [py, px] : g.rotation === 180 ? [g.width - px, py] : [g.height - py, g.width - px];
	return { x: dx, y: dy };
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

/** The colour in a field's default appearance ("0 g", "1 0 0 rg" or "0 0 0 1 k"). */
function appearanceColor(da: string): Color {
	const n = (s: string) => Math.min(1, Math.max(0, Number(s) || 0));
	const m = /([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+k\b/.exec(da) ?? /([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+rg\b/.exec(da) ?? /([\d.]+)\s+g\b/.exec(da);
	if (!m) return grayscale(0);
	if (m.length === 5) return cmyk(n(m[1]!), n(m[2]!), n(m[3]!), n(m[4]!));
	if (m.length === 4) return rgb(n(m[1]!), n(m[2]!), n(m[3]!));
	return grayscale(n(m[1]!));
}

/**
 * Shows a field's value in a script the standard fonts lack: pdf-lib would redraw the field in Helvetica,
 * so the value is set directly and each widget gets an appearance drawn with Tiffin's fonts (kept when
 * the form is flattened).
 */
function shapedField(field: PDFTextField | PDFDropdown, text: string, fonts: PdfTextFonts) {
	const acro = field.acroField;
	if (field instanceof PDFTextField) field.acroField.setValue(PDFHexString.fromText(text));
	else field.acroField.setValues([PDFHexString.fromText(text)]);
	const da = acro.getDefaultAppearance() ?? '';
	const fixed = Number(/([\d.]+)\s+Tf\b/.exec(da)?.[1] ?? 0);
	const color = appearanceColor(da);
	const multiline = field instanceof PDFTextField && field.isMultiline();
	const quadding = field instanceof PDFTextField ? (field.acroField.getQuadding() ?? 0) : 0;
	const align = quadding === 1 ? 'center' : quadding === 2 ? 'right' : 'left';
	for (const widget of acro.getWidgets()) {
		const { width, height } = widget.getRectangle();
		const pad = 2 + (widget.getBorderStyle()?.getWidth() ?? 1);
		const inner = Math.max(1, width - pad * 2);
		const innerHeight = Math.max(1, height - pad * 2);
		// The field's size (12 when it leaves the size to the reader), made smaller when the answer wouldn't fit.
		let size = Math.min(fixed > 0 ? fixed : 12, multiline ? innerHeight : innerHeight * 0.8);
		let ref;
		if (multiline) {
			while (size > 4 && fonts.wrap(text, size, inner).length * size * 1.2 > innerHeight) size = Math.max(4, size * 0.9);
			ref = fonts.appearance!(text, { x: pad, y: height - pad - size * 0.95, size, color, maxWidth: inner, align, lineHeight: size * 1.2 }, { width, height });
		} else {
			let w = fonts.measure(text, size);
			if (w > inner) {
				size = Math.max(4, (size * inner) / w);
				w = fonts.measure(text, size);
			}
			const x = align === 'center' ? (width - w) / 2 : align === 'right' ? width - pad - w : pad;
			ref = fonts.appearance!(text, { x, y: height / 2 - size * 0.35, size, color }, { width, height });
		}
		widget.setNormalAppearance(ref);
	}
}

function fillForm(doc: PDFDocument, values: Record<string, FieldValue>, fonts: PdfTextFonts) {
	const form = doc.getForm();
	for (const [name, value] of Object.entries(values)) {
		const f = form.getFieldMaybe(name);
		if (!f || f.isReadOnly()) continue;
		if (f instanceof PDFTextField) {
			const text = String(value);
			const max = f.getMaxLength();
			const kept = max !== undefined ? text.slice(0, max) : text;
			if (fonts.shaped && !isWinAnsi(kept)) shapedField(f, kept, fonts);
			else f.setText(kept);
		} else if (f instanceof PDFCheckBox) {
			if (value) f.check();
			else f.uncheck();
		} else if (f instanceof PDFDropdown && value && fonts.shaped && !isWinAnsi(String(value))) {
			shapedField(f, String(value), fonts);
		} else if (f instanceof PDFDropdown || f instanceof PDFRadioGroup) {
			if (value) f.select(String(value));
			else f.clear();
		} else if (f instanceof PDFOptionList) {
			const list = Array.isArray(value) ? value : value ? [String(value)] : [];
			if (fonts.shaped && !list.concat(f.getOptions()).every(isWinAnsi)) {
				// pdf-lib can't redraw a list in other scripts: set the choice and let readers draw it.
				f.acroField.setValues(list.map((v) => PDFHexString.fromText(v)));
				form.acroForm.dict.set(PDFName.of('NeedAppearances'), PDFBool.True);
			} else if (list.length) f.select(list);
			else f.clear();
		}
	}
	// Text already in fields without an appearance (readers were to draw it) would be redrawn in Helvetica.
	if (fonts.shaped)
		for (const f of form.getFields())
			if (f instanceof PDFTextField && !(f.getName() in values) && f.needsAppearancesUpdate()) {
				const text = f.getText() ?? '';
				if (!isWinAnsi(text)) shapedField(f, text, fonts);
			}
}

/** Existing field text that will be drawn again (fields without an appearance). */
function unsettledFieldTexts(doc: PDFDocument, values: Record<string, FieldValue>): string[] {
	let fields;
	try {
		fields = doc.getForm().getFields();
	} catch {
		return [];
	}
	return fields.flatMap((f) => (f instanceof PDFTextField && !(f.getName() in values) && f.needsAppearancesUpdate() ? [f.getText() ?? ''] : []));
}

/**
 * Draws the answers a form leaves to the reader to draw, as they'd be lost in copies of its pages. Returns
 * false when some couldn't be, for example in a script Tiffin has no font for.
 */
export async function drawAnswers(doc: PDFDocument, assets: AssetContext): Promise<boolean> {
	const all = doc.catalog.getAcroForm()?.dict.lookup(PDFName.of('NeedAppearances')) === PDFBool.True;
	const todo: { field: PDFField; text: string }[] = [];
	let done = true;
	try {
		for (const field of doc.getForm().getFields()) {
			const typed = field instanceof PDFTextField || field instanceof PDFDropdown;
			if (!field.needsAppearancesUpdate() && !(all && typed)) continue;
			try {
				todo.push({ field, text: field instanceof PDFTextField ? (field.getText() ?? '') : field instanceof PDFDropdown ? field.getSelected().join(' ') : '' });
			} catch {
				done = false;
			}
		}
	} catch {
		return false;
	}
	if (!todo.length) return done;
	const fonts = await pdfTextFonts(doc, assets, todo.map((t) => t.text));
	const helvetica = await doc.embedFont(StandardFonts.Helvetica);
	for (const { field, text } of todo)
		try {
			if (isWinAnsi(text)) field.defaultUpdateAppearances(helvetica);
			else if (fonts.shaped && !fonts.unsupported([text]).length) shapedField(field as PDFTextField | PDFDropdown, text, fonts);
			else done = false;
		} catch {
			done = false;
		}
	return done;
}

export async function applyEdits(
	bytes: Uint8Array,
	name: string,
	opts: {
		password?: string;
		items: EditItem[];
		values?: Record<string, FieldValue>;
		flatten?: boolean;
		/** Where Tiffin's fonts load from: needed for text beyond the standard fonts (Indian scripts, ₹). */
		assets?: AssetContext;
	}
): Promise<Uint8Array> {
	const doc = await loadPdf(bytes, name, opts.password);
	await flattenSignatures(doc);
	const values = opts.values ?? {};
	const texts = opts.items.filter((i) => i.kind === 'text' && i.text).map((i) => i.text!);
	for (const v of Object.values(values)) texts.push(...(Array.isArray(v) ? v : typeof v === 'string' ? [v] : []));
	if (Object.keys(values).length || opts.flatten) texts.push(...unsettledFieldTexts(doc, values));
	const fonts = await pdfTextFonts(doc, opts.assets, texts);
	const missing = fonts.unsupported(texts);
	if (missing.length)
		throw new ToolError(
			phrase('Tiffin’s fonts can’t write “{value}”.', { value: missing.slice(0, 8).join('') }),
			fonts.shaped
				? 'Typed text and form answers can use Latin letters, India’s scripts and common symbols. Use a drawn or uploaded signature for anything else.'
				: 'Typed text and form answers currently support Latin characters. Use a drawn or uploaded signature for other scripts.'
		);
	if (Object.keys(values).length) fillForm(doc, values, fonts);
	else if (opts.flatten && fonts.shaped) fillForm(doc, {}, fonts);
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
				fonts.draw(page, line, { x: at.x, y: at.y, size, color, rotate: g.rotation });
			});
		}
	}
	if (opts.flatten) doc.getForm().flatten();
	return await savePdf(doc);
}
