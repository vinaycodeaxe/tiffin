/** Find and remove hidden metadata in PDFs, Office documents (DOCX/XLSX/PPTX) and photos. */
import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFString } from '@cantoo/pdf-lib';
import { formatBytes, phrase, ToolError, uiLabel } from '@tiffin/core';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { readMetadata, stripMetadata, type ExifSummary } from './exif';
import { loadPdf, savePdf } from './pdf';
import { photosIn, stripPdfMetadata } from './pdf-metadata';
import { videoDetails, withoutVideoDetails } from './video-details';
import { xmlText } from './xml';
export { xmlText } from './xml';

export interface Finding {
	label: string;
	value: string;
}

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
	const add = (label: string, value: string | undefined) => value && out.push({ label, value });
	if (m.gps) add(uiLabel('GPS location'), `${m.gps.lat.toFixed(5)}, ${m.gps.lon.toFixed(5)}`);
	add('Camera', m.camera);
	add(uiLabel('Lens'), m.lens);
	add(uiLabel('Camera serial number'), m.serial);
	add(uiLabel('Date taken'), m.date);
	add(uiLabel('Software'), m.software);
	add(uiLabel('Artist'), m.artist);
	add(uiLabel('Copyright'), m.copyright);
	if (m.xmp) add('XMP metadata', uiLabel('present'));
	if (m.iptc) add('IPTC metadata', uiLabel('present'));
	if (m.comments) add(uiLabel('Comments'), String(m.comments));
	if (m.textChunks.length) add(uiLabel('Text fields'), m.textChunks.join(', '));
	if (m.after) add(uiLabel('Data after the picture'), formatBytes(m.after));
	return out;
}

const EMBEDDED = uiLabel('Metadata in embedded photos');
const UNKNOWN = uiLabel('Files that can’t be checked');

/** How many of a document's photos or videos have metadata, or nothing if none do. */
function counted(all: { any: boolean; place: boolean }[]): string {
	const found = all.filter(({ any }) => any);
	const located = found.filter(({ place }) => place).length;
	return found.length ? `${found.length}${located ? ` (${located} with GPS location)` : ''}` : '';
}
const embedded = (photos: Uint8Array[]) => counted(photos.map(readMetadata).map((m) => ({ any: photoFindings(m).length > 0, place: !!m.gps })));

// ── Office (OOXML) ─────────────────────────────────────────────────────────

const CORE_FIELDS: Record<string, string> = {
	creator: uiLabel('Author'),
	lastModifiedBy: uiLabel('Last edited by'),
	title: 'Title',
	subject: 'Subject',
	keywords: 'Keywords',
	description: uiLabel('Comments'),
	category: 'Category',
	contentStatus: uiLabel('Status'),
	identifier: uiLabel('Identifier'),
	version: uiLabel('Version'),
	revision: uiLabel('Revision number'),
	created: uiLabel('Created'),
	modified: uiLabel('Modified'),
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
		const m = new RegExp(`<(?:\\w+:)?${tag}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${tag}>`).exec(xml);
		const value = m ? xmlText(m[1]!) : '';
		if (value && !(tag === 'TotalTime' && value === '0')) out.push({ label, value: tag === 'TotalTime' ? `${value} min` : value });
	}
	return out;
}

const attrValues = (xml: string, attr: string) => [...xml.matchAll(new RegExp(`(?:^|\\s)${attr}="([^"]*)"`, 'g'))].map((m) => xmlText(m[1]!)).filter(Boolean);

const PLACEHOLDER = uiLabel('Author');
const OFFICE_XML = /^(word|xl|ppt)\/.+\.xml$/;
const THUMBNAIL = /^docProps\/thumbnail\.\w+$/i;

// These find a whole tag and nothing else. A small file made for it could keep more than that busy for minutes.
const WORKBOOK = /^xl\/workbook\d*\.xml$/;
/** Excel writes down in which folder it saved a workbook, usually with the user's name. */
const FOLDER = /<(?:\w+:)?absPath\b[^<>]*>(?:\s*<\/(?:\w+:)?absPath>)?/g;
const EMPTY_CHOICE = /<mc:AlternateContent\b[^<>]*>\s*<mc:Choice\b[^<>]*>\s*<\/mc:Choice>\s*<\/mc:AlternateContent>/g;
const LINK = /<(?:\w+:)?Relationship\b[^<>]*>(?:\s*<\/(?:\w+:)?Relationship>)?/g;
/** From a part to its printer, and to the template that Word made it from. */
const LINK_TYPE = /\sType="[^"]*\/(printerSettings|attachedTemplate)"/;
/** The last one makes Word take over the template's styles. Without this template, that could be any other's. */
const LINK_IN_WORD = /<(?:\w+:)?(printerSettings|attachedTemplate|linkStyles)\b[^<>]*>(?:\s*<\/(?:\w+:)?\1>)?/g;
/** Text that shows a property, such as the title on a cover page. */
const BINDING = /<(?:\w+:)?dataBinding\b[^<>]*>(?:\s*<\/(?:\w+:)?dataBinding>)?/g;
const TO_PROPERTY = /xpath="[^"]*(?:coreProperties|documentManagement|LongProperties|[:/]Properties)\b/;
const PAGE_SETUP = /<(?:\w+:)?pageSetup\b[^<>]*>/g;
const PRINTER = /^(?:word|xl|ppt)\/(?:.+\/)?printerSettings\d*\.bin$/i;
const CUSTOM_XML = /^customXml\/item\d*\.xml$/;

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
		return unzipSync(bytes, {
			filter: (f) => {
				left.bytes -= f.originalSize;
				if (--left.files < 0 || left.bytes < 0) throw new ToolError('This document expands to more than 1 GB.', 'It may be damaged or a zip bomb.');
				return true;
			}
		});
	} catch (e) {
		if (e instanceof ToolError) throw e;
		throw new ToolError('Couldn’t open this Office document.', 'It may be damaged or password-protected, or an old .doc/.xls/.ppt file (save it as .docx/.xlsx/.pptx first).');
	}
}

const ENCLOSED = /^(?:word|xl|ppt)\/(?:media|embeddings)\//;
/** Drawings and simple pictures, which don't come from a camera, and captions. */
const SIMPLE = /\.(?:gif|bmp|dib|em[fz]|wm[fz]|svgz?|ico|wdp|jxr|vtt|xml|rels)$/i;
const SHOWN_NAMES = 5;
/** Every Word, Excel and PowerPoint document has one of these. */
const MAIN = /^(?:word\/document|xl\/workbook|ppt\/presentation)\d*\.xml$/;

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

/** What a file inside a document is. That goes by its content, as its name can be anything. */
function enclosedKind(path: string, data: Uint8Array): 'photo' | 'video' | 'document' | 'other' | undefined {
	if (!ENCLOSED.test(path) || path.endsWith('/')) return undefined;
	const start = String.fromCharCode(...data.subarray(0, 12));
	if (/^(?:\xff\xd8\xff|\x89PNG|RIFF[^]{4}WEBP)/.test(start)) return 'photo';
	if (/^[^]{4}(?:ftyp|moov|mdat|wide|free|skip|pnot)/.test(start)) return 'video';
	// Not an OpenDocument file or any other zip, and none with a password.
	if (start.startsWith('PK\x03\x04') && !(data[6]! & 1) && namesIn(data).includes('[Content_Types].xml')) return 'document';
	return SIMPLE.test(path) ? undefined : 'other';
}
const enclosed = (files: Record<string, Uint8Array>) =>
	Object.entries(files).flatMap(([path, data]) => {
		const kind = enclosedKind(path, data);
		return kind ? [{ path, data, kind }] : [];
	});

export function inspectOffice(bytes: Uint8Array, left = budget()): Finding[] {
	const files = unzipOffice(bytes, left);
	const text = (p: string) => (files[p] ? strFromU8(files[p]) : '');
	const out = [...fieldFindings(text('docProps/core.xml'), CORE_FIELDS), ...fieldFindings(text('docProps/app.xml'), APP_FIELDS)];
	const custom = [...text('docProps/custom.xml').matchAll(/<property\b[^>]*\bname="([^"]*)"/g)].map((m) => xmlText(m[1]!));
	const people = new Set<string>();
	const paths = new Set<string>();
	const printers = new Set<string>();
	let rsids = 0;
	for (const [path, data] of Object.entries(files)) {
		if (PRINTER.test(path)) printers.add(printerName(data) || uiLabel('present'));
		if (CUSTOM_XML.test(path)) {
			const xml = strFromU8(data);
			const known = xml.slice(...(sharePoint(xml) ?? [0, 0])).replace(/<!\[CDATA\[|\]\]>|<[^<>]*>/g, ' ');
			custom.push(xmlText(known).replace(/\s+/g, ' ').trim());
		}
		if (path.endsWith('.rels'))
			for (const [link] of strFromU8(data).matchAll(LINK)) if (LINK_TYPE.exec(link)?.[1] === 'attachedTemplate') for (const target of attrValues(link, 'Target')) paths.add(target.replace(/^file:\/+(?=\w:|\\)/i, ''));
		if (!OFFICE_XML.test(path)) continue;
		const xml = strFromU8(data);
		if (WORKBOOK.test(path)) for (const [tag] of xml.matchAll(FOLDER)) for (const folder of attrValues(tag, 'url')) paths.add(folder);
		for (const a of attrValues(xml, 'w:author')) people.add(a);
		if (path === 'word/people.xml') for (const a of attrValues(xml, 'w15:author')) people.add(a);
		if (/^xl\/comments\d*\.xml$/.test(path)) for (const m of xml.matchAll(/<author>([\s\S]*?)<\/author>/g)) people.add(xmlText(m[1]!));
		if (path === 'xl/persons/person.xml') for (const a of attrValues(xml, 'displayName')) people.add(a);
		if (path === 'ppt/commentAuthors.xml' || path === 'ppt/authors.xml') for (const a of attrValues(xml, 'name')) people.add(a);
		if (path === 'word/settings.xml') rsids = (xml.match(/<w:rsid\b/g) ?? []).length;
	}
	const list = (label: string, values: Iterable<string>) => {
		const value = [...values].filter(Boolean).join(', ');
		if (value) out.push({ label, value });
	};
	list(uiLabel('Custom properties'), custom);
	list(uiLabel('File path'), paths);
	list(uiLabel('Printer'), printers);
	people.delete(PLACEHOLDER);
	people.delete('');
	if (people.size) out.push({ label: 'Comment & tracked-change authors', value: [...people].join(', ') });
	if (rsids) out.push({ label: 'Editing-session IDs (rsid)', value: `${rsids} recorded` });
	if (Object.keys(files).some((p) => THUMBNAIL.test(p))) out.push({ label: 'Thumbnail', value: uiLabel('Preview image of the first page') });
	const parts = enclosed(files);
	const photos = embedded(parts.filter(({ kind }) => kind === 'photo').map(({ data }) => data));
	if (photos) out.push({ label: EMBEDDED, value: photos });
	const unknown: string[] = [];
	const details: { any: boolean; place: boolean }[] = [];
	for (const { path, data, kind } of parts) {
		const name = path.slice(path.lastIndexOf('/') + 1);
		if (kind === 'other') unknown.push(name);
		if (kind === 'video') {
			const found = videoDetails(data);
			if (found) details.push(found);
			if (!found || found.unsure) unknown.push(name);
		}
		if (kind === 'document') {
			const inside = insideOf(data, left, inspectOffice);
			// A Visio drawing or a binary workbook has parts that aren't read here.
			if (!inside || !namesIn(data).some((part) => MAIN.test(part))) unknown.push(name);
			for (const { label, value } of inside ?? []) {
				if (label === UNKNOWN) unknown.push(value);
				else if (!out.some((x) => x.label === label && x.value === value)) out.push({ label, value });
			}
		}
	}
	const videos = counted(details);
	if (videos) out.push({ label: uiLabel('Metadata in embedded videos'), value: videos });
	const more = unknown.length - SHOWN_NAMES;
	if (unknown.length) out.push({ label: UNKNOWN, value: unknown.slice(0, SHOWN_NAMES).join(', ') + (more > 0 ? ` +${more}` : '') });
	return out;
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
	if (files['docProps/core.xml']) files['docProps/core.xml'] = strToU8(EMPTY_CORE);
	if (files['docProps/app.xml']) {
		let app = strFromU8(files['docProps/app.xml']);
		for (const tag of Object.keys(APP_FIELDS)) app = app.replace(new RegExp(`<${tag}\\b[^>]*/>|<${tag}\\b[^>]*>[\\s\\S]*?</${tag}>`, 'g'), '');
		files['docProps/app.xml'] = strToU8(app);
	}
	// The sheets of a binary workbook aren't read here, and point at its printer.
	const isBinary = !!files['xl/workbook.bin'];
	const drop = Object.keys(files).filter((p) => p === 'docProps/custom.xml' || THUMBNAIL.test(p) || (PRINTER.test(p) && !isBinary));
	if (drop.length) {
		const targets = (s: string) => drop.some((d) => s.includes(`"${d}"`) || s.includes(`"/${d}"`));
		if (files['_rels/.rels']) files['_rels/.rels'] = strToU8(strFromU8(files['_rels/.rels']).replace(/<Relationship\b[^>]*\/>/g, (r) => (targets(r) ? '' : r)));
		if (files['[Content_Types].xml'])
			files['[Content_Types].xml'] = strToU8(strFromU8(files['[Content_Types].xml']).replace(/<Override\b[^>]*\/>/g, (o) => (targets(o) ? '' : o)));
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
		if (path.endsWith('.rels') && !isBinary) files[path] = rewritten(data, (xml) => xml.replace(LINK, (link) => (LINK_TYPE.test(link) ? '' : link)));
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
			xml = xml.replace(/\sw:rsid\w*="[0-9A-Fa-f]*"/g, '').replace(/<w:rsids>[\s\S]*?<\/w:rsids>/g, '').replace(LINK_IN_WORD, '');
			// Word could empty it with the property. It stays as it is without the link. “Inspect Document” in Word does the same.
			xml = xml.replace(BINDING, (tag) => (TO_PROPERTY.test(tag) ? '' : tag));
			if (path === 'word/people.xml') xml = xml.replace(/(\s)w15:author="[^"]*"/g, `$1w15:author="${PLACEHOLDER}"`).replace(/<w15:presenceInfo\b[^>]*\/>/g, '');
		}
		if (WORKBOOK.test(path)) xml = xml.replace(FOLDER, '').replace(EMPTY_CHOICE, '');
		if (path.startsWith('xl/')) xml = xml.replace(PAGE_SETUP, (tag) => tag.replace(/\s\w+:id="[^"]*"/, ''));
		if (/^xl\/comments\d*\.xml$/.test(path)) xml = xml.replace(/<author>[\s\S]*?<\/author>/g, `<author>${PLACEHOLDER}</author>`);
		if (path === 'xl/persons/person.xml' || path === 'ppt/commentAuthors.xml' || path === 'ppt/authors.xml') {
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
	for (const page of doc.getPages()) {
		const annots = page.node.Annots();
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

export function pdfFindings(doc: PDFDocument): Finding[] {
	const out: Finding[] = [];
	const add = (label: string, value: string | undefined) => value?.trim() && out.push({ label, value: value.trim() });
	add('Title', doc.getTitle());
	add(uiLabel('Author'), doc.getAuthor());
	add('Subject', doc.getSubject());
	add('Keywords', doc.getKeywords());
	add(uiLabel('Made with'), doc.getCreator());
	add('PDF producer', doc.getProducer());
	add(uiLabel('Created'), doc.getCreationDate()?.toISOString());
	add(uiLabel('Modified'), doc.getModificationDate()?.toISOString());
	if (doc.catalog.get(PDFName.of('Metadata'))) add('XMP metadata', uiLabel('Embedded packet (often repeats the author, tools and edit history)'));
	const pageMeta = doc.getPages().filter((p) => p.node.get(PDFName.of('Metadata')) || p.node.get(PDFName.of('PieceInfo'))).length;
	if (pageMeta) add(uiLabel('Page metadata'), `${pageMeta} page(s)`);
	const authors = new Set<string>();
	for (const a of markupAnnots(doc)) {
		const t = a.lookup(PDFName.of('T'));
		if (t instanceof PDFString || t instanceof PDFHexString) authors.add(t.decodeText());
	}
	authors.delete('');
	if (authors.size) add(uiLabel('Comment authors'), [...authors].join(', '));
	add(EMBEDDED, embedded([...photosIn(doc)].map(({ photo }) => photo)));
	return out;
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

/** Remove properties, XMP packets, private data of the app that made it, photo metadata and comment authors; content is untouched. */
export async function scrubPdf(bytes: Uint8Array, name: string): Promise<Uint8Array> {
	await refuseEncrypted(bytes, name);
	const doc = await loadPdf(bytes, name);
	for (const a of markupAnnots(doc)) a.delete(PDFName.of('T'));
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
