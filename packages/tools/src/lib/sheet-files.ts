/**
 * Spreadsheet files before SheetJS opens them. SheetJS unpacks whatever a ZIP holds and makes a cell for all that a
 * merge, a link or a repeat covers, so what doesn't fit has to be found first. It also doesn't say what OpenDocument
 * files hide, and damages the text of web pages that are called .xls.
 */
import { phrase, ToolError } from '@tiffin/core';
import { inflateSync } from 'fflate';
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
		if (cells > 0) used += cells;
		if (used > room.cells) throw tooLarge(room);
	};
}

/** What SheetJS doesn't say about a sheet, or gets wrong. */
export interface SheetFacts {
	hidden?: boolean;
	/** Rows and columns that are hidden: the first one, and how many there are. */
	rows?: [from: number, count: number][];
	columns?: [from: number, count: number][];
	/** Formulas saved without a result. */
	uncalculated?: number;
}

// ── ZIP: .xlsx, .xlsb and .ods ─────────────────────────────────────

/** What SheetJS unpacks a ZIP to. */
export interface Parts {
	FullPaths: string[];
	FileIndex: { name: string; type: 2; content: Uint8Array }[];
}

/** Parts that aren't needed. Some are large, and some are .bin files of another kind. */
const UNUSED = /(?:^|[\\/])(?:media|drawings|charts|theme|embeddings|pivotcache|externallinks|printersettings|activex|customxml)[\\/]|vbaproject|customproperty|comments?\d*\.\w+$/;

/** Unpacks a spreadsheet within the limits. SheetJS gets the parts instead of the ZIP, so it reads the very bytes that were checked. */
export function unpack(bytes: Uint8Array, room: Room): { parts: Parts; facts: SheetFacts[] } {
	const { name: file } = room;
	const listed = scanZip(bytes)?.map((part) => ({ ...part, name: part.name.toLowerCase() })).filter(({ name }) => /\.(?:xml|rels|bin)$/.test(name) && !UNUSED.test(name));
	if (!listed) throw unreadable(file);
	if (listed.reduce((sum, { size }) => sum + size, 0) > room.bytes) throw tooLarge(room);
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
	const count = counter(room);
	const parts = new Map<string, Uint8Array>();
	let facts: SheetFacts[] = [];
	try {
		for (const { name, method, offset, compressedSize, size } of listed) {
			if (parts.has(name)) continue;
			const start = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
			const packed = bytes.subarray(start, start + compressedSize);
			// However much there really is, this stops at `size`.
			let content: Uint8Array = method ? inflateSync(packed, { out: new Uint8Array(size) }) : packed.slice();
			if (name.endsWith('.bin')) {
				if (!checkRecords(content, count)) continue;
			} else {
				// UTF-16 becomes UTF-8, where each letter of a tag is one byte.
				if (content[0] === 0xff || content[0] === 0xfe) content = new TextEncoder().encode(decodeText(content).text);
				if (name === 'content.xml' || name === 'styles.xml') {
					const xml = withoutComments(new TextDecoder('utf-8', { fatal: true }).decode(content));
					// SheetJS writes out the digits of a number format.
					for (const [tag] of xml.matchAll(NUMBERS)) if (/(?:digits|places)[^\s=]*="(?!\d{0,3}")/i.test(tag)) throw unreadable(file);
					if (name === 'content.xml') facts = readOds(xml, room, count);
				} else checkMarkup(content, room, count);
			}
			parts.set(name, content);
		}
	} catch (error) {
		throw error instanceof ToolError ? error : unreadable(file);
	}
	const FileIndex = Array.from(parts, ([name, content]) => {
		let reads = 0;
		return {
			name,
			type: 2 as const,
			// A file can say that all its sheets are in one part, and SheetJS would read it again for each. It looks twice each time.
			get content() {
				if (++reads > 4) throw unreadable(file);
				return content;
			}
		};
	});
	return { parts: { FullPaths: [...parts.keys()], FileIndex }, facts };
}

type Count = ReturnType<typeof counter>;

/** Links, fonts, columns, formulas, cells, rows and texts, found as SheetJS finds them. */
const MARKUP = /<(?:\w+:)?(?:(hyperlink|fonts)\b|col\b([^<>]*)>|(f)\b[^<>]*>|c[ />])|<\/(?:\w+:)?(row|si|sstItem|f)>/g;
/** The first and last column of a range. SheetJS takes them with or without quotation marks, spaces and capitals. */
const EDGE = /(?:^|[\s:])(?:min|max)[^\s=]*\s*=\s*["']?\s*([^\s"'>]*)/gi;

/** The XML of an Excel sheet, or of its texts. Letters and bytes are one to one here. A tag gets another name (x at its end) to hide it from SheetJS. */
function checkMarkup(part: Uint8Array, { name }: Room, count: Count): void {
	/** Where the text of a formula starts. */
	let text: number | undefined;
	for (const { 0: found, 1: unwanted, 2: columns, 3: formula, 4: ended, index } of new TextDecoder('latin1').decode(part).matchAll(MARKUP)) {
		const end = index + found.length;
		// SheetJS copies a formula for every cell that shares it. That there is one is enough.
		if (ended === 'f' && text) part.fill(0x30, text, index);
		text = formula ? (text ?? end) : undefined;
		// It makes a cell for each one that a link covers, and gives up at a font whose colour isn't in the theme.
		if (unwanted) part[end - 1] = 0x78;
		// It makes a copy for each column in a range. Only hidden ones matter.
		else if (columns !== undefined && !/hidden/i.test(columns)) part[end - columns.length - 2] = 0x78;
		else if (columns !== undefined) {
			const edges = Array.from(columns.matchAll(EDGE), ([, edge]) => parseInt(edge!, 10));
			const last = Math.max(...edges);
			if (last > MAX_SHEET_COLUMNS) throw tooWide(name, last);
			if (edges.some((edge) => !(edge >= 0))) throw unreadable(name);
			count(((last - Math.min(...edges) + 1) * Math.max(1, columns.length / 500)) / 4);
		}
		// Filled cells are counted later. Blank ones take less room.
		else if (!formula && ended !== 'f') count(1 / 4);
	}
}

/** The records of an .xlsb part: each has a number for what it is, its size and that many bytes. False if it isn't made of them. */
function checkRecords(part: Uint8Array, count: Count): boolean {
	const view = new DataView(part.buffer, part.byteOffset, part.length);
	let at = 0;
	const number = (most: number) => {
		let value = 0;
		for (let i = 0; i < most; i++) {
			const byte = part[at++] ?? 0;
			value += (byte & 0x7f) * 128 ** i;
			if (byte < 0x80) break;
		}
		return value;
	};
	while (at < part.length) {
		const start = at;
		const type = number(2);
		const size = number(4);
		if (at + size > part.length) return false;
		// A link, as in checkMarkup(). This is a record that SheetJS skips.
		if (type === 0x1ee) part.set([0xc0, 0], start);
		else if (type === 0x3c) {
			if (size < 8 || view.getUint32(at + 4, true) >= MAX_SHEET_COLUMNS) return false;
			count((view.getUint32(at + 4, true) - view.getUint32(at, true) + 1) / 4);
		}
		// Cells and texts.
		else if ((type > 0 && type < 20) || type === 0x3e) count(1 / 4);
		at += size;
	}
	return true;
}

/** Tags with these names as SheetJS finds them in OpenDocument and Excel 2003 files, where a name ends at an underscore. */
const tagsNamed = (names: string) => new RegExp(`<(/?)(?:[^\\s?><!/:"]*:)?(${names})(?:_[^\\s?<>:/"]*)?((?:\\s+[^<>=?"'\\s]+="[^"]*")*\\s*/?)>`, 'gi');

/** SheetJS takes comments out first, which can make a tag of what was around one. */
const withoutComments = (xml: string) =>
	xml.split('<!--').map((piece, i) => {
		const end = piece.indexOf('-->');
		return i ? (end < 0 ? '' : piece.slice(end + 3)) : piece;
	}).join('');

/** The largest number in the attributes that match. SheetJS takes 1e9 for a number in some. */
const largest = (attributes: string, wanted: RegExp) =>
	Array.from(attributes.matchAll(wanted), ([, value]) => Number(value) || parseInt(value!, 10) || 0).reduce((most, n) => Math.max(most, n), 0);

const NUMBERS = tagsNamed('number|scientific-number|fraction|seconds');
const ODS = tagsNamed('style|table-properties|table|table-column|table-row|(?:covered-)?table-cell|s|[^\\x00-\\x7f]+');
const REPEATED = /-repeated[^\s=]*="([^"]*)"/gi;
const repeats = (attributes: string) => (/-repeated/i.test(attributes) && largest(attributes, REPEATED)) || 1;
const SPACES = /\bc="([^"]*)"/gi;
const collapsed = (attributes: string) => /\bvisibility="(?:collapse|filter)/.test(attributes);

/** What the sheets of an OpenDocument file hide, and their formulas without a result. */
function readOds(xml: string, room: Room, count: Count): SheetFacts[] {
	const sheets: Required<SheetFacts>[] = [];
	const hiddenStyles = new Set<string>();
	let style = '';
	let row = 0;
	let column = 0;
	/** How often the row and the cell are repeated. */
	let rows = 1;
	let cells = 1;
	/** Where the cell starts, and how many spaces in it are given as a number. */
	let start = 0;
	let spaces = 0;
	for (const { 1: closing, 2: name, 3: attributes = '', index } of xml.matchAll(ODS)) {
		const kind = name!.toLowerCase();
		const sheet = sheets.at(-1);
		if (closing) {
			if (kind === 'table-cell') {
				// Each copy of a cell has its text and its formula too.
				const copies = rows * cells;
				count(copies + ((copies - 1) * (index - start) + copies * spaces) / 500);
			} else if (kind === 'table-row') rows = 1;
		} else if (kind === 'table-cell' || kind === 'covered-table-cell') {
			cells = repeats(attributes);
			if (kind !== 'table-cell') count(cells);
			// A blank cell closes itself, and SheetJS skips it: the last ones in a sheet repeat to its very end.
			else if (!attributes.endsWith('/')) {
				start = index;
				spaces = 0;
			}
			if (sheet && /\bformula="/.test(attributes) && !/\bvalue-type="/.test(attributes)) sheet.uncalculated++;
		} else if (kind === 'table-row') {
			rows = repeats(attributes);
			if (collapsed(attributes)) sheet?.rows.push([row, rows]);
			row += rows;
		} else if (kind === 's') spaces += largest(attributes, SPACES);
		else if (kind === 'table-column') {
			const repeat = repeats(attributes);
			if (collapsed(attributes)) sheet?.columns.push([column, repeat]);
			column += repeat;
		} else if (kind === 'table') {
			if (attributes.endsWith('/')) continue;
			sheets.push({ hidden: hiddenStyles.has(/\bstyle-name="([^"]*)/.exec(attributes)?.[1] ?? ''), rows: [], columns: [], uncalculated: 0 });
			row = column = 0;
		} else if (kind === 'style') style = /\sstyle:name="([^"]*)/.exec(attributes)?.[1] ?? '';
		else if (kind === 'table-properties') {
			if (/\bdisplay="false/.test(attributes)) hiddenStyles.add(style);
		}
		// Tags from a Chinese format that SheetJS reads as well.
		else throw unreadable(room.name);
	}
	return sheets;
}

// ── .xls ───────────────────────────────────────────────────────────

/** The columns that an .xls file hides. SheetJS would make one for every number in a range, so it isn't asked for them. */
export function readXls(stream: ArrayLike<number>, room: Room): SheetFacts[] {
	const count = counter(room);
	const number = (at: number) => stream[at]! + stream[at + 1]! * 256;
	const range = (at: number) => Math.max(0, number(at + 2) - number(at) + 1);
	/** By where each sheet starts. */
	const sheets = new Map<number, { columns: [number, number][] }>();
	let columns: [number, number][] = [];
	const only = { columns };
	for (let at = 0; at + 4 <= stream.length; at += 4 + number(at + 2)) {
		const type = number(at);
		const data = at + 4;
		columns = sheets.get(at)?.columns ?? columns;
		if (type === 0x85) sheets.set(number(data) + number(data + 2) * 65_536, { columns: [] });
		else if (type === 0x7d && stream[data + 8]! & 1) columns.push([number(data), range(data)]);
		// SheetJS visits each cell that a link covers, up to four billion.
		else if (type === 0x1b8) count((range(data) * range(data + 4)) / 100);
		else if (type === 0x800) count((range(data + 2) * range(data + 6)) / 100);
	}
	return sheets.size ? [...sheets].sort(([a], [b]) => a - b).map(([, facts]) => facts) : [only];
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

const XML_2003 = tagsNamed('cell|column|document|uof');
const ACROSS = /mergeacross[^\s=]*="([^"]*)"/gi;
const DOWN = /mergedown[^\s=]*="([^"]*)"/gi;
const SPAN = /\bspan[^\s=]*="([^"]*)"/gi;

/** Excel's XML files from 2003 give merged cells and repeated columns as a number. */
export function checkXml(xml: string, room: Room): void {
	const count = counter(room);
	let covered = 0;
	for (const [, closing, name, attributes = ''] of withoutComments(xml).matchAll(XML_2003)) {
		const kind = name!.toLowerCase();
		if (kind === 'column') count(((largest(attributes, SPAN) + 1) * Math.max(1, attributes.length / 500)) / 4);
		// SheetJS would go on as if it were an OpenDocument file.
		else if (kind !== 'cell') throw unreadable(room.name);
		else if (closing) count(covered);
		else covered = (largest(attributes, ACROSS) + 1) * (largest(attributes, DOWN) + 1) - 1;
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
