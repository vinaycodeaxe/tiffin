/** What a PDF says about where it came from: its properties, XMP packets, private data of the app that made it, and photo metadata. */
import { decodePDFRawStream, PDFArray, PDFDict, PDFHexString, PDFInvalidObject, PDFName, PDFRawStream, PDFRef, PDFStream, PDFString, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib';
import { ToolError } from '@tiffin/core';
import { isJpeg2000, stripJpeg, stripJpeg2000 } from './exif';
import { dropUnused } from './pdf';

const n = PDFName.of;

/** Every dictionary in the file, in its order, or only those of some objects. Pictures, fonts, forms and property lists can have metadata of their own. */
export function* dictionaries(doc: PDFDocument, only?: Set<PDFRef>): Generator<PDFDict> {
	for (const [ref, object] of doc.context.enumerateIndirectObjects()) {
		if (only && !only.has(ref)) continue;
		const stack: PDFObject[] = [object];
		for (let item; (item = stack.pop()); ) {
			const holder = item instanceof PDFStream ? item.dict : item;
			if (holder instanceof PDFDict) yield holder;
			const values = holder instanceof PDFDict ? holder.values() : holder instanceof PDFArray ? holder.asArray() : [];
			while (values.length) stack.push(values.pop()!);
		}
	}
}

export interface PdfPhoto {
	photo: Uint8Array;
	/** Puts another of the same kind in its place. */
	replace: (photo: Uint8Array) => void;
}

/** Some programs use the short names, which are only meant for pictures inside a page's content. */
const FULL = new Map<PDFObject | undefined, PDFObject>(
	[['DCT', 'DCTDecode'], ['Fl', 'FlateDecode'], ['A85', 'ASCII85Decode'], ['AHx', 'ASCIIHexDecode'], ['LZW', 'LZWDecode'], ['RL', 'RunLengthDecode']].map(([short, full]) => [n(short!), n(full!)])
);

/** The photos in a PDF. They're whole JPEG or JPEG 2000 files, so a camera's details and the place are often still there. */
export function* photosIn(doc: PDFDocument): Generator<PdfPhoto> {
	for (const [ref, stream] of doc.context.enumerateIndirectObjects()) {
		if (!(stream instanceof PDFRawStream) || stream.dict.lookup(n('Subtype')) !== n('Image')) continue;
		const list = (key: string) => {
			const value = stream.dict.lookup(n(key));
			return value instanceof PDFArray ? value.asArray().map((_, i) => value.lookup(i)) : [value];
		};
		const settings = list('DecodeParms');
		const filters = list('Filter').map((name) => FULL.get(name) ?? name);
		const codec = filters.at(-1);
		if (!codec || ![n('DCTDecode'), n('JPXDecode')].includes(codec as PDFName)) continue;
		if (filters.length === 1) {
			yield { photo: stream.contents, replace: (next) => doc.context.assign(ref, PDFRawStream.of(stream.dict, next)) };
			continue;
		}
		// Some programs compress the photo once more or write it as text. Cleaned, it's stored as it is.
		let photo: Uint8Array;
		try {
			const packing = doc.context.obj({ Filter: filters.slice(0, -1), DecodeParms: filters.slice(0, -1).map((_, i) => settings[i] ?? null) });
			photo = decodePDFRawStream(PDFRawStream.of(packing, stream.contents)).decode();
		} catch {
			continue;
		}
		const replace = (next: Uint8Array) => {
			const dict = stream.dict.clone(doc.context);
			const setting = settings[filters.length - 1];
			dict.set(n('Filter'), codec);
			dict.delete(n('DecodeParms'));
			if (setting instanceof PDFDict) dict.set(n('DecodeParms'), setting);
			doc.context.assign(ref, PDFRawStream.of(dict, next));
		};
		yield { photo, replace };
	}
}

/** The photo without its metadata, or as it is if it's too damaged for that. PDF readers ignore which way up a photo says it goes. */
export function plainPhoto(photo: Uint8Array): Uint8Array {
	try {
		return isJpeg2000(photo) ? stripJpeg2000(photo) : stripJpeg(photo, true, false);
	} catch {
		return photo;
	}
}

const isText = (value: PDFObject | undefined): value is PDFString | PDFHexString => value instanceof PDFString || value instanceof PDFHexString;
const decoded = new WeakMap<PDFObject, string>();
/** Names, dates and paths are short. pdf-lib can't decode a very long text, such as a program in a form. */
export function textOf(value: PDFObject | undefined): string {
	if (!isText(value) || value.asString().length > (value instanceof PDFHexString ? 100_000 : 50_000)) return '';
	const text = decoded.get(value) ?? value.decodeText().trim();
	// Many parts can share it.
	decoded.set(value, text);
	return text;
}

/** People choose some of the names in a PDF, such as a link's target, so what a key stands for has to fit too. */
const TELLING: [string, (value: PDFObject | undefined) => boolean][] = [
	['Metadata', (value) => value instanceof PDFInvalidObject || (value instanceof PDFStream && !['Form', 'Image'].some((kind) => value.dict.lookup(n('Subtype')) === n(kind)))],
	['PieceInfo', (value) => value instanceof PDFDict],
	['LastModified', isText],
	// LaTeX notes them for each figure.
	['PTEX.InfoDict', (value) => value instanceof PDFDict],
	['PTEX.FileName', isText]
];

/** What a document says about itself. */
export const PROPERTIES = ['Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer', 'CreationDate', 'ModDate'] as const;

/**
 * The properties of documents that this one was made from. Acrobat keeps them when it combines files and next to pictures,
 * and LaTeX for each figure.
 */
export function propertiesInside(doc: PDFDocument): PDFDict[] {
	const found = new Set<PDFDict>();
	const seen = new Set<PDFDict>();
	for (const dict of dictionaries(doc)) {
		// Pages can share a list.
		const list = dict.lookup(n('Properties'));
		const lists = list instanceof PDFDict && !seen.has(list) ? list.values() : [];
		if (list instanceof PDFDict) seen.add(list);
		for (const value of [dict.get(n('Info')), dict.get(n('PTEX.InfoDict')), ...lists]) {
			const about = doc.context.lookup(value);
			if (about instanceof PDFDict && ['Author', 'Creator', 'Producer', 'CreationDate', 'ModDate'].some((key) => isText(about.lookup(n(key))))) found.add(about);
		}
	}
	return [...found];
}

/** Removes all of it, with the objects that only it used. Fails when a part of the file can't be opened, because that may hold some too. */
export async function stripPdfMetadata(doc: PDFDocument): Promise<void> {
	doc.context.trailerInfo.Info = undefined;
	for (const about of propertiesInside(doc)) for (const key of PROPERTIES) about.delete(n(key));
	for (const dict of dictionaries(doc)) for (const [key, tells] of TELLING) if (tells(dict.lookup(n(key)))) dict.delete(n(key));
	// An object that pdf-lib couldn't parse may refer to an XMP packet too.
	for (const [ref, object] of doc.context.enumerateIndirectObjects())
		if (object instanceof PDFStream && object.dict.lookup(n('Type')) === n('Metadata')) doc.context.delete(ref);
	for (const { photo, replace } of photosIn(doc)) {
		const clean = plainPhoto(photo);
		if (clean.length < photo.length) replace(clean);
	}
	if (!(await dropUnused(doc)))
		throw new ToolError('Part of this PDF can’t be read, so its metadata can’t be removed.', 'The file may be damaged or not really a PDF. Try re-saving it from the app that made it.');
}

/** Takes back a PDF's claim to be made for archives (PDF/A), whose rules don't allow passwords. Says whether it had one. */
export function dropArchiveClaim({ catalog, context }: PDFDocument): boolean {
	const ref = catalog.get(n('Metadata'));
	const packet = context.lookup(ref);
	if (!(ref instanceof PDFRef && packet instanceof PDFRawStream)) return false;
	try {
		const xml = new TextDecoder().decode(decodePDFRawStream(packet).decode());
		const plain = xml.replace(/<(pdfaid:\w+)[^<>]*>[^<]*<\/\1\s*>|\spdfaid:\w+\s*=\s*(?:"[^"]*"|'[^']*')/g, '');
		if (plain === xml) return false;
		context.assign(ref, context.stream(new TextEncoder().encode(plain), { Type: 'Metadata', Subtype: 'XML' }));
		return true;
	} catch {
		return false;
	}
}
