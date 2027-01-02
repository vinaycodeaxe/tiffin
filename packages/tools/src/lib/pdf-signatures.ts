/**
 * Digital signatures in a PDF that is about to change. A signature only fits the exact file that was signed, so it can't be
 * verified in any changed copy. There, what it shows becomes an ordinary part of the page, and the rest of it goes.
 */
import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRef, PDFStream, type PDFDocument, type PDFObject, type PDFPageLeaf } from '@cantoo/pdf-lib';
import { dropUnused, mayBeSigned, signaturesIn } from './pdf';
import { copyOf, drawOver, pdfNumber } from './pdf-content';
import { areaOf, around, cornersOf, heightOf, IDENTITY, matrixIn, widthOf, type Box, type Matrix } from './pdf-drawing';
import { numbersIn } from './pdf-functions';

const n = PDFName.of;
/** Among the flags of a form field: not shown, and only shown when printed. */
const HIDDEN = 2 | 32;

/** A field can have this from the one it's part of. */
function inherited(field: PDFDict, key: string): PDFObject | undefined {
	const seen = new Set<PDFObject>();
	for (let at: PDFObject | undefined = field; at instanceof PDFDict && !seen.has(at); at = at.lookup(n('Parent'))) {
		const value = at.lookup(n(key));
		if (value) return value;
		seen.add(at);
	}
	return undefined;
}

/** Whether a field, or its place on a page, belongs to a signature. Empty signature fields stay, as somebody can still sign there. */
function isSigned(field: PDFDict): boolean {
	const value = inherited(field, 'V');
	return value instanceof PDFDict && (inherited(field, 'FT') === n('Sig') || value.has(n('ByteRange')));
}

/** The two corners can come in any order. */
function boxIn(corners: PDFObject | undefined): Box {
	const [a = 0, b = 0, c = 0, d = 0] = numbersIn(corners) ?? [];
	return { left: Math.min(a, c), bottom: Math.min(b, d), right: Math.max(a, c), top: Math.max(b, d) };
}

/** What a signature shows, and how that gets to its place on the page. Nothing when it's hidden or has no size. */
function lookOf(field: PDFDict): { form: PDFRef; place: Matrix } | undefined {
	const flags = field.lookup(n('F'));
	const looks = field.lookup(n('AP'));
	if ((flags instanceof PDFNumber && flags.asNumber() & HIDDEN) || !(looks instanceof PDFDict)) return undefined;
	const states = looks.lookup(n('N'));
	const state = field.lookup(n('AS'));
	const [holder, key] = states instanceof PDFDict ? [states, state instanceof PDFName ? state : n('Off')] : [looks, n('N')];
	const [form, look] = [holder.get(key), holder.lookup(key)];
	if (!(form instanceof PDFRef && look instanceof PDFStream)) return undefined;
	// Readers fit the turned form into the field, whatever its own size is.
	const from = around(cornersOf(boxIn(look.dict.lookup(n('BBox')))), matrixIn(numbersIn(look.dict.lookup(n('Matrix')))) ?? IDENTITY);
	const to = boxIn(field.lookup(n('Rect')));
	if (!areaOf(from) || !areaOf(to)) return undefined;
	look.dict.set(n('Subtype'), n('Form'));
	// A layer that can be switched off.
	const layer = field.get(n('OC'));
	if (layer && !look.dict.has(n('OC'))) look.dict.set(n('OC'), layer);
	const [across, down] = [widthOf(to) / widthOf(from), heightOf(to) / heightOf(from)];
	return { form, place: [across, 0, 0, down, to.left - from.left * across, to.bottom - from.bottom * down] };
}

function flattenPage(page: PDFPageLeaf): void {
	const { context } = page;
	const annots = page.lookup(PDFName.Annots);
	if (!(annots instanceof PDFArray)) return;
	const signed = annots.asArray().map((_, i) => annots.lookup(i)).map((annot) => (annot instanceof PDFDict && isSigned(annot) ? annot : undefined));
	if (!signed.some(Boolean)) return;
	page.set(PDFName.Annots, context.obj(annots.asArray().filter((_, i) => !signed[i]) as never));
	const resources = copyOf(context.lookup(page.getInheritableAttribute(PDFName.Resources)), context);
	const forms = copyOf(resources.lookup(n('XObject')), context);
	let drawing = '';
	for (const field of signed) {
		const look = field && lookOf(field);
		if (!look) continue;
		const name = forms.uniqueKey('TiSignature');
		forms.set(name, look.form);
		drawing += `q ${look.place.map(pdfNumber).join(' ')} cm ${name.toString()} Do Q\n`;
	}
	if (!drawing) return;
	resources.set(n('XObject'), forms);
	page.set(PDFName.Resources, resources);
	drawOver(page, new TextEncoder().encode(drawing));
}

/** Takes signatures out of a list of fields, and groups that had nothing else. */
function dropSigned(owner: PDFDict, key: PDFName, seen = new Set<PDFObject>()): void {
	const fields = owner.lookup(key);
	if (!(fields instanceof PDFArray)) return;
	const left = fields.asArray().filter((_, i) => {
		const field = fields.lookup(i);
		if (!(field instanceof PDFDict) || seen.has(field)) return true;
		seen.add(field);
		if (isSigned(field)) return false;
		const parts = field.lookup(n('Kids'));
		if (!(parts instanceof PDFArray) || !parts.size()) return true;
		dropSigned(field, n('Kids'), seen);
		return field.lookup(n('Kids'), PDFArray).size() > 0;
	});
	if (left.length < fields.size()) owner.set(key, owner.context.obj(left as never));
}

/**
 * Whether the file is still as it was when it was signed. Once it has been written anew, such as by merging it with others, a
 * signature isn't where it says it is any more. Then nobody can verify it, and there's nothing to keep the file for.
 */
export function fitsSignature(doc: PDFDocument, file: Uint8Array): boolean {
	return signaturesIn(doc).some((part) => {
		// It covers all up to the < that it starts with, and from behind its >.
		const [, from = 0, to = 0] = numbersIn(part.lookup(n('ByteRange'))) ?? [];
		return to > from && file[from] === 0x3c && file[to - 1] === 0x3e;
	});
}

/** Returns whether the PDF was signed. Everything else in it stays as it is, other form fields too. */
export async function flattenSignatures(doc: PDFDocument): Promise<boolean> {
	const { catalog } = doc;
	const signed = mayBeSigned(doc);
	const parts = signaturesIn(doc);
	const records = ['Perms', 'DSS'].map(n).filter((key) => catalog.has(key));
	if (!parts.length && !records.length) return false;
	for (const { node } of doc.getPages()) flattenPage(node);
	const form = catalog.lookup(n('AcroForm'));
	if (form instanceof PDFDict) {
		dropSigned(form, n('Fields'));
		form.delete(n('SigFlags'));
	}
	for (const key of records) catalog.delete(key);
	// Something else can still lead here, such as the structure of a tagged PDF.
	for (const part of parts) for (const key of part.has(n('FT')) ? ['V', 'ByteRange', 'Type'].map(n) : part.keys()) part.delete(key);
	await dropUnused(doc);
	return signed;
}
