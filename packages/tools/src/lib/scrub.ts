/** Find and remove hidden metadata in PDFs, Office documents (DOCX/XLSX/PPTX) and photos. */
import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFStream, PDFString } from '@cantoo/pdf-lib';
import { formatBytes, phrase, renderMessage, ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { readMetadata, stripMetadata, type ExifSummary } from './exif';
import { OfficeRemains, XL_COMMENTS } from './office-remains';
import { loadPdf, mayBeSigned, peoplesSignatures, savePdf } from './pdf';
import { dictionaries, photosIn, propertiesInside, PROPERTIES, stripPdfMetadata, textOf } from './pdf-metadata';
import { pdfRemains } from './pdf-remains';
import { flattenSignatures } from './pdf-signatures';
import { daysOf, shownPath, someOf, type Finding, type Remains } from './remains';
import { videoDetails, withoutVideoDetails } from './video-details';
import { elementsOf, replaceElements, xmlText } from './xml';
export { xmlText } from './xml';

export type { Finding };
/** The same for two that say the same. */
export const keyOf = ({ label, value }: Finding) => `${label}: ${renderMessage(value)}`;

export type ScrubKind = 'pdf' | 'office' | 'image';

export const SCRUB_TYPES = [
	'application/pdf',
	'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	'application/vnd.openxmlformats-officedocument.presentationml.presentation',
	'image/jpeg',
	'image/png',
	'image/webp'
];

export function scrubKind(type: string): ScrubKind | null {
	if (type === 'application/pdf') return 'pdf';
	if (/officedocument\.(wordprocessingml|spreadsheetml|presentationml)/.test(type)) return 'office';
	if (/^image\/(jpeg|png|webp)$/.test(type)) return 'image';
	return null;
}

// ── Photos ─────────────────────────────────────────────────────────────────

/** Anything personal in a photo's metadata (orientation alone doesn't count). */
export function photoFindings(m: ExifSummary): Finding[] {
	const out: Finding[] = [];
	const add = (label: string, value: UiMessage | undefined) => value && out.push({ label, value });
	if (m.gps) add(uiLabel('GPS location'), `${m.gps.lat.toFixed(5)}, ${m.gps.lon.toFixed(5)}`);
	add(uiLabel('Camera model'), m.camera);
	add(uiLabel('Lens'), m.lens);
	add(uiLabel('Camera serial number'), m.serial);
	add(uiLabel('Date taken'), m.date);
	add(uiLabel('Software'), m.software);
	add(uiLabel('Artist'), m.artist);
	add(uiLabel('Copyright'), m.copyright);
	if (m.xmp) add('XMP metadata', phrase('present'));
	if (m.iptc) add('IPTC metadata', phrase('present'));
	if (m.comments) add(uiLabel('Comments'), String(m.comments));
	if (m.textChunks.length) add(uiLabel('Text fields'), m.textChunks.join(', '));
	if (m.after) add(uiLabel('Data after the picture'), formatBytes(m.after));
	return out;
}

const EMBEDDED = uiLabel('Metadata in embedded photos');
export const SIGNATURE = uiLabel('Digital signature');

/** How many of a document's photos or videos have metadata, or nothing if none do. */
function counted(all: { any: boolean; place: boolean }[]): UiMessage {
	const found = all.filter(({ any }) => any);
	const located = found.filter(({ place }) => place).length;
	if (located) return phrase('{count} ({located} with GPS location)', { count: found.length, located });
	return found.length ? String(found.length) : '';
}
const embedded = (photos: Uint8Array[]) => counted(photos.map(readMetadata).map((m) => ({ any: photoFindings(m).length > 0, place: !!m.gps })));

// ── Office (OOXML) ─────────────────────────────────────────────────────────

const CORE_FIELDS: Record<string, string> = {
	creator: uiLabel('Author'),
	lastModifiedBy: uiLabel('Last edited by'),
	title: 'Title',
	subject: uiLabel('Document subject'),
	keywords: 'Keywords',
	description: uiLabel('Comments'),
	category: 'Category',
	contentStatus: uiLabel('Status'),
	identifier: uiLabel('Identifier'),
	version: uiLabel('Version'),
	revision: uiLabel('Revision number'),
	created: uiLabel('Created on'),
	modified: uiLabel('Modified on'),
	lastPrinted: uiLabel('Last printed')
};

/** Extended properties that identify people, organisations or machines. */
const APP_FIELDS: Record<string, string> = {
	Company: 'Company',
	Manager: uiLabel('Manager'),
	Template: uiLabel('Template'),
	HyperlinkBase: uiLabel('Hyperlink base'),
	TotalTime: uiLabel('Total editing time')
};

function fieldFindings(xml: string, fields: Record<string, string>): Finding[] {
	const out: Finding[] = [];
	for (const [tag, label] of Object.entries(fields)) {
		const value = xmlText(elementsOf(xml, tag)[0]?.inside ?? '');
		if (value && !(tag === 'TotalTime' && value === '0')) out.push({ label, value: tag === 'TotalTime' ? `${value} min` : value });
	}
	return out;
}

const attrValues = (xml: string, attr: string) => [...xml.matchAll(new RegExp(`(?:^|\\s)${attr}="([^"]*)"`, 'g'))].map((m) => xmlText(m[1]!)).filter(Boolean);

/** Where a document says that it has its main part or some of its properties, and the usual place. Not every program uses that. */
function partsOf(files: Record<string, Uint8Array>, type: 'officeDocument' | 'core-properties' | 'extended-properties' | 'custom-properties', usual?: string): string[] {
	const links = files['_rels/.rels'] ? strFromU8(files['_rels/.rels']) : '';
	const linked = [...links.matchAll(LINK)].flatMap(([link]) => (link.includes(`/${type}"`) ? attrValues(link, 'Target') : [])).map((path) => path.replace(/^\//, ''));
	return [...new Set([...linked, ...(usual ? [usual] : [])])].filter((path) => files[path]);
}

const PLACEHOLDER = uiLabel('Author');
const OFFICE_XML = /^(word|xl|ppt)\/.+\.xml$/i;
const THUMBNAIL = /^docProps\/thumbnail\.\w+$/i;

// These find a whole tag and nothing else. A small file made for it could keep more than that busy for minutes.
const WORKBOOK = /^xl\/workbook\d*\.xml$/i;
/** Excel writes down in which folder it saved a workbook, usually with the user's name. */
const FOLDER = /<(?:\w+:)?absPath\b[^<>]*>(?:\s*<\/(?:\w+:)?absPath>)?/g;
const EMPTY_CHOICE = /<mc:AlternateContent\b[^<>]*>\s*<mc:Choice\b[^<>]*>\s*<\/mc:Choice>\s*<\/mc:AlternateContent>/g;
const LINK = /<(?:\w+:)?Relationship\b[^<>]*>(?:\s*<\/(?:\w+:)?Relationship>)?/g;
const PART_TYPE = /<(?:\w+:)?Override\b[^<>]*>(?:\s*<\/(?:\w+:)?Override>)?/g;
/** From a part to its printer, and to the template that Word made it from. */
const LINK_TYPE = /\sType="[^"]*\/(printerSettings|attachedTemplate)"/;
/** The last one makes Word take over the template's styles. Without this template, that could be any other's. */
const LINK_IN_WORD = /<(?:\w+:)?(printerSettings|attachedTemplate|linkStyles)\b[^<>]*>(?:\s*<\/(?:\w+:)?\1>)?/g;
/** Text that shows a property, such as the title on a cover page. */
const BINDING = /<(?:\w+:)?dataBinding\b[^<>]*>(?:\s*<\/(?:\w+:)?dataBinding>)?/g;
const TO_PROPERTY = /xpath="[^"]*(?:coreProperties|documentManagement|LongProperties|[:/]Properties)\b/;
const PAGE_SETUP = /<(?:\w+:)?pageSetup\b[^<>]*>/g;
const PRINTER = /^(?:word|xl|ppt)\/(?:.+\/)?printerSettings\d*\.bin$/i;
const CUSTOM_XML = /^customXml\/item\d*\.xml$/i;
/** Who wrote comments in Excel's threads and in PowerPoint. */
const WRITERS = /^(?:xl\/persons\/person|ppt\/(?:comment)?authors)\.xml$/i;
/** Its sheets aren't read here, and point at the printer. */
const isBinary = (files: Record<string, Uint8Array>) => !!files['xl/workbook.bin'];

/** Windows' own settings of a printer begin with its name, in 32 letters of two bytes. */
const printerName = (data: Uint8Array) => (data[0]! > 31 && !data[1] ? new TextDecoder('utf-16le').decode(data.subarray(0, 64)).split('\0')[0]! : '');

/** Where what SharePoint knows about a document is, such as who it's shared with. */
function sharePoint(xml: string): [from: number, to: number] | undefined {
	const start = /<(documentManagement|LongProperties)\b[^<>]*>/.exec(xml);
	const from = start ? start.index + start[0].length : 0;
	const to = start ? xml.lastIndexOf(`</${start[1]}>`) : 0;
	return to > from ? [from, to] : undefined;
}

/** How much more a document can unpack to, with the documents inside it, such as the workbook behind a chart. */
interface Budget {
	files: number;
	bytes: number;
	/** How many documents this one is inside of. */
	depth: number;
}
const MAX_FILES = 20_000;
const budget = (): Budget => ({ files: MAX_FILES, bytes: 1024 ** 3, depth: 0 });

function unzipOffice(bytes: Uint8Array, left: Budget): Record<string, Uint8Array> {
	try {
		const files = unzipSync(bytes, {
			filter: (f) => {
				left.bytes -= f.originalSize;
				if (--left.files < 0 || left.bytes < 0) throw new ToolError('This document expands to more than 1 GB.', 'It may be damaged or a zip bomb.');
				return true;
			}
		});
		// Some old programs write xl\workbook.xml, which Excel understands too.
		const usual = (path: string) => path.replace(/\\/g, '/');
		return Object.fromEntries(Object.entries(files).map(([path, data]) => [files[usual(path)] ? path : usual(path), data]));
	} catch (e) {
		if (e instanceof ToolError) throw e;
		throw new ToolError('Couldn’t open this Office document.', 'It may be damaged or password-protected, or an old .doc/.xls/.ppt file (save it as .docx/.xlsx/.pptx first).');
	}
}

const ENCLOSED = /(?:^|\/)(?:media|embeddings)\//i;
/** Drawings and simple pictures, which don't come from a camera, and captions. */
const SIMPLE = /\.(?:gif|bmp|dib|em[fz]|wm[fz]|svgz?|ico|wdp|jxr|vtt|xml|rels)$/i;
/** Every Word, Excel and PowerPoint document has one of these. */
const MAIN = /^(?:word\/document|xl\/workbook|ppt\/presentation)\d*\.xml$/i;

/** The names of the files in a zip. Nothing is unpacked. */
function namesIn(zip: Uint8Array): string[] {
	const names: string[] = [];
	try {
		unzipSync(zip, {
			filter: ({ name }) => {
				if (names.push(name) > MAX_FILES) throw new RangeError();
				return false;
			}
		});
	} catch {
		// It's damaged, no zip at all, or has far too many.
	}
	return names;
}

/** What a file inside a document is. That goes by its content, as it can be anywhere and have any name. */
function enclosedKind(path: string, data: Uint8Array): 'photo' | 'video' | 'document' | 'other' | undefined {
	if (path.endsWith('/') || THUMBNAIL.test(path)) return undefined;
	const start = String.fromCharCode(...data.subarray(0, 12));
	if (/^(?:\xff\xd8\xff|\x89PNG|RIFF[^]{4}WEBP)/.test(start)) return 'photo';
	if (/^[^]{4}(?:ftyp|moov|mdat|wide|free|skip|pnot)/.test(start)) return 'video';
	// Not an OpenDocument file or any other zip, and none with a password.
	if (start.startsWith('PK\x03\x04') && !(data[6]! & 1) && namesIn(data).includes('[Content_Types].xml')) return 'document';
	return ENCLOSED.test(path) && !SIMPLE.test(path) ? 'other' : undefined;
}
const enclosed = (files: Record<string, Uint8Array>) =>
	Object.entries(files).flatMap(([path, data]) => {
		const kind = enclosedKind(path, data);
		return kind ? [{ path, data, kind }] : [];
	});

export function inspectOffice(bytes: Uint8Array, left = budget(), outer?: Remains): Finding[] {
	const files = unzipOffice(bytes, left);
	const text = (path: string) => strFromU8(files[path]!);
	const out = [
		...partsOf(files, 'core-properties', 'docProps/core.xml').flatMap((path) => fieldFindings(text(path), CORE_FIELDS)),
		...partsOf(files, 'extended-properties', 'docProps/app.xml').flatMap((path) => fieldFindings(text(path), APP_FIELDS))
	];
	const custom = partsOf(files, 'custom-properties', 'docProps/custom.xml').flatMap((path) => [...text(path).matchAll(/<(?:\w+:)?property\s[^<>]*>/g)].flatMap(([tag]) => attrValues(tag, 'name')));
	const people = new Set<string>();
	const paths = new Set<string>();
	const printers = new Set<string>();
	const remains = new OfficeRemains();
	let rsids = 0;
	for (const [path, data] of Object.entries(files)) {
		remains.see(path);
		if (PRINTER.test(path)) printers.add(printerName(data));
		if (!/\.(?:xml|rels|vml|svg)$/i.test(path)) continue;
		const xml = strFromU8(data);
		remains.read(path, xml);
		if (CUSTOM_XML.test(path)) {
			const known = xml.slice(...(sharePoint(xml) ?? [0, 0])).replace(/<!\[CDATA\[|\]\]>|<[^<>]*>/g, ' ');
			custom.push(xmlText(known).replace(/\s+/g, ' ').trim());
		}
		if (path.endsWith('.rels'))
			for (const [link] of xml.matchAll(LINK)) if (LINK_TYPE.exec(link)?.[1] === 'attachedTemplate') for (const target of attrValues(link, 'Target')) paths.add(shownPath(target));
		if (!OFFICE_XML.test(path)) continue;
		if (WORKBOOK.test(path)) for (const [tag] of xml.matchAll(FOLDER)) for (const folder of attrValues(tag, 'url')) paths.add(folder);
		for (const a of attrValues(xml, 'w:author')) people.add(a);
		if (path === 'word/people.xml') for (const a of attrValues(xml, 'w15:author')) people.add(a);
		if (XL_COMMENTS.test(path)) for (const { inside } of elementsOf(xml, 'author')) people.add(xmlText(inside));
		if (WRITERS.test(path)) for (const a of attrValues(xml, path.startsWith('xl/') ? 'displayName' : 'name')) people.add(a);
		if (path === 'word/settings.xml') rsids = (xml.match(/<w:rsid\b/g) ?? []).length;
	}
	const list = (label: string, values: Iterable<string>) => {
		const value = [...values].filter(Boolean).join(', ');
		if (value) out.push({ label, value });
	};
	list(uiLabel('Custom properties'), custom);
	list(uiLabel('File path'), paths);
	if (printers.size) out.push({ label: uiLabel('Printer'), value: [...printers].filter(Boolean).join(', ') || phrase('present'), ...(isBinary(files) && { stays: true }) });
	people.delete(PLACEHOLDER);
	people.delete('');
	if (people.size) out.push({ label: 'Comment & tracked-change authors', value: [...people].join(', ') });
	if (rsids) out.push({ label: 'Editing-session IDs (rsid)', value: String(rsids) });
	if (Object.keys(files).some((p) => THUMBNAIL.test(p))) out.push({ label: 'Thumbnail', value: phrase('Preview image of the first page') });
	const parts = enclosed(files);
	const photos = embedded(parts.filter(({ kind }) => kind === 'photo').map(({ data }) => data));
	if (photos) out.push({ label: EMBEDDED, value: photos });
	const details: { any: boolean; place: boolean }[] = [];
	for (const { path, data, kind } of parts) {
		const name = path.slice(path.lastIndexOf('/') + 1);
		if (kind === 'other') remains.add('unknown', name);
		if (kind === 'video') {
			const found = videoDetails(data);
			if (found) details.push(found);
			if (!found || found.unsure) remains.add('unknown', name);
		}
		if (kind === 'document') {
			const inside = insideOf(data, left, (part, budget) => inspectOffice(part, budget, remains));
			// A Visio drawing or a binary workbook has parts that aren't read here.
			if (!inside || !namesIn(data).some((part) => MAIN.test(part))) remains.add('unknown', name);
			else remains.add('files', name);
			out.push(...(inside ?? []));
		}
	}
	const videos = counted(details);
	if (videos) out.push({ label: uiLabel('Metadata in embedded videos'), value: videos });
	const names = Object.keys(files);
	if (!outer && !names.some((path) => MAIN.test(path))) remains.add('unknown', (partsOf(files, 'officeDocument')[0] ?? names[0] ?? '').split('/').at(-1)!);
	remains.close();
	if (outer) outer.join(remains);
	else out.push(...remains.findings());
	return [...new Map(out.map((found) => [keyOf(found), found])).values()];
}

/** Does something with a document inside of another one. Nothing if it can't be read. */
function insideOf<T>(data: Uint8Array, left: Budget, use: (data: Uint8Array, left: Budget) => T): T | undefined {
	if (left.depth > 3) return undefined;
	left.depth++;
	try {
		return use(data, left);
	} catch (e) {
		if (e instanceof ToolError && left.bytes >= 0 && left.files >= 0) return undefined;
		throw e;
	} finally {
		left.depth--;
	}
}

/** Unchanged, byte for byte, if there's nothing to change. */
function rewritten(data: Uint8Array, change: (text: string) => string): Uint8Array {
	const text = strFromU8(data);
	const next = change(text);
	return next === text ? data : strToU8(next);
}

const EMPTY_CORE =
	'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n' +
	'<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"></cp:coreProperties>';

/** Remove document properties, custom properties, thumbnails, author names, paths, printers, rsids and the metadata of photos, videos and documents inside. */
export function scrubOffice(bytes: Uint8Array, left = budget()): Uint8Array {
	const files = unzipOffice(bytes, left);
	const custom = partsOf(files, 'custom-properties', 'docProps/custom.xml');
	for (const path of partsOf(files, 'core-properties', 'docProps/core.xml')) files[path] = strToU8(EMPTY_CORE);
	for (const path of partsOf(files, 'extended-properties', 'docProps/app.xml')) {
		files[path] = strToU8(Object.keys(APP_FIELDS).reduce((xml, field) => replaceElements(xml, field), strFromU8(files[path]!)));
	}
	const drop = Object.keys(files).filter((p) => custom.includes(p) || THUMBNAIL.test(p) || (PRINTER.test(p) && !isBinary(files)));
	if (drop.length) {
		const dropped = new Set(drop);
		const without = (path: string, tags: RegExp, attr: string) => {
			if (files[path]) files[path] = strToU8(strFromU8(files[path]).replace(tags, (tag) => (attrValues(tag, attr).some((part) => dropped.has(part.replace(/^\//, ''))) ? '' : tag)));
		};
		without('_rels/.rels', LINK, 'Target');
		without('[Content_Types].xml', PART_TYPE, 'PartName');
		for (const d of drop) delete files[d];
	}
	for (const [path, data] of Object.entries(files)) {
		const kind = enclosedKind(path, data);
		if (kind === 'photo') {
			const clean = stripMetadata(data, true);
			if (clean && clean.length < data.length) files[path] = clean;
		}
		if (kind === 'video') files[path] = withoutVideoDetails(data);
		if (kind === 'document') files[path] = insideOf(data, left, scrubOffice) ?? data;
		if (kind) continue;
		if (path.endsWith('.rels') && !isBinary(files)) files[path] = rewritten(data, (xml) => xml.replace(LINK, (link) => (LINK_TYPE.test(link) ? '' : link)));
		if (CUSTOM_XML.test(path))
			files[path] = rewritten(data, (xml) => {
				const known = sharePoint(xml);
				return known ? xml.slice(0, known[0]) + xml.slice(known[1]) : xml;
			});
		if (!OFFICE_XML.test(path)) continue;
		const src = strFromU8(data);
		let xml = src
			.replace(/(\s)w:author="[^"]*"/g, `$1w:author="${PLACEHOLDER}"`)
			.replace(/(\s)w:initials="[^"]*"/g, '$1w:initials="A"')
			.replace(/\sw:date="[^"]*"/g, '');
		if (path.startsWith('word/')) {
			xml = xml.replace(/\sw:rsid\w*="[0-9A-Fa-f]*"/g, '').replace(LINK_IN_WORD, '');
			xml = replaceElements(xml, 'rsids');
			// Word could empty it with the property. It stays as it is without the link. “Inspect Document” in Word does the same.
			xml = xml.replace(BINDING, (tag) => (TO_PROPERTY.test(tag) ? '' : tag));
			if (path === 'word/people.xml') xml = xml.replace(/(\s)w15:author="[^"]*"/g, `$1w15:author="${PLACEHOLDER}"`).replace(/<w15:presenceInfo\b[^<>]*\/>/g, '');
		}
		if (WORKBOOK.test(path)) xml = xml.replace(FOLDER, '').replace(EMPTY_CHOICE, '');
		if (path.startsWith('xl/')) xml = xml.replace(PAGE_SETUP, (tag) => tag.replace(/\s\w+:id="[^"]*"/, ''));
		if (XL_COMMENTS.test(path)) xml = replaceElements(xml, 'author', ({ name }) => `<${name}>${PLACEHOLDER}</${name}>`);
		if (WRITERS.test(path)) {
			xml = xml
				.replace(/(\s)(displayName|name)="[^"]*"/g, `$1$2="${PLACEHOLDER}"`)
				.replace(/(\s)initials="[^"]*"/g, '$1initials="A"')
				.replace(/(\s)userId="[^"]*"/g, '$1userId=""')
				.replace(/(\s)providerId="[^"]*"/g, '$1providerId="None"');
		}
		if (xml !== src) files[path] = strToU8(xml);
	}
	return zipSync(files, { level: 6 });
}

// ── PDF ────────────────────────────────────────────────────────────────────

const SKIP_ANNOTS = new Set(['Widget', 'Link', 'Popup']);

function markupAnnots(doc: PDFDocument): PDFDict[] {
	const out: PDFDict[] = [];
	// Pages can share a list.
	for (const annots of new Set(doc.getPages().map((page) => page.node.Annots()))) {
		if (!annots) continue;
		for (let i = 0; i < annots.size(); i++) {
			const a = annots.lookup(i);
			if (!(a instanceof PDFDict)) continue;
			const sub = a.get(PDFName.of('Subtype'));
			if (sub instanceof PDFName && SKIP_ANNOTS.has(sub.decodeText())) continue;
			out.push(a);
		}
	}
	return out;
}

/** What the document says about itself, in the order in which it's listed. */
const PDF_FIELDS: Record<(typeof PROPERTIES)[number], string> = {
	Title: 'Title',
	Author: uiLabel('Author'),
	Subject: uiLabel('Document subject'),
	Keywords: 'Keywords',
	Creator: uiLabel('Made with'),
	Producer: uiLabel('PDF producer'),
	CreationDate: uiLabel('Created on'),
	ModDate: uiLabel('Modified on')
};

/** The value of a property. Not every program writes dates the way it should. */
function propertyOf(about: PDFDict, key: (typeof PROPERTIES)[number]): string {
	const value = about.lookup(PDFName.of(key));
	if (key.endsWith('Date') && (value instanceof PDFString || value instanceof PDFHexString))
		try {
			return value.decodeDate().toISOString();
		} catch {
			// It's shown as it is.
		}
	return textOf(value);
}

export function pdfFindings(doc: PDFDocument): Finding[] {
	const out: Finding[] = [];
	const add = (label: string, value: UiMessage) => value && out.push({ label, value });
	const { context } = doc;
	const own = context.lookup(context.trailerInfo.Info);
	const all = new Set([...(own instanceof PDFDict ? [own] : []), ...propertiesInside(doc)]);
	for (const key of PROPERTIES) {
		const values = [...new Set([...all].map((about) => propertyOf(about, key)).filter(Boolean))];
		add(PDF_FIELDS[key], key.endsWith('Date') && values.length > 1 ? daysOf(values.map((date) => date.replace(/^(\d{4}-\d\d-\d\d)T.*/, '$1'))) : someOf(values));
	}
	const inside = [...dictionaries(doc)];
	const figures = inside.map((dict) => textOf(dict.lookup(PDFName.of('PTEX.FileName'))));
	add(uiLabel('File path'), someOf([...new Set(figures.filter(Boolean))]));
	// Some programs only stop pointing at it. It's still in the file, then, until this tool saves it.
	const isPacket = (object: unknown) => object instanceof PDFStream && object.dict.get(PDFName.of('Type')) === PDFName.of('Metadata');
	if (doc.catalog.get(PDFName.of('Metadata')) || context.enumerateIndirectObjects().some(([, object]) => isPacket(object))) add('XMP metadata', phrase('Embedded packet (often repeats the author, tools and edit history)'));
	const pages = new Set<PDFDict>(doc.getPages().map(({ node }) => node));
	// Drawings that were put on a page can have their app's private data, too.
	const pageMeta = inside.filter((dict) => dict.lookup(PDFName.of('PieceInfo')) instanceof PDFDict || (pages.has(dict) && dict.has(PDFName.of('Metadata')))).length;
	if (pageMeta) add(uiLabel('Page metadata'), String(pageMeta));
	const authors = new Set(markupAnnots(doc).map((comment) => textOf(comment.lookup(PDFName.of('T')))).filter(Boolean));
	add(uiLabel('Comment authors'), [...authors].join(', '));
	add(EMBEDDED, embedded([...photosIn(doc)].map(({ photo }) => photo)));
	const signers = peoplesSignatures(doc).flatMap((part) => ['Name', 'ContactInfo', 'Location', 'Reason'].map((key) => textOf(part.lookup(PDFName.of(key)))));
	if (mayBeSigned(doc)) add(SIGNATURE, someOf([...new Set(signers.filter(Boolean))]) || phrase('present'));
	return [...out, ...pdfRemains(doc)];
}

async function refuseEncrypted(bytes: Uint8Array, name: string): Promise<void> {
	const probe = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false }).catch(() => null);
	if (probe?.isEncrypted) throw new ToolError(
		phrase('“{name}” is password-protected.', { name }),
		'Remove the password with Unlock PDF, clean it here, then protect it again.'
	);
}

export async function inspectPdf(bytes: Uint8Array, name: string): Promise<Finding[]> {
	await refuseEncrypted(bytes, name);
	return pdfFindings(await loadPdf(bytes, name));
}

/** Remove properties, XMP packets, private data of the app that made it, photo metadata, comment authors and signatures; what the pages show stays. */
export async function scrubPdf(bytes: Uint8Array, name: string): Promise<Uint8Array> {
	await refuseEncrypted(bytes, name);
	const doc = await loadPdf(bytes, name);
	for (const a of markupAnnots(doc)) a.delete(PDFName.of('T'));
	await flattenSignatures(doc);
	await stripPdfMetadata(doc);
	return savePdf(doc);
}

// ── Any supported file ─────────────────────────────────────────────────────

export async function inspectBytes(bytes: Uint8Array, type: string, name: string): Promise<Finding[]> {
	switch (scrubKind(type)) {
		case 'pdf':
			return inspectPdf(bytes, name);
		case 'office':
			return inspectOffice(bytes);
		case 'image':
			return photoFindings(readMetadata(bytes));
		default:
			throw new ToolError(
				phrase('“{name}” isn’t a PDF, Office document or photo.', { name }),
				'Supported: PDF, DOCX, XLSX, PPTX, JPG, PNG and WebP.'
			);
	}
}

export async function scrubBytes(bytes: Uint8Array, type: string, name: string, keepColor = true): Promise<Uint8Array> {
	switch (scrubKind(type)) {
		case 'pdf':
			return scrubPdf(bytes, name);
		case 'office':
			return scrubOffice(bytes);
		case 'image': {
			const clean = stripMetadata(bytes, keepColor);
			if (!clean) throw new ToolError(phrase('Couldn’t read “{name}” as a photo.', { name }));
			return clean;
		}
		default:
			throw new ToolError(
				phrase('“{name}” isn’t a PDF, Office document or photo.', { name }),
				'Supported: PDF, DOCX, XLSX, PPTX, JPG, PNG and WebP.'
			);
	}
}
