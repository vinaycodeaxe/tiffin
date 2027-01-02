/**
 * A copy of a Word, Excel or PowerPoint file (since 2007) without its macros. What stays is copied as it's packed in the
 * file, so it can't change. Only the lists that name the macros are written anew.
 */
import { baseName, extOf, ToolError, uiLabel } from '@tiffin/core';
import { deflateSync } from 'fflate';
import { crc32 } from '../../lib/office-package';
import { openArchive, viewOf, type Archive, type Part } from '../archive';
import { isAway } from './links';
import { openOfficeFile, type Office } from './open';
import { folderOf, mainPart, Pack, partName } from './pack';
import { attributes, plain, textOf } from './xml';

/** What the document is called in the list of types, with macros and without, and how such files end. */
const KINDS: [macros: string, without: string, ending: string][] = [
	['ms-word.document', 'openxmlformats-officedocument.wordprocessingml.document', 'docx'],
	['ms-word.template', 'openxmlformats-officedocument.wordprocessingml.template', 'dotx'],
	['ms-excel.sheet', 'openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx'],
	['ms-excel.template', 'openxmlformats-officedocument.spreadsheetml.template', 'xltx'],
	['ms-excel.addin', 'openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx'],
	['ms-powerpoint.presentation', 'openxmlformats-officedocument.presentationml.presentation', 'pptx'],
	['ms-powerpoint.template', 'openxmlformats-officedocument.presentationml.template', 'potx'],
	['ms-powerpoint.slideshow', 'openxmlformats-officedocument.presentationml.slideshow', 'ppsx'],
	['ms-powerpoint.addin', 'openxmlformats-officedocument.presentationml.presentation', 'pptx']
];
/** Links to the code, its signature, old macro sheets, and a ribbon or keys of its own, which only start macros. */
const MACRO_LINK = /\/(?:vbaProject(?:Signature\w*)?|wordVbaData|xl(?:Intl)?Macrosheet|ui\/(?:extensibility|userCustomization))$/i;
const SHEET_LINK = /\/xl(?:Intl)?Macrosheet$/i;
const SIGNED = /\/digital-signature\/origin$/i;
const RELATIONSHIP = /<(?:[\w.-]+:)?Relationship\b[^<>]*?(?:\/>|>\s*<\/(?:[\w.-]+:)?Relationship>)/g;
const MAX_PART = 64 * 1024 * 1024;

export interface Clean {
	blob: Blob;
	name: string;
	/** Files inside that still have macros of their own. */
	left: string[];
	/** It had a signature, which was for the file with macros. */
	signed: boolean;
}

const cannot = () => new ToolError(uiLabel('No copy without macros can be made of this file here.'), uiLabel('You can still read its code and save it.'));
/** Whether there's anything to leave out. Files from before 2007 are built in another way. */
export const canClean = ({ newer, modules, auto, links, differs }: Pick<Office, 'newer' | 'modules' | 'auto' | 'links' | 'differs'>): boolean =>
	newer && (modules.some(({ inside, code }) => !inside && code.trim()) || differs.length > 0 || auto.length > 0 || links.some(({ id }) => id === 'template'));

const encode = (text: string) => new TextEncoder().encode(text);
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export async function withoutMacros(office: Office, name: string): Promise<Clean> {
	try {
		return await copyOf(office, name);
	} catch (error) {
		// A part that's damaged, or larger than any is.
		throw error instanceof ToolError ? error : cannot();
	}
}

async function copyOf(office: Office, name: string): Promise<Clean> {
	const archive = (await openArchive(office.blob))!;
	const main = (await mainPart(new Pack(archive)))?.name ?? '';
	const changed = new Map<string, string>();
	const text = async (part: string): Promise<string> => {
		const own = changed.get(part);
		if (own !== undefined) return own;
		const entry = archive.byName.get(part);
		return entry ? textOf(await archive.read(entry, MAX_PART)) : '';
	};

	// 1. Links that lead to macros go. What can't be reached any more goes with them.
	const sheets = new Set<string>();
	let signed = false;
	for (const { name: part } of archive.parts) {
		if (!/\.rels$/i.test(part)) continue;
		const xml = await text(part);
		const templates: string[] = [];
		const next = xml.replace(RELATIONSHIP, (tag) => {
			const { id = '', type = '', target = '', targetmode } = attributes(tag);
			const away = /^external$/i.test(targetmode ?? '') && /template$/i.test(type) && isAway(target);
			if (away) templates.push(id);
			if (SHEET_LINK.test(type)) sheets.add(id);
			signed ||= SIGNED.test(type);
			return away || MACRO_LINK.test(type) || SIGNED.test(type) || (/\/calcChain$/i.test(type) && /Macrosheet"/i.test(xml)) ? '' : tag;
		});
		if (next === xml) continue;
		changed.set(part, next);
		// The settings of a document name the link to its template.
		const owner = part.replace(/_rels\/([^/]+)\.rels$/i, '$1');
		for (const id of templates) {
			const settings = await text(owner);
			changed.set(owner, settings.replace(new RegExp(`<(?:\\w+:)?attachedTemplate\\b[^<>]*?["']${escaped(id)}["'][^<>]*?(?:/>|>\\s*</(?:\\w+:)?attachedTemplate>)`, 'g'), ''));
		}
	}
	const before = await reachable(archive, async (part) => textOf(await archive.read(archive.byName.get(part)!, MAX_PART)));
	const after = await reachable(archive, text);
	const gone = new Set(archive.parts.map((part) => part.name).filter((part) => (before.has(part) && !after.has(part)) || /(?:^|\/)(?:vbaProject\w*\.bin|vbaData\.xml)$/i.test(part) || /^_xmlsignatures\//i.test(part)));
	// The links of a part that's gone.
	for (const { name: part } of archive.parts) if (/\.rels$/i.test(part) && gone.has(part.replace(/_rels\/([^/]+)\.rels$/i, '$1'))) gone.add(part);

	// 2. A workbook's own list of sheets and names.
	if (office.program === 'excel') {
		if (/\.bin$/i.test(main)) {
			if (sheets.size) throw cannot();
		} else {
			const xml = await text(main);
			const next = withoutSheets(xml, sheets);
			if (next.xml !== xml) changed.set(main, next.xml);
			for (const { name: part } of next.names.length ? archive.parts : []) {
				if (gone.has(part) || !/^xl\/.*\.xml$/i.test(part) || part === main) continue;
				const own = await text(part);
				const free = withoutFormulas(own, mentioning(next.names), /\/worksheets\//i.test(part));
				if (free !== own) changed.set(part, free);
			}
		}
	}

	// 3. The list of what each part is.
	const types = '[Content_Types].xml';
	let ending = '';
	let list = (await text(types)).replace(/<(?:\w+:)?Override\b[^<>]*?(?:\/>|>\s*<\/(?:\w+:)?Override>)/g, (tag) => {
		const { partname = '', contenttype = '' } = attributes(tag);
		const part = partName('', partname);
		if (gone.has(part)) return '';
		if (part !== main) return tag;
		const kind = KINDS.find(([macros]) => new RegExp(`/vnd\\.${escaped(macros)}\\.macroEnabled(?:Template)?\\.main\\+xml$`, 'i').test(contenttype));
		if (!kind) return tag;
		ending = kind[2];
		return tag.replace(contenttype, `application/vnd.${kind[1]}.main+xml`);
	});
	const overridden = new Set(Array.from(list.matchAll(/<(?:\w+:)?Override\b[^<>]*>/g), ([tag]) => partName('', attributes(tag).partname ?? '')));
	list = list.replace(/<(?:\w+:)?Default\b[^<>]*?(?:\/>|>\s*<\/(?:\w+:)?Default>)/g, (tag) => {
		const { extension = '', contenttype = '' } = attributes(tag);
		if (!/vbaProject/i.test(contenttype)) return tag;
		const others = archive.parts.some(({ name: part }) => !gone.has(part) && !overridden.has(part) && part.toLowerCase().endsWith(`.${extension.toLowerCase()}`));
		return others ? tag.replace(contenttype, 'application/vnd.openxmlformats-officedocument.oleObject') : '';
	});
	changed.set(types, list);

	const file = `${baseName(name)}-without-macros.${ending || extOf(name)}`;
	const blob = await zipOf(archive, gone, changed);

	// 4. Opened again. Everything else has to be there, and nothing that runs.
	const copy = await openOfficeFile({ name: file, type: '', blob });
	const fresh = await openArchive(blob);
	const whole = fresh && archive.parts.every(({ name: part, sum, size }) => {
		const there = fresh.byName.get(part);
		return gone.has(part) ? !there : changed.has(part) ? !!there : there?.sum === sum && there.size === size;
	});
	// What can't be read could have macros, too.
	if (!whole || 'asks' in copy || copy.cut || copy.unread.length || copy.auto.length || copy.modules.some(({ inside }) => !inside) || copy.links.some(({ id }) => id === 'template')) throw cannot();
	return { blob, name: file, left: [...new Set(copy.modules.map(({ inside }) => inside!))], signed };
}

/** Every part that can be reached from the start of the file, going from link to link. */
async function reachable(archive: Archive, text: (part: string) => Promise<string>): Promise<Set<string>> {
	const seen = new Set<string>(['[Content_Types].xml']);
	const open = [''];
	for (let part = open.pop(); part !== undefined; part = open.pop()) {
		const folder = folderOf(part);
		const rels = `${folder}_rels/${part.slice(folder.length)}.rels`;
		if (!archive.byName.has(rels) || seen.has(rels)) continue;
		seen.add(rels);
		for (const [tag] of (await text(rels)).matchAll(RELATIONSHIP)) {
			const { target = '', targetmode } = attributes(tag);
			if (/^external$/i.test(targetmode ?? '')) continue;
			const next = partName(folder, target.replace(/#.*$/, ''));
			if (seen.has(next) || !archive.byName.has(next)) continue;
			seen.add(next);
			open.push(next);
		}
	}
	return seen;
}

/** A workbook without some of its sheets, and without names that run something. Names and views count sheets by position. */
export function withoutSheets(xml: string, ids: ReadonlySet<string>): { xml: string; names: string[] } {
	const names: string[] = [];
	const dropped: boolean[] = [];
	let shown = false;
	let next = xml.replace(/<(?:\w+:)?sheet\b[^<>]*?(?:\/>|>\s*<\/(?:\w+:)?sheet>)/g, (tag) => {
		const id = /\b\w+:id\s*=\s*["']([^"']+)/.exec(tag)?.[1] ?? '';
		const { name = '', state } = attributes(tag);
		dropped.push(ids.has(id));
		if (ids.has(id)) {
			names.push(name);
			return '';
		}
		shown ||= !/hidden/i.test(state ?? '');
		return tag;
	});
	if (dropped.length && dropped.every(Boolean)) throw new ToolError(uiLabel('This file has nothing but macros, so there’s nothing left to save.'));
	// Excel doesn't open a workbook that shows no sheet at all.
	if (names.length && !shown) next = next.replace(/(<(?:\w+:)?sheet\b[^<>]*?)\sstate\s*=\s*(?:"[^"]*"|'[^']*')/, '$1');
	const asks = mentioning(names);
	const moved = (index: number) => index - dropped.slice(0, index).filter(Boolean).length;
	next = next.replace(/<((?:\w+:)?definedName)\b([^<>]*)>([^<]*)<\/\1>/g, (tag, _: string, own: string, place: string) => {
		const { name = '', localsheetid, xlm } = attributes(own);
		const index = localsheetid === undefined ? null : Number(localsheetid);
		if (/^(?:_xlnm\.)?auto_(?:open|close|activate|deactivate)/i.test(name) || (index !== null && dropped[index]) || (names.length && (/^(?:1|true)$/.test(xlm ?? '') || asks.test(plain(place))))) return '';
		return index === null ? tag : tag.replace(/(\blocalSheetId\s*=\s*["'])\d+/, (_all, start: string) => `${start}${moved(index)}`);
	});
	next = next.replace(/<((?:\w+:)?definedNames)\b[^<>]*>\s*<\/\1>/g, '');
	if (names.length) next = next.replace(/\b(activeTab|firstSheet)(\s*=\s*["'])(\d+)/g, (_, attribute: string, between: string, index: string) => `${attribute}${between}${dropped[Number(index)] ? 0 : moved(Number(index))}`);
	return { xml: next, names };
}

/** A formula that takes something from one of these sheets: Macro1!A1 or 'My macros'!A1 */
const mentioning = (sheets: readonly string[]) => new RegExp(sheets.length ? `(?:'(?:${sheets.map((name) => escaped(name.replaceAll("'", "''"))).join('|')})'|(?<![\\w.'])(?:${sheets.map(escaped).join('|')}))!` : '(?!)', 'i');

/** Cells that ask a macro sheet for something keep the last answer, and lose the question. */
function withoutFormulas(xml: string, sheets: RegExp, cells: boolean): string {
	const asks = (formula: string) => sheets.test(plain(formula));
	const formula = /<((?:\w+:)?f)\b([^<>]*?)(?:\/>|>([^<]*)<\/\1>)/g;
	const shared = new Set<string>();
	if (cells) for (const [, , own, text = ''] of xml.matchAll(formula)) if (asks(text)) shared.add(attributes(own!).si ?? '');
	const next = shared.size ? xml.replace(formula, (tag, _: string, own: string, text = '') => (asks(text as string) || shared.has(attributes(own).si || '-') ? '' : tag)) : xml;
	// Somewhere else, such as a chart or a rule for colours. Nobody can tell what it should say instead.
	for (const [, text] of next.matchAll(/<(?:\w+:)?(?:f|formula\d?)\b[^<>]*>([^<]*)</g)) if (asks(text!)) throw cannot();
	return next;
}

/** A new ZIP. What doesn't change is taken from the old one, packed as it is and with its own checksum. */
async function zipOf(archive: Archive, gone: ReadonlySet<string>, changed: ReadonlyMap<string, string>): Promise<Blob> {
	const pieces: BlobPart[] = [];
	const list: BlobPart[] = [];
	const done = new Set<string>();
	let at = 0;
	let size = 0;
	const add = (part: Pick<Part, 'name' | 'method' | 'sum' | 'packed' | 'size'>, data: Blob | Uint8Array<ArrayBuffer>) => {
		const name = encode(part.name);
		const head = new Uint8Array(30 + name.length);
		const entry = new Uint8Array(46 + name.length);
		for (const [bytes, start, mark] of [[head, 4, 0x04034b50], [entry, 6, 0x02014b50]] as const) {
			const view = viewOf(bytes);
			view.setUint32(0, mark, true);
			view.setUint16(start, 20, true);
			// Names are in UTF-8.
			view.setUint16(start + 2, 0x800, true);
			view.setUint16(start + 4, part.method, true);
			// The first of January 1980, as Office writes it.
			view.setUint32(start + 6, 0x00210000, true);
			view.setUint32(start + 10, part.sum, true);
			view.setUint32(start + 14, part.packed, true);
			view.setUint32(start + 18, part.size, true);
			view.setUint16(start + 22, name.length, true);
			bytes.set(name, bytes.length - name.length);
		}
		viewOf(entry).setUint16(4, 20, true);
		viewOf(entry).setUint32(42, at, true);
		pieces.push(head, data);
		list.push(entry);
		at += head.length + part.packed;
		size += entry.length;
	};
	for (const part of archive.parts) {
		if (gone.has(part.name) || done.has(part.name)) continue;
		done.add(part.name);
		const own = changed.get(part.name);
		if (own === undefined) {
			const [from, to] = await archive.place(part);
			add({ ...part, packed: to - from }, archive.blob.slice(from, to));
			continue;
		}
		const bytes = encode(own);
		const packed = new Uint8Array(deflateSync(bytes, { level: 6 }));
		add({ name: part.name, method: 8, sum: crc32(bytes), packed: packed.length, size: bytes.length }, packed);
	}
	const end = new Uint8Array(22);
	const view = viewOf(end);
	view.setUint32(0, 0x06054b50, true);
	view.setUint16(8, list.length, true);
	view.setUint16(10, list.length, true);
	view.setUint32(12, size, true);
	view.setUint32(16, at, true);
	return new Blob([...pieces, ...list, end]);
}
