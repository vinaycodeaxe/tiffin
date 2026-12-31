/**
 * What's inside a Word, PowerPoint or Excel file (a ZIP of XML parts, pictures and links between them), for
 * making it smaller without changing what it says. Everything that isn't a picture leaves exactly as it came;
 * where a picture's name has to change, so do the links to it. Pure: office/compress.run.ts does the pictures.
 */
import { phrase, ToolError, uiLabel } from '@tiffin/core';
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { scanZip, type ZipEntryInfo } from './zip';

export interface OfficePackage {
	/** In the file's own order. */
	parts: Map<string, Uint8Array>;
	/** Parts that were stored smaller than they are. */
	packed: Set<string>;
}

const MAX_PARTS = 20_000;
const MAX_TOTAL = 1024 ** 3;

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
	for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
	return n;
});
export function crc32(data: Uint8Array): number {
	let c = ~0;
	for (let i = 0; i < data.length; i++) c = crcTable[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
	return ~c >>> 0;
}

/** Old .doc files, and new ones behind a password, are OLE containers. */
const isOle = (b: Uint8Array) => [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].every((v, i) => b[i] === v);
function includesUtf16(bytes: Uint8Array, text: string): boolean {
	const first = text.charCodeAt(0);
	for (let i = 0; i + text.length * 2 <= bytes.length; i++) {
		if (bytes[i] !== first || bytes[i + 1] !== 0) continue;
		let k = 1;
		while (k < text.length && bytes[i + k * 2] === text.charCodeAt(k) && bytes[i + k * 2 + 1] === 0) k++;
		if (k === text.length) return true;
	}
	return false;
}

const damaged = (name: string) => new ToolError(phrase('“{name}” can’t be read as an Office file.', { name }), 'It may be damaged. If Word, PowerPoint or Excel can open it, save it again there first.');
const signed = (name: string, advice: OfficeAdvice) => new ToolError(phrase('“{name}” is digitally signed, so it’s left as it is.', { name }), advice.signed);

/** What to do about a file that can't or mustn't be rewritten, as the tool that wants to would say it. */
export interface OfficeAdvice {
	locked: string;
	older: string;
	signed: string;
}
const COMPRESSING: OfficeAdvice = {
	locked: uiLabel('Remove the password in Word, PowerPoint or Excel, then compress it.'),
	older: uiLabel('Convert it to DOCX, PPTX or XLSX first, then compress it.'),
	signed: uiLabel('Compressing it would break the signature.')
};

/** A file's parts and their sizes, without unpacking them. Refuses files that can't or mustn't be rewritten. */
export function listOffice(bytes: Uint8Array, name: string, advice = COMPRESSING): ZipEntryInfo[] {
	const locked = () => new ToolError(phrase('“{name}” is password-protected, so it’s left as it is.', { name }), advice.locked);
	if (isOle(bytes)) {
		if (includesUtf16(bytes, 'EncryptedPackage')) throw locked();
		throw new ToolError(phrase('“{name}” is an older Office file.', { name }), advice.older);
	}
	const entries = scanZip(bytes);
	if (!entries?.length) throw damaged(name);
	if (entries.some((e) => e.encrypted)) throw locked();
	if (entries.length > MAX_PARTS || entries.reduce((n, e) => n + e.size, 0) > MAX_TOTAL) throw new ToolError('This document expands to more than 1 GB.', 'It may be damaged or a zip bomb.');
	const names = new Set(entries.map((e) => e.name.toLowerCase()));
	if (names.size !== entries.length || !names.has('[content_types].xml') || !/^(word|ppt|xl)\//m.test([...names].join('\n'))) throw damaged(name);
	if (entries.some((e) => /^_xmlsignatures\//i.test(e.name))) throw signed(name, advice);
	return entries;
}

/** Opens a file to rewrite it. */
export function openOffice(bytes: Uint8Array, name: string, advice = COMPRESSING): OfficePackage {
	const entries = listOffice(bytes, name, advice);
	let files: Record<string, Uint8Array>;
	try {
		files = unzipSync(bytes);
	} catch {
		throw damaged(name);
	}
	const parts = new Map<string, Uint8Array>();
	const packed = new Set<string>();
	for (const { name: part, size, compressedSize, crc32: sum } of entries) {
		const data = files[part];
		// Rewriting gives every part a new checksum, which would hide damage.
		if (!data || data.length !== size || crc32(data) !== sum) throw damaged(name);
		parts.set(part, data);
		if (compressedSize < size * 0.98) packed.add(part);
	}
	if (/digital-signature/i.test(text(parts, '_rels/.rels'))) throw signed(name, advice);
	return { parts, packed };
}

function text(parts: Map<string, Uint8Array>, name: string): string {
	const data = parts.get(name);
	return data ? strFromU8(data) : '';
}

/** Never larger than it came: what was stored smaller is compressed again, media that wasn't is copied. */
export function packOffice({ parts, packed }: OfficePackage): Uint8Array {
	const zip: Zippable = {};
	for (const [name, data] of parts) zip[name] = [data, { level: packed.has(name) || !/\.(jpe?g|png|gif|mp[34]|m4[av]|mov|wmv|wma|docx|pptx|xlsx|zip|wdp|jxr|webp)$/i.test(name) ? 9 : 0 }];
	return zipSync(zip, { mtime: new Date(1980, 0, 1, 12) });
}

// ── Pictures ───────────────────────────────────────────────────────────────

const RELATIONSHIP = /<(?:\w+:)?Relationship\b[^<>]*>/g;
const attribute = (tag: string, name: string) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag)?.slice(1).find((v) => v !== undefined);
const plain = (xml: string) => xml.replace(/&(amp|lt|gt|quot|apos);/g, (_, e: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[e]!);

/** The part a link in `rels` points at ('word/_rels/document.xml.rels' + 'media/image1.png' → 'word/media/image1.png'). */
function resolve(rels: string, target: string): string {
	let path = plain(target);
	try {
		path = decodeURIComponent(path);
	} catch {
		// A stray % in a name.
	}
	const folders = path.startsWith('/') ? [] : rels.split('/').slice(0, -2);
	for (const step of path.split('/')) {
		if (step === '..') folders.pop();
		else if (step && step !== '.') folders.push(step);
	}
	return folders.join('/');
}

export interface PictureUse {
	/** Shown at a size of its own or matched by colour, so its pixels have to stay what they are. */
	exact: boolean;
	/** The smallest share of a side that's shown after cropping, 0–1. */
	shown: number;
}

const PICTURE = /^(word|ppt|xl)\/.*\.(png|jpe?g|jpe|jfif)$/i;

/** The pictures that can be made smaller, and how the document uses them. */
export function findPictures({ parts }: OfficePackage): Map<string, PictureUse> {
	const uses = new Map<string, PictureUse>();
	const add = (part: string, exact: boolean, shown = 1) => {
		const known = uses.get(part) ?? { exact: false, shown: 1 };
		uses.set(part, { exact: known.exact || exact, shown: Math.min(known.shown, shown) });
	};
	for (const rels of parts.keys()) {
		if (!rels.endsWith('.rels')) continue;
		const targets = new Map<string, string>();
		for (const [tag] of text(parts, rels).matchAll(RELATIONSHIP)) {
			const [id, target] = [attribute(tag, 'Id'), attribute(tag, 'Target')];
			if (!id || !target || attribute(tag, 'TargetMode') === 'External') continue;
			const part = resolve(rels, target);
			if (PICTURE.test(part) && parts.has(part)) targets.set(id, part);
		}
		if (!targets.size) continue;
		const xml = text(parts, rels.replace(/_rels\/([^/]+)\.rels$/, '$1'));
		const seen = new Set<string>();
		for (const [fill] of xml.matchAll(/<((?:\w+:)?blipFill)\b[^<>]*>(?:(?!<(?:\w+:)?blipFill\b)[\s\S])*?<\/\1>/g)) {
			const id = /<(?:\w+:)?blip\b[^<>]*\s\w+:embed\s*=\s*["']([^"']+)["']/.exec(fill)?.[1];
			const part = id && targets.get(id);
			if (!part) continue;
			seen.add(id);
			const crop = /<(?:\w+:)?srcRect\b[^<>]*>/.exec(fill)?.[0] ?? '';
			// In thousandths of a percent; negative values add space around the picture.
			const cut = (a: string, b: string) => [a, b].reduce((n, side) => n + Math.max(0, Number(attribute(crop, side) ?? 0) / 100_000), 0);
			// Tiles repeat at the picture's own size, and "set transparent colour" looks for one exact colour.
			add(part, /<(?:\w+:)?(tile|clrChange)\b/.test(fill), Math.max(0.1, 1 - Math.max(cut('l', 'r'), cut('t', 'b'))));
		}
		for (const [tag] of xml.matchAll(/<v:imagedata\b[^<>]*>/g)) {
			const part = targets.get(attribute(tag, '\\w+:(?:id|relid)') ?? '');
			if (!part) continue;
			seen.add(attribute(tag, '\\w+:(?:id|relid)')!);
			add(part, false, /\scrop(left|right|top|bottom)=/.test(tag) ? 0.5 : 1);
		}
		// Anything else, such as a repeated sheet background: leave its pixels alone.
		for (const [id, part] of targets) if (!seen.has(id) && !/^docProps\//.test(part)) add(part, true);
	}
	return uses;
}

const folderOf = (part: string) => part.slice(0, part.lastIndexOf('/') + 1);
const extensionOf = (part: string) => /\.([^./]+)$/.exec(part)?.[1]?.toLowerCase() ?? '';

/** Points every link to `from` at `to` instead, and removes `from`. Both must be in the package. */
export function replacePart({ parts, packed }: OfficePackage, from: string, to: string): void {
	for (const rels of [...parts.keys()].filter((p) => p.endsWith('.rels'))) {
		const xml = text(parts, rels);
		const next = xml.replace(RELATIONSHIP, (tag) => {
			const target = attribute(tag, 'Target');
			if (!target || attribute(tag, 'TargetMode') === 'External' || resolve(rels, target) !== from) return tag;
			// Same folder: only the name changes. Otherwise a path from the top of the file.
			const near = folderOf(from) === folderOf(to);
			const path = near ? folderOf(target).replace(/"/g, '&quot;') + encodeURIComponent(to.split('/').at(-1)!) : `/${to.split('/').map(encodeURIComponent).join('/')}`;
			return tag.replace(/(\sTarget\s*=\s*)(?:"[^"]*"|'[^']*')/, (_, name: string) => `${name}"${path}"`);
		});
		if (next !== xml) parts.set(rels, strToU8(next));
	}
	const types = '[Content_Types].xml';
	const xml = text(parts, types);
	const own = new RegExp(`<(?:\\w+:)?Override\\b[^<>]*\\sPartName\\s*=\\s*["']/${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'][^<>]*/>`, 'i');
	if (own.test(xml)) parts.set(types, strToU8(xml.replace(own, '')));
	parts.delete(from);
	packed.delete(from);
}

/** Puts a picture in place of another, under a new name if its format changed. Returns the name. */
export function setPicture(office: OfficePackage, part: string, data: Uint8Array, format: 'png' | 'jpeg'): string {
	const { parts } = office;
	if (format === 'png' ? extensionOf(part) === 'png' : /^(jpe?g|jpe|jfif)$/.test(extensionOf(part))) {
		parts.set(part, data);
		return part;
	}
	const stem = part.replace(/\.[^./]+$/, '');
	let name = `${stem}.${format}`;
	for (let n = 2; parts.has(name); n++) name = `${stem}-${n}.${format}`;
	// In the old one's place, so the order of the file stays the same.
	const order = [...parts];
	parts.clear();
	for (const [key, value] of order) {
		parts.set(key, value);
		if (key === part) parts.set(name, data);
	}
	const types = '[Content_Types].xml';
	const xml = text(parts, types);
	if (!new RegExp(`<(?:\\w+:)?Default\\b[^<>]*\\sExtension\\s*=\\s*["']${format}["']`, 'i').test(xml)) {
		const [, prefix = ''] = /<(\w+:)?Types\b/.exec(xml) ?? [];
		parts.set(types, strToU8(xml.replace(/<(?:\w+:)?Types\b[^<>]*>/, (tag) => `${tag}<${prefix}Default Extension="${format}" ContentType="image/${format}"/>`)));
	}
	replacePart(office, part, name);
	return name;
}

/** Pictures stored more than once: keeps one of each and points everything at it. Returns how many went. */
export function joinDuplicates(office: OfficePackage, pictures: Map<string, PictureUse>): number {
	const known = new Map<string, string[]>();
	let count = 0;
	for (const [part, use] of [...pictures]) {
		const data = office.parts.get(part)!;
		const key = `${extensionOf(part)} ${data.length} ${crc32(data)}`;
		const first = known.get(key)?.find((other) => office.parts.get(other)!.every((v, i) => v === data[i]));
		if (!first) {
			known.set(key, [...(known.get(key) ?? []), part]);
			continue;
		}
		const kept = pictures.get(first)!;
		pictures.set(first, { exact: kept.exact || use.exact, shown: Math.min(kept.shown, use.shown) });
		pictures.delete(part);
		replacePart(office, part, first);
		count++;
	}
	return count;
}

export type PartKind = 'pictures' | 'media' | 'files' | 'fonts' | 'drawings' | 'content';

/** What a part is, to say what a file's size is made of. */
export function partKind(part: string): PartKind {
	const extension = extensionOf(part);
	if (/^(png|jpe?g|jpe|jfif|gif|bmp|tiff?|webp|wdp|jxr|heic|ico)$/.test(extension)) return 'pictures';
	if (/^(emf|wmf|svg|emz|wmz)$/.test(extension)) return 'drawings';
	if (/^(mp4|m4v|mov|wmv|avi|mpe?g|mp3|m4a|wav|wma|aac|ogg|webm|mkv)$/.test(extension)) return 'media';
	if (/\/embeddings\//.test(part)) return 'files';
	return /^(odttf|fntdata|ttf|otf)$/.test(extension) ? 'fonts' : 'content';
}
