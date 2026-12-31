/** Finds what stays in a PDF: dates of comments, links to files on a computer, attachments and more. */
import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNumber, PDFString, type PDFDocument, type PDFObject, type PDFPage } from '@cantoo/pdf-lib';
import { mayBeSigned, reachable } from './pdf';
import { dictionaries, textOf } from './pdf-metadata';
import { PATH, Remains, shownPath, type Finding } from './remains';

const n = PDFName.of;
/** Among the flags of a comment or a form field. */
const HIDDEN = 2;
/** Where a path is part of what people read. */
const READ = new Set(['Contents', 'RC', 'V', 'DV', 'TU', 'Alt', 'ActualText'].map(n));
const ADDRESS = new Set(['URI', 'F', 'UF'].map(n));

/** Its name is there on its own, or as part of a description. */
const fileName = (file: PDFObject | undefined): string => (file instanceof PDFDict ? textOf(file.lookup(n('UF'))) || textOf(file.lookup(n('F'))) : textOf(file));

/** D:20260304050607Z is 2026-03-04. */
const dayOf = (date: PDFObject | undefined): string => /^D:\d{8}/.exec(textOf(date))?.[0].replace(/D:(....)(..)(..)/, '$1-$2-$3') ?? '';

/** Data that isn't text, such as a picture's colours. */
const isData = (text: string) => /[^\P{Cc}\t\r\n]/u.test(text);

function pathIn(value: PDFObject | undefined): string | undefined {
	// Quick to rule out, as for nearly all texts.
	if (!(value instanceof PDFHexString || (value instanceof PDFString && /[:\\]/.test(value.asString())))) return undefined;
	// Some programs end a text with a zero.
	const text = textOf(value).replace(/(^|[^\0])\0+$/, '$1');
	return isData(text) ? undefined : PATH.exec(text)?.[0];
}

/** Printers get a few points more than the page on each side. */
function isCropped(page: PDFPage): boolean {
	try {
		const all = page.getMediaBox();
		const shown = page.getCropBox();
		return Math.max(shown.x - all.x, shown.y - all.y, all.x + all.width - shown.x - shown.width, all.y + all.height - shown.y - shown.height) > 9;
	} catch {
		return false;
	}
}

export function pdfRemains(doc: PDFDocument): Finding[] {
	const remains = new Remains();
	remains.count('cropped', doc.getPages().filter(isCropped).length);
	const layers = doc.catalog.lookup(n('OCProperties'));
	const shown = layers instanceof PDFDict ? layers.lookup(n('D')) : undefined;
	const off = shown instanceof PDFDict ? shown.lookup(n('OFF')) : undefined;
	if (off instanceof PDFArray) remains.count('objects', off.size());
	if (mayBeSigned(doc)) remains.mark('signature');
	const rights = doc.catalog.lookup(n('Perms'));
	// Adobe signs forms that its free reader may save. That says nothing about people.
	const adobe = rights instanceof PDFDict ? rights.lookup(n('UR3')) : undefined;
	const seen = new Set<PDFObject>();
	// What nothing uses goes.
	for (const dict of dictionaries(doc, reachable(doc.context, [doc.context.trailerInfo.Root]))) {
		remains.add('dates', dayOf(dict.lookup(n('M'))));
		// Comments, form fields and links have a place on the page.
		if (dict.has(n('Rect'))) {
			remains.add('dates', dayOf(dict.lookup(n('CreationDate'))));
			const flags = dict.lookup(n('F'));
			if (flags instanceof PDFNumber && flags.asNumber() & HIDDEN && dict.lookup(n('Subtype')) !== n('Popup')) remains.count('objects', 1);
		}
		if (dict.has(n('ByteRange')) && dict !== adobe) for (const key of ['Name', 'ContactInfo', 'Location', 'Reason']) remains.add('signature', textOf(dict.lookup(n(key))));
		if (dict.has(n('EF'))) {
			remains.mark('files').add(fileName(dict));
			continue;
		}
		const action = dict.lookup(n('S'));
		if (action === n('GoToR') || action === n('Launch')) remains.add('links', shownPath(fileName(dict.lookup(n('F')))));
		for (const [key, entry] of dict.entries()) {
			if (READ.has(key)) continue;
			const item = doc.context.lookup(entry);
			if (item instanceof PDFArray && seen.has(item)) continue;
			if (item instanceof PDFArray) seen.add(item);
			for (const text of item instanceof PDFArray ? item.asArray() : [item]) {
				const path = pathIn(text);
				if (path) remains.add(ADDRESS.has(key) ? 'links' : 'paths', shownPath(path));
			}
		}
	}
	return remains.findings();
}
