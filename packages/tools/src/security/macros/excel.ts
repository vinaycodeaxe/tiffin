/**
 * Excel 4 macros: formulas in sheets of their own, from before VBA. Excel still runs them, and many programs overlook them.
 * Also what a workbook asks other programs for (DDE).
 */
import { zipSync } from 'fflate';
import type { CfbEntry } from '../../lib/cfb';
import { isGone } from '../../lib/gone';
import { loadXlsx } from '../../lib/sheets';
import { Unreadable, viewOf, type Part } from '../archive';
import type { Link } from './links';
import { folderOf, partName, type Pack } from './pack';
import type { Module } from './vba';
import { attributes, tagsIn, textOf, valuesIn } from './xml';

/** A name that Excel runs by itself, and the cell it stands for. */
export interface Auto {
	when: 'open' | 'close' | 'over';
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

const column = (letters: string) => [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
const letters = (column: number): string => (column > 0 ? letters(Math.floor((column - 1) / 26)) + String.fromCharCode(65 + ((column - 1) % 26)) : '');
/** In the order that Excel runs them: down a column, then the next one. */
function sheetModule(name: string, hidden: number, cells: Cell[]): Module {
	const placed = cells.map((cell) => {
		const [, letters = '', row = ''] = /^([A-Z]+)(\d+)$/.exec(cell.address) ?? [];
		return { ...cell, column: column(letters), row: Number(row) };
	}).sort((a, b) => a.column - b.column || a.row - b.row);
	return { name, kind: 'sheet', hidden, code: placed.map(({ address, formula, value = '' }) => `${address}: ${formula !== undefined ? `=${formula}` : value}`.replace(/[\r\n]+/g, ' ')).join('\n') };
}

function autoOf(name: string, place: string): Auto[] {
	const when = /^(?:_xlnm\.)?auto_(?:(open|activate)|close|deactivate)/i.exec(name.trim());
	return when ? [{ when: when[1] ? 'open' : 'close', name: name.trim().replace(/^_xlnm\./i, ''), place }] : [];
}

const MACRO_SHEET = /^xl(?:Intl)?Macrosheet$/i;
const states = (state: string | undefined) => (state === 'veryHidden' ? 2 : state === 'hidden' ? 1 : 0);
const names = (...list: string[]): ReadonlySet<string> => new Set(list);
const [BOOK, CELLS, STRINGS] = [names('definedName', 'sheet'), names('row', 'c', 'f', 'v', 't'), names('si', 't')];

/** The cells with something in them. One without an address comes after the one before it. */
function cellsIn(xml: string): { cells: (Cell & { isShared: boolean })[]; cut: boolean } {
	const cells: (Cell & { isShared: boolean })[] = [];
	let [row, place] = [0, 0];
	let cell: (Cell & { isShared: boolean }) | undefined;
	const done = () => {
		if (cell && (cell.formula !== undefined || cell.value)) cells.push(cell);
		cell = undefined;
	};
	for (const { name, source, text, isEnd, isEmpty } of tagsIn(xml, CELLS)) {
		if (isEnd || name === 'row' || name === 'c') done();
		if (isEnd) continue;
		if (cells.length >= MAX_CELLS) return { cells, cut: true };
		if (name === 'row') [row, place] = [Number(attributes(source).r) || row + 1, 0];
		else if (name === 'c') {
			const { r = '', t } = attributes(source);
			const [, own, line] = /^\s*([A-Z]{1,3})(\d{1,7})\s*$/i.exec(r) ?? [];
			if (own) [row, place] = [Number(line), column(own.toUpperCase())];
			else place++;
			if (!isEmpty) cell = { address: `${letters(place)}${row || 1}`, isShared: t === 's' };
		} else if (cell && name === 'f') cell.formula = (cell.formula ?? '') + text;
		else if (cell) cell.value = (cell.value ?? '') + text;
	}
	done();
	return { cells, cut: false };
}

/**
 * The macro sheets of an .xlsm, .xlsb or .xlam, and the names that start them. `books` are the parts that describe a workbook,
 * and `macros` those that say of themselves that they're macro sheets.
 */
export async function sheetsInZip(pack: Pack, main: Part, books: readonly string[], macros: ReadonlySet<Part>): Promise<Sheets> {
	const out: Sheets = { modules: [], auto: [], links: [], unread: [] };
	const list = await pack.linksOf(main.name);
	const folder = folderOf(main.name);
	const named = new Map<Part, { name: string; hidden: number }>();
	const sheets = new Set(macros);
	for (const { type, target, external } of list) {
		const part = external ? undefined : pack.find(partName(folder, target));
		if (MACRO_SHEET.test(type) && part) sheets.add(part);
		else if (MACRO_SHEET.test(type) && !external) out.unread.push(target);
	}
	if (/\.bin$/i.test(main.name)) {
		if (sheets.size) await binarySheets(pack, main, [...sheets], out);
		return out;
	}
	for (const workbook of books)
		for (const { name: tag, source, text, isEnd } of tagsIn(workbook, BOOK)) {
			if (isEnd) continue;
			const { name = '', state } = attributes(source);
			if (tag === 'definedName') out.auto.push(...autoOf(name, text));
			else {
				// Its number in the list of links has a prefix that can be anything.
				const own = valuesIn(source);
				const target = list.find(({ id }) => id && own.includes(id))?.target;
				const part = target === undefined ? undefined : pack.find(partName(folder, target));
				if (part && !named.has(part)) named.set(part, { name, hidden: states(state) });
			}
		}
	if (!sheets.size) return out;
	const shared = list.find(({ type }) => /^sharedStrings$/i.test(type));
	let texts: string[] | undefined;
	for (const part of sheets) {
		const { name, hidden } = named.get(part) ?? { name: part.name.slice(folderOf(part.name).length), hidden: 0 };
		try {
			const { cells, cut } = cellsIn(await pack.text(part));
			if (cut) out.unread.push(name);
			const strings = shared && pack.find(partName(folder, shared.target));
			if (strings && !texts && cells.some(({ isShared, formula }) => isShared && formula === undefined)) {
				texts = [];
				for (const { name: tag, text, isEnd } of tagsIn(await pack.text(strings), STRINGS)) {
					if (isEnd) continue;
					if (tag === 'si') texts.push('');
					else if (texts.length) texts[texts.length - 1] += text;
				}
			}
			out.modules.push(sheetModule(name, hidden, cells.map(({ isShared, ...cell }) => (isShared && cell.formula === undefined ? { ...cell, value: texts?.[Number(cell.value)] ?? '' } : cell))));
		} catch (error) {
			if (isGone(error)) throw error;
			out.unread.push(name);
		}
	}
	return out;
}

/**
 * An .xlsb stores formulas as numbers. The spreadsheet library can write them out, but skips macro sheets. So it gets a copy
 * in which they're called ordinary sheets, and nothing else that isn't needed.
 */
async function binarySheets(pack: Pack, main: Part, sheets: readonly Part[], out: Sheets): Promise<void> {
	const folder = folderOf(main.name);
	const own = pack.find(`${folder}_rels/${main.name.slice(folder.length)}.rels`);
	const types = pack.find('[Content_Types].xml');
	const parts: Record<string, Uint8Array> = {};
	const others = ['_rels/.rels', `${folder}sharedStrings.bin`, `${folder}styles.bin`].map((name) => pack.find(name));
	try {
		for (const part of new Set([main, own!, types!, ...others, ...sheets])) if (part) parts[part.name] = await pack.read(part);
		const encode = (text: string) => new TextEncoder().encode(text);
		parts[own!.name] = encode(textOf(parts[own!.name]!).replace(/(["'])[^"']*\/xl(?:Intl)?Macrosheet\1/gi, '"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"'));
		parts[types!.name] = encode(textOf(parts[types!.name]!).replace(/vnd\.ms-excel\.(?:intl)?macrosheet/gi, 'vnd.ms-excel.worksheet'));
		const known = out.modules.length;
		await fromLibrary(zipSync(parts, { level: 0 }), out, () => true);
		if (out.modules.length - known < sheets.length) throw new Unreadable('Some are missing');
	} catch (error) {
		if (isGone(error)) throw error;
		out.unread.push(...sheets.map(({ name }) => name));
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
			if (address.startsWith('!') || !own) continue;
			if (cells.length >= MAX_CELLS) {
				out.unread.push(name);
				break;
			}
			const cell = own as { f?: string; v?: unknown };
			const value = cell.v === undefined ? undefined : String(cell.v as string | number | boolean);
			if (cell.f !== undefined || value) cells.push({ address, formula: cell.f, value });
		}
		out.modules.push(sheetModule(name, book.Workbook?.Sheets?.[i]?.Hidden ?? 0, cells));
	}
}

// ── DDE ───────────────────────────────────────────────────────────

/** A program, and what it's told: cmd and /c calc.exe. Workbooks can name one instead of another workbook. */
const dde = (service: string, topic: string): Link[] => (service ? [{ id: 'dde', text: `${service} ${topic}`.slice(0, 2000) }] : []);

const DDE = names('ddeLink');
export const ddeInXml = (xml: string): Link[] => Array.from(tagsIn(xml, DDE)).flatMap(({ source, isEnd }) => {
	const { ddeservice = '', ddetopic = '' } = attributes(source);
	return isEnd ? [] : dde(ddeservice, ddetopic);
});

/** Parts of an .xlsb are records, too. A number that's larger than 127 goes on in the next byte. */
function* binaryRecords(bytes: Uint8Array): Generator<[id: number, data: Uint8Array]> {
	let at = 0;
	while (at < bytes.length) {
		let id = bytes[at++]!;
		if (id & 0x80) id = (id & 0x7f) | ((bytes[at++] ?? 0) << 7);
		let size = 0;
		for (let shift = 0; shift < 28; shift += 7) {
			const own = bytes[at++] ?? 0;
			size |= (own & 0x7f) << shift;
			if (!(own & 0x80)) break;
		}
		yield [id, bytes.subarray(at, (at += size))];
	}
}
/** A record at the start of such a part says what kind of link it is. 1 is DDE. Then two texts follow. */
export function ddeInBinary(bytes: Uint8Array): Link[] {
	for (const [id, data] of binaryRecords(bytes)) {
		if (id !== 360 || data.length < 10) continue;
		const view = viewOf(data);
		if (view.getUint16(0, true) !== 1) continue;
		const size = Math.min(view.getUint32(2, true) * 2, data.length - 6);
		const wide = new TextDecoder('utf-16le');
		return dde(wide.decode(data.subarray(6, 6 + size)), wide.decode(data.subarray(10 + size, 10 + size + 4000)));
	}
	return [];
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

export interface OldSheets extends Sheets {
	/** Its contents are locked, and so are the names of its sheets. */
	sealed: boolean;
	/** Modules with code from Excel 5 and 95, which was stored in another way. */
	older: string[];
}
export async function sheetsInOld(file: Uint8Array, root: CfbEntry): Promise<OldSheets> {
	const out: OldSheets = { modules: [], auto: [], links: [], unread: [], sealed: false, older: [] };
	const macros = new Map<string, number>();
	const narrow = (bytes: Uint8Array) => new TextDecoder('windows-1252').decode(bytes);
	// A file for Excel 95 and 97 has two of them.
	for (const { name: own, read } of root.children) {
		if (!read || !/^(?:workbook|book)$/i.test(own)) continue;
		for (const [id, data] of records(read())) {
			if (id === 0x2f) out.sealed = true;
			else if (id === 0x85 && (data[5] === 1 || data[5] === 6)) {
				const wide = data[7]! & 1 && data.length > 8 + data[6]!;
				const name = wide ? new TextDecoder('utf-16le').decode(data.subarray(8, 8 + data[6]! * 2)) : narrow(data.subarray(data[7]! > 1 ? 7 : 8, 8 + data[6]!));
				if (data[5] === 1) macros.set(name, data[4]! & 3);
				else out.older.push(name);
			} else if (id === 0x1ae && data.length > 5) {
				const length = viewOf(data).getUint16(2, true);
				if (length === 0x401 || length === 0x3a01) continue;
				const path = data[4]! & 1 ? new TextDecoder('utf-16le').decode(data.subarray(5, 5 + length * 2)) : narrow(data.subarray(5, 5 + length));
				// A program and its topic have this character between them.
				const [service, topic] = path.split('\x03');
				if (topic !== undefined && !/^[\x01\x02]/.test(service!)) out.links.push(...dde(service!, topic));
			}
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
		else out.unread.push(name);
	}
	return out;
}
