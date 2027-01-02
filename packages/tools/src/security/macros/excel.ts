/**
 * Excel 4 macros: formulas in sheets of their own, from before VBA. Excel still runs them, and many programs overlook them.
 * Also what a workbook asks other programs for (DDE).
 */
import { zipSync } from 'fflate';
import type { CfbEntry } from '../../lib/cfb';
import { loadXlsx } from '../../lib/sheets';
import { viewOf, type Archive } from '../archive';
import { attributes, plain, textOf, type Link, type Relation } from './links';
import type { Module } from './vba';

/** A name that Excel runs by itself, and the cell it stands for. */
export interface Auto {
	when: 'open' | 'close';
	name: string;
	place: string;
}
export interface Sheets {
	modules: Module[];
	auto: Auto[];
	links: Link[];
	/** Sheets that couldn't be read. */
	unread: string[];
}
interface Cell { address: string; formula?: string; value?: string }

const MAX_CELLS = 50_000;
const MAX_PART = 64 * 1024 * 1024;

const column = (letters: string) => [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
/** In the order that Excel runs them: down a column, then the next one. */
function sheetModule(name: string, hidden: number, cells: Cell[]): Module {
	const placed = cells.slice(0, MAX_CELLS).map((cell) => {
		const [, letters = '', row = ''] = /^([A-Z]+)(\d+)$/.exec(cell.address) ?? [];
		return { ...cell, column: column(letters), row: Number(row) };
	}).sort((a, b) => a.column - b.column || a.row - b.row);
	return { name, kind: 'sheet', hidden, code: placed.map(({ address, formula, value = '' }) => `${address}: ${formula !== undefined ? `=${formula}` : value}`.replace(/[\r\n]+/g, ' ')).join('\n') };
}

function autoOf(name: string, place: string): Auto[] {
	const when = /^(?:_xlnm\.)?auto_(?:(open|activate)|close|deactivate)/i.exec(name);
	return when ? [{ when: when[1] ? 'open' : 'close', name: name.replace(/^_xlnm\./, ''), place }] : [];
}

const MACRO_SHEET = /^xl(?:Intl)?Macrosheet$/i;
const states = (state: string | undefined) => (state === 'veryHidden' ? 2 : state === 'hidden' ? 1 : 0);

/** The macro sheets of an .xlsm, .xlsb or .xlam. `main` is the workbook's own part. */
export async function sheetsInZip(archive: Archive, main: string, list: readonly Relation[], path: (target: string) => string): Promise<Sheets> {
	const out: Sheets = { modules: [], auto: [], links: [], unread: [] };
	const sheets = list.filter(({ type, external }) => !external && MACRO_SHEET.test(type));
	const read = async (name: string) => archive.read(archive.byName.get(name)!, MAX_PART);
	for (const { target, type } of list) {
		if (!/^externalLink$/i.test(type)) continue;
		const bytes = await read(path(target)).catch(() => null);
		if (bytes) out.links.push(...(/\.bin$/i.test(target) ? ddeInBinary(bytes) : ddeInXml(textOf(bytes))));
	}
	if (/\.bin$/i.test(main)) {
		if (sheets.length) await binarySheets(archive, main, sheets.map(({ target }) => path(target)), out);
		return out;
	}
	const workbook = textOf(await read(main));
	for (const [, tag, place] of workbook.matchAll(/<(?:\w+:)?definedName\b([^>]*)>([^<]*)</g)) out.auto.push(...autoOf(attributes(tag!).name ?? '', plain(place!)));
	if (!sheets.length) return out;
	const names = new Map(Array.from(workbook.matchAll(/<(?:\w+:)?sheet\b[^>]*>/g), ([tag]) => {
		const { name = '', state } = attributes(tag);
		return [/\b\w+:id\s*=\s*["']([^"']+)/.exec(tag)?.[1] ?? '', { name, hidden: states(state) }] as const;
	}));
	const shared = list.find(({ type }) => /^sharedStrings$/i.test(type));
	let texts: string[] | undefined;
	for (const { id, target } of sheets) {
		const { name = target, hidden = 0 } = names.get(id) ?? {};
		try {
			const xml = textOf(await read(path(target)));
			const cells: Cell[] = [];
			for (const [, tag, body] of xml.matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
				const { r: address, t: type } = attributes(tag!);
				if (!address || !body || cells.length >= MAX_CELLS) continue;
				const formula = /<(?:\w+:)?f\b[^>]*>([^<]*)</.exec(body)?.[1];
				let value = /<(?:\w+:)?(?:v|t)\b[^>]*>([^<]*)</.exec(body)?.[1];
				if (type === 's' && value !== undefined && shared && formula === undefined) {
					texts ??= Array.from(textOf(await read(path(shared.target))).matchAll(/<(?:\w+:)?si\b[^>]*>([\s\S]*?)<\/(?:\w+:)?si>/g), ([, si]) => Array.from(si!.matchAll(/<(?:\w+:)?t\b[^>]*>([^<]*)</g), ([, t]) => t).join(''));
					value = texts[Number(value)];
				}
				if (formula !== undefined || value) cells.push({ address, formula: formula === undefined ? undefined : plain(formula), value: value && plain(value) });
			}
			out.modules.push(sheetModule(name, hidden, cells));
		} catch {
			out.unread.push(name);
		}
	}
	return out;
}

/**
 * An .xlsb stores formulas as numbers. The spreadsheet library can write them out, but skips macro sheets. So it gets a copy
 * in which they're called ordinary sheets, and nothing else that isn't needed.
 */
async function binarySheets(archive: Archive, main: string, sheets: readonly string[], out: Sheets): Promise<void> {
	const folder = main.slice(0, main.lastIndexOf('/') + 1);
	const own = `${folder}_rels/${main.slice(folder.length)}.rels`;
	const parts: Record<string, Uint8Array> = {};
	const wanted = new Set([main, own, '[Content_Types].xml', '_rels/.rels', `${folder}sharedStrings.bin`, `${folder}styles.bin`, ...sheets]);
	try {
		for (const name of wanted) {
			const part = archive.byName.get(name);
			if (part) parts[name] = await archive.read(part, MAX_PART);
		}
		const encode = (text: string) => new TextEncoder().encode(text);
		parts[own] = encode(textOf(parts[own]!).replace(/"[^"]*\/xl(?:Intl)?Macrosheet"/gi, '"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"'));
		parts['[Content_Types].xml'] = encode(textOf(parts['[Content_Types].xml']!).replace(/vnd\.ms-excel\.(?:intl)?macrosheet/gi, 'vnd.ms-excel.worksheet'));
		await fromLibrary(zipSync(parts, { level: 0 }), out, () => true);
	} catch {
		out.unread.push(...sheets);
	}
}

async function fromLibrary(bytes: Uint8Array, out: Sheets, wanted: (type: unknown) => boolean): Promise<void> {
	const XLSX = await loadXlsx();
	const book = XLSX.read(bytes, { type: 'array', cellFormula: true, cellHTML: false, cellText: false, sheetStubs: false });
	for (const { Name, Ref } of book.Workbook?.Names ?? []) out.auto.push(...autoOf(Name, Ref));
	for (const [i, name] of book.SheetNames.entries()) {
		const sheet = book.Sheets[name] as Record<string, unknown> | undefined;
		if (!sheet || !wanted(sheet['!type'])) continue;
		const cells: Cell[] = [];
		for (const [address, own] of Object.entries(sheet)) {
			if (address.startsWith('!') || !own || cells.length >= MAX_CELLS) continue;
			const cell = own as { f?: string; v?: unknown };
			const value = cell.v === undefined ? undefined : String(cell.v as string | number | boolean);
			if (cell.f !== undefined || value) cells.push({ address, formula: cell.f, value });
		}
		if (cells.length) out.modules.push(sheetModule(name, book.Workbook?.Sheets?.[i]?.Hidden ?? 0, cells));
	}
}

// ── DDE ───────────────────────────────────────────────────────────

/** A program, and what it's told: cmd and /c calc.exe. Workbooks can name one instead of another workbook. */
const dde = (service: string, topic: string): Link[] => (service ? [{ id: 'dde', text: `${service} ${topic}`.slice(0, 2000) }] : []);

const ddeInXml = (xml: string): Link[] => Array.from(xml.matchAll(/<(?:\w+:)?ddeLink\b[^>]*>/g)).flatMap(([tag]) => {
	const { ddeservice = '', ddetopic = '' } = attributes(tag);
	return dde(ddeservice, ddetopic);
});

/** The first record of such a part says what kind of link it is. 1 is DDE. */
function ddeInBinary(bytes: Uint8Array): Link[] {
	try {
		const view = viewOf(bytes);
		// Number 360 and its size, each in one or two bytes, then the kind and two texts.
		if (bytes[0] !== 0xe8 || bytes[1] !== 0x02) return [];
		let at = bytes[2]! & 0x80 ? 4 : 3;
		const kind = view.getUint16(at, true);
		at += 2;
		const text = () => {
			const length = view.getUint32(at, true);
			const own = new TextDecoder('utf-16le').decode(bytes.subarray(at + 4, at + 4 + length * 2));
			at += 4 + length * 2;
			return own;
		};
		return kind === 1 ? dde(text(), text()) : [];
	} catch {
		return [];
	}
}

/** What an old .xls says about its sheets and links, before the whole of it is read. */
function* records(stream: Uint8Array): Generator<[id: number, data: Uint8Array]> {
	const view = viewOf(stream);
	for (let at = 0; at + 4 <= stream.length; ) {
		const size = view.getUint16(at + 2, true);
		yield [view.getUint16(at, true), stream.subarray(at + 4, at + 4 + size)];
		at += 4 + size;
	}
}

export async function sheetsInOld(file: Uint8Array, root: CfbEntry): Promise<Sheets & { sealed: boolean }> {
	const out = { modules: [], auto: [], links: [], unread: [], sealed: false } as Sheets & { sealed: boolean };
	const stream = root.children.find(({ name }) => /^(?:workbook|book)$/i.test(name))?.read?.();
	if (!stream) return out;
	const macros = new Map<string, number>();
	const narrow = (bytes: Uint8Array) => new TextDecoder('windows-1252').decode(bytes);
	for (const [id, data] of records(stream)) {
		if (id === 0x2f) out.sealed = true;
		else if (id === 0x85 && data[5] === 1) {
			const wide = data[7]! & 1 && data.length > 8 + data[6]!;
			macros.set(wide ? new TextDecoder('utf-16le').decode(data.subarray(8, 8 + data[6]! * 2)) : narrow(data.subarray(data[7]! > 1 ? 7 : 8, 8 + data[6]!)), data[4]! & 3);
		} else if (id === 0x1ae && data.length > 5) {
			const length = viewOf(data).getUint16(2, true);
			if (length === 0x401 || length === 0x3a01) continue;
			const path = data[4]! & 1 ? new TextDecoder('utf-16le').decode(data.subarray(5, 5 + length * 2)) : narrow(data.subarray(5, 5 + length));
			// A program and its topic have this character between them.
			const [service, topic] = path.split('\x03');
			if (topic !== undefined && !/^[\x01\x02]/.test(service!)) out.links.push(...dde(service!, topic));
		}
	}
	if (!macros.size) return out;
	try {
		await fromLibrary(file, out, (type) => type === 'macro');
	} catch {
		// Said below.
	}
	for (const [name, hidden] of macros) {
		const known = out.modules.find((sheet) => sheet.name === name);
		if (known) known.hidden = hidden;
		else if (!out.modules.length) out.unread.push(name);
	}
	return out;
}
