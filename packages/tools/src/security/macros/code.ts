/**
 * Reads VBA code and Excel 4 formulas piece by piece, and works out the texts in them. Harmful macros cut theirs up, write
 * them backwards or letter by letter. Only such simple steps are followed: no loop, no condition and no command ever runs.
 */

export type Kind = 'word' | 'text' | 'number' | 'sign' | 'note';
export interface Token {
	kind: Kind;
	/** A text without its quotes, a word in small letters and without the sign for its type. */
	value: string;
	line: number;
	/** Where it is in the code. */
	from: number;
	to: number;
}
/** What's worked out for an expression. Null is for everything that only the running macro would know. */
export type Value = string | number | Value[] | null;
/** Stands in a text for a part that isn't known. */
export const GAP = '\ufffc';
/** A text for people: … is for what isn't known, and · for signs that nobody can see. Marks that turn text around are written out. */
export const readable = (text: string): string =>
	text.replaceAll(GAP, '…').replace(/[\0-\x08\x0b-\x1f\x7f]/g, '·').replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, (c) => `\\u{${c.charCodeAt(0).toString(16)}}`);
export interface Text {
	text: string;
	line: number;
	/** It doesn't stand in the code like this. */
	hidden: boolean;
}

const PIECE = /([ \t\u00a0]+_[ \t]*\n|[ \t\u00a0]+)|(')|"((?:[^"\n]+|"")*)"?|(&[Hh][\dA-Fa-f]+&?(?!\w)|&[Oo][0-7]+&?(?!\w)|(?:\d+\.?\d*|\.\d+)(?:[EeDd][+-]?\d+)?[%&!#@^]?)|(\[[^\]\n]{1,255}\]|[\p{L}_][\p{L}\p{M}\p{N}_]*[$%!#@]?)|(\n)|(:=|<>|<=|>=|[^\s])|\s/uy;
/** In formulas, names can have dots: FORMULA.FILL. */
const FORMULA_PIECE = /([ \t\u00a0]+)|(\0)|"((?:[^"\n]+|"")*)"?|((?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?)|([\p{L}_][\p{L}\p{M}\p{N}_.]*)|(\n)|(<>|<=|>=|[^\s])|\s/uy;

/** Statements, one at a time. Lines that go on below belong together; a colon, Then and Else start the next one. */
export function* statements(code: string, formula = false, line = 1): Generator<Token[]> {
	const pattern = new RegExp(formula ? FORMULA_PIECE : PIECE);
	let tokens: Token[] = [];
	let depth = 0;
	for (let match: RegExpExecArray | null; pattern.lastIndex < code.length && (match = pattern.exec(code)); ) {
		const [all, space, note, text, number, word, end, sign] = match;
		const place = { line, from: match.index, to: match.index + all.length };
		if (space !== undefined) {
			if (space.endsWith('\n')) line++;
			continue;
		}
		if (note !== undefined || (word && !tokens.length && /^rem$/i.test(word))) {
			if (tokens.length) yield tokens;
			tokens = [];
			depth = 0;
			// A note goes to the end of its line, and on below if that ends with _ like a statement's.
			let to = match.index;
			do {
				if (to > match.index) line++;
				to = code.indexOf('\n', to + 1);
			} while (to > 0 && /[ \t]_[ \t]*$/.test(code.slice(Math.max(match.index, to - 9), to)));
			pattern.lastIndex = to < 0 ? code.length : to;
			yield [{ kind: 'note', value: '', ...place, to: pattern.lastIndex }];
			continue;
		}
		if (text !== undefined) tokens.push({ kind: 'text', value: text.replaceAll('""', '"'), ...place });
		else if (number !== undefined) {
			// 10 Print: lines can have numbers.
			if (tokens.length || formula) tokens.push({ kind: 'number', value: number, ...place });
		}
		else if (word !== undefined) {
			const value = word.replace(/[$%!#@]$/, '').toLowerCase();
			if (!formula && (value === 'then' || value === 'else')) {
				if (tokens.length) yield tokens;
				tokens = [];
			} else tokens.push({ kind: 'word', value, ...place });
		} else if (end !== undefined || (sign === ':' && depth <= 0 && !formula)) {
			if (tokens.length) yield tokens;
			tokens = [];
			depth = 0;
			if (end !== undefined) line++;
		} else if (sign !== undefined) {
			if (sign === '(') depth++;
			else if (sign === ')') depth--;
			tokens.push({ kind: 'sign', value: sign, ...place });
		}
	}
	if (tokens.length) yield tokens;
}

const LONGEST = 100_000;
const MAX_TEXTS = 200_000;
const CONSTANTS: Record<string, Value> = { vbcrlf: '\r\n', vbnewline: '\r\n', vbcr: '\r', vblf: '\n', vbtab: '\t', vbnullstring: '', vbnullchar: '\0', true: -1, false: 0, empty: '' };

const asNumber = (value: Value | undefined): number | null => {
	if (typeof value === 'number') return value;
	const number = typeof value === 'string' && value.trim() ? Number(value) : NaN;
	return Number.isNaN(number) ? null : number;
};
const asText = (value: Value | undefined): string | null => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : null);
const letter = (value: Value | undefined): string | null => {
	const code = asNumber(value);
	return code !== null && code >= 0 && code <= 0xffff ? String.fromCharCode(code) : null;
};
/** A word can be anything, also the name of something that each object in JavaScript has. */
const inTable = <T>(table: Record<string, T>, name: string): T | undefined => (Object.hasOwn(table, name) ? table[name] : undefined);
const all = <T>(list: (T | null)[], use: (...values: T[]) => Value): Value => (list.some((v) => v === null) ? null : use(...(list as T[])));

/** What the language's own functions make of values that are known. */
const FUNCTIONS: Record<string, (args: Value[]) => Value> = {
	chr: ([a]) => letter(a), chrw: ([a]) => letter(a), chrb: ([a]) => letter(a), char: ([a]) => letter(a), unichar: ([a]) => letter(a),
	asc: ([a]) => asText(a)?.charCodeAt(0) ?? null, ascw: ([a]) => asText(a)?.charCodeAt(0) ?? null, code: ([a]) => asText(a)?.charCodeAt(0) ?? null,
	strreverse: ([a]) => all([asText(a)], (text) => [...text].reverse().join('')),
	replace: ([a, b, c]) => all([asText(a), asText(b), asText(c)], (text, from, to) => (from ? text.split(from).join(to) : text)),
	lcase: ([a]) => asText(a)?.toLowerCase() ?? null, ucase: ([a]) => asText(a)?.toUpperCase() ?? null, lower: ([a]) => asText(a)?.toLowerCase() ?? null, upper: ([a]) => asText(a)?.toUpperCase() ?? null,
	trim: ([a]) => asText(a)?.trim() ?? null, ltrim: ([a]) => asText(a)?.trimStart() ?? null, rtrim: ([a]) => asText(a)?.trimEnd() ?? null,
	left: ([a, n]) => all<string | number>([asText(a), asNumber(n)], (text, size) => (text as string).slice(0, Math.max(0, size as number))),
	right: ([a, n]) => all<string | number>([asText(a), asNumber(n)], (text, size) => (size as number) > 0 ? (text as string).slice(-(size as number)) : ''),
	mid: ([a, from, size = Infinity]) => all<string | number>([asText(a), asNumber(from), asNumber(size)], (text, start, length) => (text as string).slice((start as number) - 1, (start as number) - 1 + (length as number))),
	len: ([a]) => asText(a)?.length ?? null,
	space: ([n]) => all([asNumber(n)], (size) => ' '.repeat(Math.min(1000, Math.max(0, size)))),
	string: ([n, a]) => all<string | number>([asNumber(n), typeof a === 'number' ? letter(a) : asText(a)], (size, text) => String(text).slice(0, 1).repeat(Math.min(1000, Math.max(0, size as number)))),
	array: (args) => args, join: ([list, by = ' ']) => (Array.isArray(list) ? all([asText(by)], (between) => list.map((item) => asText(item) ?? GAP).join(between)) : null),
	split: ([a, by = ' ']) => all([asText(a), asText(by)], (text, between) => (between ? text.split(between).slice(0, 10_000) : [text])),
	concatenate: (args) => args.map((item) => asText(item) ?? GAP).join(''),
	cstr: ([a]) => asText(a), str: ([a]) => asText(a), val: ([a]) => asNumber(a), cint: ([a]) => asNumber(a), clng: ([a]) => asNumber(a), cbyte: ([a]) => asNumber(a), cdbl: ([a]) => asNumber(a),
	int: ([a]) => all([asNumber(a)], Math.floor), fix: ([a]) => all([asNumber(a)], Math.trunc), round: ([a]) => all([asNumber(a)], Math.round), abs: ([a]) => all([asNumber(a)], Math.abs), sqr: ([a]) => all([asNumber(a)], Math.sqrt)
};
/** Ways of writing a text so that nobody finds it by searching. Ordinary code has the same commands, but not like this. */
const isTrick = (name: string, args: readonly Value[], made: string): boolean => {
	if (/^(?:chr[wb]?|(?:uni)?char)$/.test(name)) return PLAIN.test(made);
	if (name === 'strreverse') return true;
	if (name === 'mid') return made.length > 1;
	// Nothing between the pieces.
	if (name === 'join') return args[1] === '';
	// Something in the middle of words that only has to go.
	return name === 'replace' && args[2] === '' && String(args[0]).split(String(args[1])).filter((piece, i, all) => i > 0 && LETTER.test(all[i - 1]!.at(-1) ?? '') && LETTER.test(piece[0] ?? '')).length > 1;
};
const LIBRARIES = new Set(['vba', 'strings', 'conversion', 'interaction']);
const LETTER = /\p{L}/u;
/** Chr(34) is a quote, and Chr(10) a new line. Everybody writes them like that, but not letters. */
const PLAIN = /[\p{L}\p{N}.:/\\]/u;

/** One expression after another, from a statement's tokens. */
class Reader {
	at = 0;
	/** How many steps hid the text that's being worked out. */
	tricks = 0;
	private depth = 0;

	constructor(
		readonly tokens: Token[],
		private readonly known: (name: string) => Value | undefined,
		private readonly found: (text: string, line: number, hidden: boolean) => void,
		/** Something in it is more than this follows. */
		private readonly lost: () => void = () => undefined
	) {}

	get next(): Token | undefined {
		return this.tokens[this.at];
	}
	is(value: string, kind: Kind = 'sign'): boolean {
		return this.next?.kind === kind && this.next.value === value;
	}
	private take(...values: string[]): string | null {
		const next = this.next;
		if (!next || next.kind === 'text' || next.kind === 'number' || !values.includes(next.value)) return null;
		this.at++;
		return next.value;
	}

	/** An expression on its own. Its text is told to whoever asked. */
	whole(): Value {
		const line = this.next?.line ?? 0;
		const before = this.tricks;
		const value = this.expression();
		if (typeof value === 'string' && value) this.found(value, line, this.tricks > before);
		else if (Array.isArray(value)) for (const item of value) if (typeof item === 'string') this.found(item, line, false);
		return value;
	}

	/** Brackets and signs within each other. Nobody writes a hundred of them. */
	private deeper(work: () => Value): Value {
		if (this.depth > 100) {
			this.at = this.tokens.length;
			this.lost();
			return null;
		}
		this.depth++;
		const value = work();
		this.depth--;
		return value;
	}

	private expression(): Value {
		return this.deeper(() => this.compared());
	}

	private compared(): Value {
		let value = this.joined();
		for (let sign: string | null; (sign = this.take('xor', 'and', 'or', 'eqv', 'imp', 'is', 'like', '=', '<>', '<', '>', '<=', '>=')); ) {
			const other = this.joined();
			const [a, b] = [asNumber(value), asNumber(other)];
			if (sign === 'xor') this.tricks++;
			value = a === null || b === null || !/^(?:xor|and|or)$/.test(sign) ? null : sign === 'xor' ? a ^ b : sign === 'and' ? a & b : a | b;
		}
		return value;
	}

	/** Two texts right next to each other, cut in the middle of a word. A long one that goes on in the next line may lack a space. */
	private cut(at: number): void {
		const [before, after] = [this.tokens[at - 1], this.tokens[at + 1]];
		if (before?.kind === 'text' && after?.kind === 'text' && before.line === after.line && LETTER.test(before.value.at(-1) ?? '') && LETTER.test(after.value[0] ?? '')) this.tricks++;
	}

	private join(a: Value, b: Value): Value {
		const [left, right] = [asText(a), asText(b)];
		if (left === null && right === null) return null;
		const [start, end] = [left ?? GAP, right ?? GAP];
		if (start.length + end.length > LONGEST) return null;
		// Long ones stay in pieces until somebody reads them, so a text that grows a thousand times doesn't take long.
		return end === GAP && start.endsWith(GAP) ? start : start + end;
	}

	private joined(): Value {
		let value = this.sum();
		while (this.take('&')) {
			this.cut(this.at - 1);
			value = this.join(value, this.sum());
		}
		return value;
	}

	private sum(): Value {
		let value = this.product();
		for (let sign: string | null; (sign = this.take('+', '-')); ) {
			if (sign === '+') this.cut(this.at - 1);
			const other = this.product();
			const text = typeof value === 'string' || typeof other === 'string';
			const [a, b] = [asNumber(value), asNumber(other)];
			if (sign === '+' && text) value = this.join(value, other);
			else value = a === null || b === null ? null : sign === '+' ? a + b : a - b;
		}
		return value;
	}

	private product(): Value {
		let value = this.power();
		for (let sign: string | null; (sign = this.take('*', '/', '\\', 'mod')); ) {
			const other = asNumber(this.power());
			const own = asNumber(value);
			value = own === null || other === null || (sign !== '*' && !other) ? null : sign === '*' ? own * other : sign === '/' ? own / other : sign === 'mod' ? own % other : Math.trunc(own / other);
		}
		return value;
	}

	private power(): Value {
		if (this.take('-')) return all([asNumber(this.deeper(() => this.power()))], (n) => -n);
		if (this.take('+', 'not', 'byval')) return this.deeper(() => this.power());
		const value = this.single();
		if (!this.take('^')) return value;
		return all([asNumber(value), asNumber(this.deeper(() => this.power()))], (a, b) => a ** b);
	}

	/** What's between brackets. */
	private list(): Value[] {
		const args: Value[] = [];
		this.at++;
		while (this.at < this.tokens.length && !this.is(')')) {
			if (this.take(',', ';')) {
				if (this.is(',') || this.is(';') || this.is(')')) args.push(null);
				continue;
			}
			const before = this.at;
			args.push(this.expression());
			// name:=value
			if (this.take(':=')) args[args.length - 1] = this.expression();
			if (this.at === before) this.at++;
		}
		this.at++;
		return args;
	}

	private single(): Value {
		const token = this.next;
		if (!token) return null;
		if (token.kind === 'sign' && token.value !== '(') {
			// .Value of whatever With names.
			if (token.value !== '.') return null;
			this.at++;
			this.members();
			return null;
		}
		if (token.kind === 'sign') return this.list()[0] ?? null;
		this.at++;
		if (token.kind === 'text') return token.value;
		if (token.kind === 'number') {
			const [, base, digits] = /^&([ho])([\da-f]+)/i.exec(token.value) ?? [];
			return digits ? parseInt(digits, base!.toLowerCase() === 'h' ? 16 : 8) : parseFloat(token.value);
		}
		let name = token.value;
		while (LIBRARIES.has(name) && this.is('.') && this.tokens[this.at + 1]?.kind === 'word') {
			name = this.tokens[this.at + 1]!.value;
			this.at += 2;
		}
		let value = this.known(name) ?? inTable(CONSTANTS, name) ?? null;
		if (this.is('(')) {
			const before = this.tricks;
			const line = token.line;
			const args = this.list();
			const own = inTable(FUNCTIONS, name);
			if (own) {
				value = own(args);
				if (typeof value === 'string' && isTrick(name, args, value)) this.tricks++;
				if (Array.isArray(value) && value.length > 10_000) value = null;
			} else if (Array.isArray(value)) value = value[asNumber(args[0]) ?? -1] ?? null;
			// Another command gets these. What it makes of them isn't known, but the texts themselves are.
			if (value === null) {
				for (const text of args) if (typeof text === 'string' && text) this.found(text, line, this.tricks > before);
				this.tricks = before;
			}
		}
		return this.members() ? null : value;
	}

	/** .Name(…) and !Name after something. */
	private members(): boolean {
		let any = false;
		while (this.is('.') || this.is('!') || this.is('(') || (!any && this.tokens[this.at - 1]?.value === '.')) {
			any = true;
			if (this.is('(')) {
				const line = this.next!.line;
				for (const text of this.list()) if (typeof text === 'string' && text) this.found(text, line, false);
				continue;
			}
			if (this.is('.') || this.is('!')) this.at++;
			if (this.next?.kind === 'word') this.at++;
			else break;
		}
		return any;
	}
}

interface Source { code: string; formula: boolean }
/** More than that isn't kept, however much a damaged or hostile file has. */
const MAX_LENGTH = 20_000_000;

/** Every text in the code, as it would be put together. `each` also gets the statements, and `cut` is for what's left out. */
export function textsOf(sources: readonly Source[], each: (source: number, tokens: Token[], known: (name: string) => Value | undefined) => void = () => undefined, cut: () => void = () => undefined): Text[][] {
	const constants = new Map<string, Value>();
	const results = new Map<string, Value>();
	const out: Text[][] = sources.map(() => []);
	let count = 0;
	let length = 0;
	const keep = (source: number, text: string, line: number, hidden: boolean) => {
		if (count++ >= MAX_TEXTS || (length += text.length) > MAX_LENGTH) return cut();
		out[source]!.push({ text, line, hidden });
	};
	// What a function gives back can be used before it's written. So everything is read twice.
	for (const last of [false, true])
		sources.forEach(({ code, formula }, source) => {
			if (formula) return readFormulas(code, last, constants, (text, line, hidden) => keep(source, text, line, hidden), (tokens, known) => each(source, tokens, known), cut);
			let local = new Map<string, Value>();
			/** The last text that each of them got. */
			let made = new Map<string, Text>();
			let inside = '';
			const known = (name: string) => local.get(name) ?? constants.get(name) ?? results.get(name);
			const found = (text: string, line: number, hidden: boolean) => {
				if (last) keep(source, text, line, hidden);
			};
			for (const tokens of statements(code)) {
				if (tokens[0]!.kind === 'note') continue;
				if (last) each(source, tokens, known);
				const words = tokens.map(({ kind, value }) => (kind === 'word' ? value : ''));
				const start = words.findIndex((word) => !/^(?:public|private|friend|static|global)$/.test(word));
				if (/^(?:sub|function|property)$/.test(words[start] ?? '') && words[start + 1]) {
					local = new Map();
					made = new Map();
					inside = words[start + 1]!;
					continue;
				}
				if (words[0] === 'end' && words[1]) {
					const result = local.get(inside);
					if (inside && result !== undefined && result !== null) results.set(inside, result);
					inside = '';
					continue;
				}
				if (words[start] === 'const') {
					const reader = new Reader(tokens, known, found, cut);
					reader.at = start + 1;
					while (reader.next?.kind === 'word') {
						const name = reader.next.value;
						while (reader.next && !reader.is('=')) reader.at++;
						reader.at++;
						const value = reader.whole();
						(inside ? local : constants).set(name, value);
						if (!reader.is(',')) break;
						reader.at++;
					}
					continue;
				}
				const reader = new Reader(tokens, known, found, cut);
				const from = words[0] === 'let' || words[0] === 'set' ? 1 : 0;
				if (words[from] && tokens[from + 1]?.kind === 'sign' && tokens[from + 1]!.value === '=') {
					reader.at = from + 2;
					const own = words[from]!;
					const list = out[source]!;
					const known = list.length;
					const value = reader.whole();
					local.set(own, value);
					const text = list.length > known && typeof value === 'string' ? list.at(-1)! : undefined;
					const before = made.get(own);
					// s = s & "more": one text that grows, and only its last state counts.
					if (text && before && words[from + 2] === own) {
						length -= before.text.length;
						text.hidden ||= before.hidden;
						before.text = '';
					}
					if (text) made.set(own, text);
				}
				while (reader.at < tokens.length) {
					const before = reader.at;
					reader.whole();
					if (reader.at === before) reader.at++;
				}
			}
		});
	return out.map((list) => list.filter(({ text }) => text));
}

/** Formulas of a macro sheet, one per line with its cell: A1: =FORMULA(B1&B2,C1). Cells can be built from others. */
function readFormulas(code: string, last: boolean, cells: Map<string, Value>, found: (text: string, line: number, hidden: boolean) => void, each: (tokens: Token[], known: (name: string) => Value | undefined) => void, cut: () => void): void {
	const lines = code.split('\n');
	for (let pass = last ? 1 : 0; pass < 2; pass++)
		for (const [i, line] of lines.entries()) {
			const colon = line.indexOf(': ');
			const cell = line.slice(0, colon).toLowerCase();
			const content = line.slice(colon + 2);
			const final = last && pass === 1;
			if (!content.startsWith('=')) {
				cells.set(cell, content);
				if (final) found(content, i + 1, false);
				continue;
			}
			// $A$1 is A1. A text can have that sign, too.
			const formula = content.slice(1).replace(/("(?:[^"]|"")*")|\$/g, (_, text?: string) => text ?? '');
			for (const tokens of statements(formula, true, i + 1)) {
				const known = (name: string) => cells.get(name);
				if (final) each(tokens, known);
				const reader = new Reader(tokens, known, final ? found : () => undefined, cut);
				// FORMULA(text, cell) writes a new command into a cell.
				if (/^(?:formula|formula\.fill|set\.value)$/.test(tokens[0]?.value ?? '') && tokens[1]?.value === '(') {
					reader.at = 2;
					const value = reader.whole();
					if (reader.is(',') && tokens[reader.at + 1]?.kind === 'word' && value !== null) cells.set(tokens[reader.at + 1]!.value, value);
				} else {
					const value = reader.whole();
					if (value !== null && !cells.has(cell)) cells.set(cell, value);
				}
				while (reader.at < tokens.length) {
					const before = reader.at;
					reader.whole();
					if (reader.at === before) reader.at++;
				}
			}
		}
}
