/**
 * Spreadsheet files before SheetJS opens them. SheetJS unpacks whatever a ZIP holds and makes a cell for all that a
 * merge, a link or a repeat covers, so what doesn't fit has to be found first. It also doesn't say what OpenDocument
 * files hide, and damages the text of web pages that are called .xls.
 */
import { phrase, ToolError } from '@tiffin/core';
import { Inflate } from 'fflate';
import { CP1252, decodeText } from './office-csv';
import { MAX_SHEET_COLUMNS } from './sheet-limits';
import { scanZip } from './zip';

export interface Room {
	/** The file, for messages. */
	name: string;
	/** The most cells that can be open at once, and how many of them other files have. */
	cells: number;
	used: number;
	/** The most bytes the file may unpack to. */
	bytes: number;
}

/** A cell that covers the ones below it, down to the row `to`. */
export interface Merged {
	column: number;
	from: number;
	to: number;
}

export const unreadable = (name: string) =>
	new ToolError(phrase('Couldn’t read “{name}” as a spreadsheet.', { name }), 'It may be damaged. Open it in the app it came from and save a new copy.');

const tooLarge = ({ name, cells }: Room) =>
	new ToolError(
		phrase('“{name}” takes this past {count} cells, the most this device can work with at once.', { name, count: cells.toLocaleString('en-US') }),
		'Use fewer files, or save part of this one as a file of its own and open that.'
	);

export const tooWide = (name: string, columns: number, advice?: string) =>
	new ToolError(phrase('“{name}” has {count} columns. An Excel sheet holds 16,384.', { name, count: columns.toLocaleString('en-US') }), advice);

/** Counts cells before they're made. */
export function counter(room: Room): (cells: number) => void {
	let { used } = room;
	return (cells) => {
		if ((used += cells) > room.cells) throw tooLarge(room);
	};
}

// ── ZIP: .xlsx, .xlsb and .ods ─────────────────────────────────────

/** What an OpenDocument sheet hides, as a first row or column and a number of them. */
export interface OdsSheet {
	hidden: boolean;
	rows: [from: number, count: number][];
	columns: [from: number, count: number][];
}

const CHUNK = 16 * 1024;
const TAGS = /<(?:\w+:)?(col|hyperlink|style|table-properties|table|table-column|table-row|(?:covered-)?table-cell)(?=[\s/>])([^>]*)>/g;
const columnNumber = (letters: string) => [...letters].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0);

/** Unpacks every part once without keeping it. Gives what the sheets of an OpenDocument file hide. */
export function checkZip(bytes: Uint8Array, room: Room): OdsSheet[] {
	const { name } = room;
	const parts = scanZip(bytes);
	if (!parts) throw unreadable(name);
	if (parts.reduce((sum, part) => sum + part.size, 0) > room.bytes) throw tooLarge(room);
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
	const latin = new TextDecoder('latin1');
	const count = counter(room);
	const sheets: OdsSheet[] = [];
	const hiddenStyles = new Set<string>();
	let size = 0;
	let style = '';
	let row = 0;
	let column = 0;
	let times = 1;

	const read = (kind: string, attributes: string, ods: boolean) => {
		if (kind === 'col') {
			const last = Number(/\bmax=["'](\d+)/.exec(attributes)?.[1]);
			if (last > MAX_SHEET_COLUMNS) throw tooWide(name, last);
		} else if (kind === 'hyperlink') {
			const range = /\bref=["']([A-Z]+)(\d+):([A-Z]+)(\d+)/.exec(attributes);
			if (range) count((columnNumber(range[3]!) - columnNumber(range[1]!) + 1) * (Number(range[4]) - Number(range[2]) + 1));
		}
		if (!ods) return;
		const repeat = Number(/-repeated=["'](\d+)/.exec(attributes)?.[1] ?? 1);
		const hidden = /\bvisibility=["'](?:collapse|filter)/.test(attributes);
		if (kind === 'style') style = /(?:^|\s)style:name=["']([^"']*)/.exec(attributes)?.[1] ?? '';
		else if (kind === 'table-properties') {
			if (/\bdisplay=["']false/.test(attributes)) hiddenStyles.add(style);
		} else if (kind === 'table') {
			sheets.push({ hidden: hiddenStyles.has(/\bstyle-name=["']([^"']*)/.exec(attributes)?.[1] ?? ''), rows: [], columns: [] });
			row = column = 0;
		} else if (kind === 'table-column') {
			if (hidden) sheets.at(-1)?.columns.push([column, repeat]);
			column += repeat;
		} else if (kind === 'table-row') {
			if (hidden) sheets.at(-1)?.rows.push([row, repeat]);
			row += repeat;
			times = repeat;
		} else if (kind === 'covered-table-cell') count(repeat);
		// A blank cell closes itself, and SheetJS skips it: the last ones in a sheet repeat to its very end.
		else if (kind === 'table-cell' && !attributes.endsWith('/')) count(times * repeat);
	};

	try {
		for (const part of parts) {
			const ods = part.name === 'content.xml';
			let rest = '';
			const unpacked = (chunk: Uint8Array) => {
				if ((size += chunk.length) > room.bytes) throw tooLarge(room);
				const text = rest + latin.decode(chunk);
				const end = text.lastIndexOf('>') + 1;
				for (const [, kind, attributes] of text.slice(0, end).matchAll(TAGS)) read(kind!, attributes!, ods);
				rest = text.length - end > CHUNK ? '' : text.slice(end);
			};
			// SheetJS goes by the header in front of each part. The directory can say something else.
			const at = part.offset;
			const start = at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true);
			const stored = view.getUint16(at + 8, true) === 0;
			const data = bytes.subarray(start, start + (stored ? view.getUint32(at + 18, true) : part.compressedSize));
			if (!stored && !data.length && !part.name.endsWith('/')) throw unreadable(name);
			const inflate = new Inflate(unpacked);
			for (let i = 0; i < data.length; i += CHUNK) {
				if (stored) unpacked(data.subarray(i, i + CHUNK));
				else inflate.push(data.subarray(i, i + CHUNK), i + CHUNK >= data.length);
			}
		}
	} catch (error) {
		throw error instanceof ToolError ? error : unreadable(name);
	}
	return sheets;
}

// ── XML and web pages called .xls ──────────────────────────────────

/** The text of a page or an XML file, in the encoding it says it has unless it's plainly UTF-8. */
export function markupText(bytes: Uint8Array): { text: string; damaged: number } {
	const { text, charset, damaged } = decodeText(bytes);
	const head = new TextDecoder('latin1').decode(bytes.subarray(0, 4096));
	const declared = /<(?:\?xml[^>]*\bencoding|meta[^>]*\bcharset)\s*=\s*["']?\s*([\w-]+)/i.exec(head)?.[1];
	if (charset === CP1252 && declared && !/^utf/i.test(declared)) {
		try {
			return { text: new TextDecoder(declared).decode(bytes), damaged: 0 };
		} catch {
			// Not an encoding that browsers know.
		}
	}
	return { text, damaged };
}

/** Excel's XML files from 2003 give merged cells and repeated columns as a number. */
export function checkXml(xml: string, room: Room): void {
	const count = counter(room);
	for (const [tag] of xml.matchAll(/<(?:\w+:)?(?:Cell|Column)\b[^>]*\b(?:MergeAcross|MergeDown|Span)=[^>]*>/g)) {
		const covers = (attribute: string) => Number(new RegExp(`\\b${attribute}=["'](\\d+)`).exec(tag)?.[1] ?? 0) + 1;
		count(covers('MergeAcross') * covers('MergeDown') * covers('Span'));
	}
}

/** Named characters from U+00A0 on, in order. */
const LATIN =
	'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml'.split(' ');
const NAMED = new Map<string, string>([
	...LATIN.map((name, i): [string, string] => [name, String.fromCharCode(0xa0 + i)]),
	['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"], ['ensp', ' '], ['emsp', ' '], ['thinsp', ' '],
	['ndash', '–'], ['mdash', '—'], ['lsquo', '‘'], ['rsquo', '’'], ['sbquo', '‚'], ['ldquo', '“'], ['rdquo', '”'], ['bdquo', '„'], ['lsaquo', '‹'], ['rsaquo', '›'],
	['hellip', '…'], ['bull', '•'], ['euro', '€'], ['trade', '™'], ['dagger', '†'], ['Dagger', '‡'], ['permil', '‰'], ['minus', '−'], ['ne', '≠'], ['le', '≤'], ['ge', '≥'],
	['larr', '←'], ['uarr', '↑'], ['rarr', '→'], ['darr', '↓'], ['zwnj', '\u200c'], ['zwj', '\u200d'], ['lrm', '\u200e'], ['rlm', '\u200f']
]);

/** The oldest names work without their semicolon too. */
const BARE = new Set([...LATIN, 'amp', 'lt', 'gt', 'quot']);

const decodeEntities = (text: string) =>
	text.replace(/&(?:#(\d{1,7});?|#x([\da-f]{1,6});?|(\w+)(;?))/gi, (whole, decimal?: string, hex?: string, name?: string, end?: string) => {
		if (name) return (end || BARE.has(name) ? (NAMED.get(name) ?? (end && NAMED.get(name.toLowerCase()))) : '') || whole;
		const code = decimal ? Number(decimal) : parseInt(hex!, 16);
		// Browsers read 128 to 159 as the characters Windows has there, such as ’ and –.
		if (code >= 0x80 && code < 0xa0) return new TextDecoder('windows-1252').decode(Uint8Array.of(code));
		return !code || code > 0x10ffff || (code >= 0xd800 && code < 0xe000) ? '\ufffd' : String.fromCodePoint(code);
	});

/** Comments, scripts and styles, then tags, then text. A tag with a stray quotation mark is still a tag. */
const TOKENS = /<!--[\s\S]*?(?:-->|$)|<[!?][^<>]*>|<(?:script|style)\b[\s\S]*?(?:<\/(?:script|style)\s*>|$)|<(\/?)([a-z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'"<>])*|[^<>]*)>|[^<]+|</gi;
/** Tags that start a new line. */
const BLOCKS = /^(?:p|div|li|ul|ol|dl|dt|dd|h[1-6]|pre|address|blockquote|center|hr)$/;

export interface WebTable {
	rows: string[][];
	merged: Merged[];
	hiddenRows: Set<number>;
	hiddenColumns: Set<number>;
}

const hides = (attributes: string) => /\bdisplay\s*:\s*none\b/i.test(attributes);
/** How far a cell or a <col> reaches, up to the most that browsers go by. */
const across = (attributes: string) => Math.min(1000, Number(/\b(?:col)?span\s*=\s*["']?\s*(\d+)/i.exec(attributes)?.[1]) || 1);
const down = (attributes: string) => Math.min(65_534, Number(/\browspan\s*=\s*["']?\s*(\d+)/i.exec(attributes)?.[1]) || 1);

/** The tables of a web page as rows of text, laid out as a browser does. A table inside another adds its rows to it. */
export function webTables(html: string, room: Room): WebTable[] {
	const count = counter(room);
	const tables: WebTable[] = [];
	let depth = 0;
	let table: WebTable | undefined;
	let row: string[] | undefined;
	let cell: { text: string; column: number; hidden: boolean; rows: number } | undefined;
	/** Where the next cell goes, and the next column that a <col> is about. */
	let next = 0;
	let nextCol = 0;
	/** For each column, the first row that no cell above reaches into. */
	let free: number[] = [];
	/** Columns where every value so far is hidden, or not. */
	let veiled = new Map<number, boolean>();

	const startRow = (attributes: string) => {
		count(1);
		table!.rows.push((row = []));
		if (hides(attributes)) table!.hiddenRows.add(table!.rows.length - 1);
		next = 0;
	};
	const closeCell = () => {
		if (!cell || !table || !row) return;
		const { column, hidden, rows } = cell;
		const text = decodeEntities(cell.text.replace(/ {2,}/g, ' ').replace(/ *\n */g, '\n').trim()).replace(/\u00a0/g, ' ');
		cell = undefined;
		if (!text.trim()) return;
		// The row itself has been counted as one.
		count(column + 1 - Math.max(1, row.length));
		while (row.length < column) row.push('');
		row.push(text);
		veiled.set(column, hidden && (veiled.get(column) ?? true));
		const from = table.rows.length - 1;
		if (rows > 1) table.merged.push({ column, from, to: from + rows - 1 });
	};
	const closeTable = () => {
		const { rows, hiddenRows, hiddenColumns } = table ?? { rows: [], hiddenRows: new Set<number>(), hiddenColumns: new Set<number>() };
		for (const [column, all] of veiled) if (all) hiddenColumns.add(column);
		for (const column of hiddenColumns) if (!veiled.has(column)) hiddenColumns.delete(column);
		for (const at of hiddenRows) if (!rows[at]?.length) hiddenRows.delete(at);
		veiled = new Map();
		table = undefined;
	};

	for (const [token, closing, name, attributes = ''] of html.matchAll(TOKENS)) {
		const tag = name?.toLowerCase();
		if (!tag) {
			if (cell && (token === '<' || !token.startsWith('<'))) cell.text += token.replace(/[\t\n\f\r ]+/g, ' ');
		} else if (tag === 'table') {
			closeCell();
			row = undefined;
			free = [];
			nextCol = 0;
			if (!closing) {
				if (!depth++) tables.push((table = { rows: [], merged: [], hiddenRows: new Set(), hiddenColumns: new Set() }));
			} else if (depth && !--depth) closeTable();
			else if (table) {
				// The cell around this table goes on below it.
				startRow('');
				cell = { text: '', column: next++, hidden: false, rows: 1 };
			}
		} else if (!table) continue;
		else if (tag === 'tr') {
			closeCell();
			row = undefined;
			if (!closing) startRow(attributes);
		} else if (tag === 'td' || tag === 'th') {
			closeCell();
			if (closing) continue;
			if (!row) startRow('');
			const at = table.rows.length - 1;
			while ((free[next] ?? 0) > at) next++;
			if (next >= MAX_SHEET_COLUMNS) throw tooWide(room.name, next + 1);
			const rows = down(attributes);
			cell = { text: '', column: next, hidden: hides(attributes), rows };
			for (const end = next + across(attributes); next < end; next++) if (rows > 1) free[next] = at + rows;
		} else if (tag === 'col') {
			const end = Math.min(nextCol + across(attributes), MAX_SHEET_COLUMNS);
			for (; nextCol < end; nextCol++) if (hides(attributes)) table.hiddenColumns.add(nextCol);
		} else if (!cell) continue;
		else if (tag === 'br') cell.text += '\n';
		else if (BLOCKS.test(tag) && cell.text.trim() && !cell.text.endsWith('\n')) cell.text += '\n';
	}
	closeCell();
	closeTable();
	return tables;
}
