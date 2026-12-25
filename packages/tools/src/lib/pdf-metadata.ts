/** What a PDF says about where it came from: its properties, XMP packets, private data of the app that made it, and photo metadata. */
import { PDFArray, PDFDict, PDFName, PDFRawStream, PDFStream, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib';
import { unzlibSync, zlibSync } from 'fflate';
import { stripMetadata } from './exif';

const n = PDFName.of;

/** Every dictionary in the file. Pictures, fonts, forms and property lists can have metadata of their own. */
function* dictionaries(doc: PDFDocument): Generator<PDFDict> {
	const queue: PDFObject[] = doc.context.enumerateIndirectObjects().map(([, object]) => object);
	for (let item; (item = queue.pop()); ) {
		const dict = item instanceof PDFStream ? item.dict : item;
		if (dict instanceof PDFDict) {
			yield dict;
			for (const value of dict.values()) queue.push(value);
		} else if (dict instanceof PDFArray) for (const value of dict.asArray()) queue.push(value);
	}
}

export interface PdfPhoto {
	jpeg: Uint8Array;
	/** Puts another JPEG in its place. */
	replace: (jpeg: Uint8Array) => void;
}

/** The photos in a PDF. They're whole JPEG files, so a camera's details and the place are often still there. */
export function* photosIn(doc: PDFDocument): Generator<PdfPhoto> {
	for (const [ref, stream] of doc.context.enumerateIndirectObjects()) {
		if (!(stream instanceof PDFRawStream) || stream.dict.lookup(n('Subtype')) !== n('Image')) continue;
		const filter = stream.dict.lookup(n('Filter'));
		const filters = filter instanceof PDFArray ? filter.asArray().map((_, i) => filter.lookup(i)) : [filter];
		// Some programs compress the photo once more.
		const packed = filters.length === 2 && filters[0] === n('FlateDecode');
		if (filters.at(-1) !== n('DCTDecode') || (filters.length > 1 && !packed)) continue;
		let jpeg = stream.contents;
		if (packed)
			try {
				jpeg = unzlibSync(jpeg);
			} catch {
				continue;
			}
		yield { jpeg, replace: (next) => doc.context.assign(ref, PDFRawStream.of(stream.dict, packed ? zlibSync(next) : next)) };
	}
}

/**
 * Removes all of it. This only unlinks what other objects refer to, and pdf-lib writes every object it holds, so call
 * dropUnused() before saving.
 */
export function stripPdfMetadata(doc: PDFDocument): void {
	doc.context.trailerInfo.Info = undefined;
	for (const dict of dictionaries(doc)) for (const key of ['Metadata', 'PieceInfo', 'LastModified']) dict.delete(n(key));
	// An object that pdf-lib couldn't parse may refer to an XMP packet too.
	for (const [ref, object] of doc.context.enumerateIndirectObjects())
		if (object instanceof PDFStream && object.dict.lookup(n('Type')) === n('Metadata')) doc.context.delete(ref);
	for (const { jpeg, replace } of photosIn(doc)) {
		const clean = stripMetadata(jpeg);
		if (clean && clean.length < jpeg.length) replace(clean);
	}
}
