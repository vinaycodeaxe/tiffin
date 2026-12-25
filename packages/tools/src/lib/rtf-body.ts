/**
 * Outlook keeps many message bodies as compressed RTF with the original HTML tucked inside. This unpacks it
 * ([MS-OXRTFCP]) and takes the HTML or the plain text back out ([MS-OXRTFEX]).
 */

const PRESET = '{\\rtf1\\ansi\\mac\\deff0\\deftab720{\\fonttbl;}{\\f0\\fnil \\froman \\fswiss \\fmodern \\fscript \\fdecor MS Sans SerifSymbolArialTimes New RomanCourier{\\colortbl\\red0\\green0\\blue0\r\n\\par \\pard\\plain\\f0\\fs20\\b\\i\\u\\tab\\tx';
const MAX_RTF = 64 * 1024 * 1024;
/** Outlook nests groups a few deep. Remembering the formatting around millions of them takes gigabytes. */
const MAX_DEPTH = 1000;

/** Null when it isn't compressed RTF or doesn't unpack. */
export function unpackRtf(data: Uint8Array): Uint8Array | null {
	if (data.length < 16) return null;
	const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
	const size = view.getUint32(4, true);
	const kind = view.getUint32(8, true);
	if (kind === 0x414c454d) return data.slice(16, 16 + size);
	if (kind !== 0x75465a4c || size > MAX_RTF) return null;
	const window = new Uint8Array(4096);
	for (let i = 0; i < PRESET.length; i++) window[i] = PRESET.charCodeAt(i);
	// Two bytes stand for 17 at most, whatever size the file claims.
	const out = new Uint8Array(Math.min(size, data.length * 9));
	let write = PRESET.length;
	let done = 0;
	const put = (byte: number) => {
		window[write] = byte;
		write = (write + 1) % 4096;
		if (done < out.length) out[done++] = byte;
	};
	for (let at = 16; at < data.length; ) {
		const flags = data[at++]!;
		for (let bit = 0; bit < 8 && at < data.length; bit++) {
			if (!(flags & (1 << bit))) {
				put(data[at++]!);
				continue;
			}
			if (at + 1 >= data.length) return out.subarray(0, done);
			const token = (data[at]! << 8) | data[at + 1]!;
			at += 2;
			let from = token >> 4;
			if (from === write) return out.subarray(0, done);
			for (let i = (token & 15) + 2; i > 0; i--) {
				put(window[from]!);
				from = (from + 1) % 4096;
			}
		}
	}
	return out.subarray(0, done);
}

const CHARSETS: Record<number, string> = {
	77: 'macintosh', 128: 'shift_jis', 129: 'euc-kr', 134: 'gbk', 136: 'big5', 161: 'windows-1253', 162: 'windows-1254', 163: 'windows-1258',
	177: 'windows-1255', 178: 'windows-1256', 186: 'windows-1257', 204: 'windows-1251', 222: 'windows-874', 238: 'windows-1250'
};

/** A Windows code page number as a TextDecoder label. */
export function codePage(page: number | undefined): string {
	const names: Record<number, string> = {
		65001: 'utf-8', 1200: 'utf-16le', 20127: 'windows-1252', 28591: 'windows-1252', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 874: 'windows-874',
		20866: 'koi8-r', 21866: 'koi8-u', 50220: 'iso-2022-jp', 50221: 'iso-2022-jp', 51932: 'euc-jp', 51949: 'euc-kr', 54936: 'gb18030', 10000: 'macintosh'
	};
	if (page === undefined) return 'windows-1252';
	if (names[page]) return names[page];
	if (page >= 1250 && page <= 1258) return `windows-${page}`;
	if (page >= 28592 && page <= 28606) return `iso-8859-${page - 28590}`;
	return 'windows-1252';
}

/** The code page Windows used for text in a language, from its locale number. */
export function localeCharset(locale: number): string {
	if (locale === 1028 || locale === 3076 || locale === 5124) return 'big5';
	const pages: Record<string, number[]> = {
		shift_jis: [0x11], gbk: [0x04], 'euc-kr': [0x12], 'windows-874': [0x1e], 'windows-1258': [0x2a], 'windows-1253': [0x08], 'windows-1255': [0x0d],
		'windows-1251': [0x02, 0x19, 0x22, 0x23, 0x28, 0x2f, 0x3f, 0x40, 0x44, 0x50], 'windows-1250': [0x05, 0x0e, 0x15, 0x18, 0x1a, 0x1b, 0x1c, 0x24],
		'windows-1254': [0x1f, 0x2c], 'windows-1256': [0x01, 0x20, 0x29], 'windows-1257': [0x25, 0x26, 0x27]
	};
	return Object.entries(pages).find(([, languages]) => languages.includes(locale & 0x3ff))?.[0] ?? 'windows-1252';
}

const SYMBOLS: Record<string, string> = {
	par: '\r\n', line: '\r\n', tab: '\t', lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', bullet: '•', endash: '–', emdash: '—', emspace: '\u2003', enspace: '\u2002'
};
const HIDDEN = new Set(['fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object', 'header', 'footer', 'headerl', 'headerr', 'footerl', 'footerr', 'footnote', 'listtable', 'listoverridetable', 'generator', 'themedata', 'xmlnstbl']);

interface State {
	/** Inside {\*\htmltag}: a piece of the original HTML. */
	tag: boolean;
	/** Formatting for RTF readers only (\htmlrtf), or a destination nobody sees. */
	off: boolean;
	hidden: boolean;
	unicodeSkip: number;
	font: number;
	fonts: boolean;
}

/** The HTML or text that RTF was made from, or null when it's neither. */
export function readRtf(rtf: Uint8Array): { html?: string; text?: string } | null {
	const source = new TextDecoder('latin1').decode(rtf);
	if (!source.startsWith('{\\rtf')) return null;
	const head = source.slice(0, 4096);
	const isHtml = /\\fromhtml1?\b/.test(head);
	const page = Number(/\\ansicpg(\d+)/.exec(head)?.[1]);
	const base = codePage(Number.isNaN(page) ? undefined : page);
	const fonts = new Map<number, string>();
	let out = '';
	let pending: number[] = [];
	let state: State = { tag: false, off: false, hidden: false, unicodeSkip: 1, font: -1, fonts: false };
	const stack: State[] = [];
	const flush = () => {
		if (!pending.length) return;
		const label = fonts.get(state.font) ?? base;
		out += new TextDecoder(label).decode(new Uint8Array(pending));
		pending = [];
	};
	const shown = () => !state.hidden && (state.tag || !state.off);
	const write = (text: string) => {
		if (!shown()) return;
		flush();
		out += text;
	};

	let skip = 0;
	const token = /\\([a-z]+)(-?\d+)? ?|\\'([0-9a-f]{2})|\\([^a-z])|([{}])|([\r\n]+)|([^\\{}\r\n]+)/giy;
	for (let match = token.exec(source); match; match = token.exec(source)) {
		const [, word, number, hex, symbol, brace, breaks, plain] = match;
		if (brace === '{') {
			flush();
			skip = 0;
			if (stack.length === MAX_DEPTH) throw new Error('Too many RTF groups inside each other');
			stack.push({ ...state });
		} else if (brace === '}') {
			flush();
			skip = 0;
			state = stack.pop() ?? state;
			if (!stack.length) break;
		} else if (word !== undefined) {
			const value = number === undefined ? undefined : Number(number);
			if (word === 'htmltag') state.tag = true;
			else if (word === 'htmlrtf') {
				flush();
				state.off = value !== 0;
			} else if (word === 'fonttbl') state = { ...state, hidden: true, fonts: true };
			else if (HIDDEN.has(word)) state.hidden = true;
			else if (word === 'f' && value !== undefined) {
				flush();
				state.font = value;
			} else if (word === 'fcharset' && state.fonts && value !== undefined && CHARSETS[value]) fonts.set(state.font, CHARSETS[value]);
			else if (word === 'uc' && value !== undefined) state.unicodeSkip = value;
			else if (word === 'u' && value !== undefined) {
				write(String.fromCharCode(value < 0 ? value + 65_536 : value));
				skip = state.unicodeSkip;
			} else if (word === 'bin' && value && value > 0) token.lastIndex += value;
			else if (SYMBOLS[word] !== undefined) {
				if (skip) skip--;
				else write(SYMBOLS[word]);
			}
		} else if (hex !== undefined) {
			if (skip) skip--;
			else if (shown()) pending.push(parseInt(hex, 16));
		} else if (symbol !== undefined) {
			if (symbol === '*') {
				// An optional destination: only the HTML pieces are for us.
				const name = /\\(\w+)/y;
				name.lastIndex = token.lastIndex;
				if (!/^htmltag/.test(name.exec(source)?.[1] ?? '')) state.hidden = true;
			} else if (skip) skip--;
			else write(symbol === '~' ? '\u00a0' : symbol === '_' ? '\u2011' : symbol === '-' ? '' : /[\r\n]/.test(symbol) ? '\r\n' : symbol);
		} else if (plain !== undefined) {
			const text = skip ? plain.slice(skip) : plain;
			skip = Math.max(0, skip - plain.length);
			write(text);
		} else if (breaks !== undefined) continue;
	}
	flush();
	return isHtml ? { html: out } : { text: out.replace(/\r\n$/, '') };
}
