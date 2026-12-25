/**
 * LibreOffice's CSV import options, guessed from the file: the separator (comma, semicolon, tab or pipe) and
 * the encoding (UTF-8 with or without a BOM, UTF-16 with a BOM, else Windows-1252). Numbers are read the
 * en-US way (the engine has no other locale data), so values like "1.234,50" stay text, as written.
 */
export interface CsvOptions {
	/** Character code of the field separator. */
	separator: number;
	/** LibreOffice text encoding id: 76 UTF-8, 65535 UTF-16, 1 Windows-1252. */
	charset: number;
}

const SEPARATORS = [',', ';', '\t', '|'] as const;
export const UTF8 = 76;
const UTF16 = 65535;
export const CP1252 = 1;

const SAMPLE = 256 * 1024;

/**
 * Text in UTF-8 or UTF-16, or else Windows-1252: what Excel for Windows writes for "CSV (Comma delimited)".
 * A letter cut in half here and there doesn't make a Hindi file Windows-1252, which would garble all of it.
 */
export function decodeText(bytes: Uint8Array, partial = false): { text: string; charset: number; damaged: number } {
	if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))
		return { text: new TextDecoder(bytes[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(bytes), charset: UTF16, damaged: 0 };
	try {
		// `partial`: these are only the first bytes of a file, so the last letter may be incomplete.
		return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: partial }), charset: UTF8, damaged: 0 };
	} catch {
		const text = new TextDecoder().decode(bytes);
		let damaged = 0;
		let whole = 0;
		for (let i = 0; i < text.length; i++) {
			const code = text.charCodeAt(i);
			if (code === 0xfffd) damaged++;
			else if (code > 0x7f) whole++;
		}
		const marked = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
		if (marked || whole > damaged) return { text, charset: UTF8, damaged };
		return { text: new TextDecoder('windows-1252').decode(bytes), charset: CP1252, damaged: 0 };
	}
}

/** Separator counts per line, ignoring quoted text. */
function counts(line: string): Record<string, number> {
	const out: Record<string, number> = {};
	let quoted = false;
	for (const ch of line) {
		if (ch === '"') quoted = !quoted;
		else if (!quoted && (SEPARATORS as readonly string[]).includes(ch)) out[ch] = (out[ch] ?? 0) + 1;
	}
	return out;
}

export function sniffCsv(bytes: Uint8Array, name = ''): CsvOptions {
	const { text, charset } = decodeText(bytes.subarray(0, SAMPLE), bytes.length > SAMPLE);
	const lines = text.split(/\r\n|\n|\r/).filter((l) => l.trim()).slice(0, 50);
	let separator: string = /\.tsv$|\.tab$/i.test(name) ? '\t' : ',';
	if (!/\.tsv$|\.tab$/i.test(name) && lines.length) {
		const perLine = lines.map(counts);
		let best = -1;
		for (const sep of SEPARATORS) {
			const n = perLine.map((c) => c[sep] ?? 0);
			const start = n.findIndex(Boolean);
			if (start < 0) continue;
			const times = new Map<number, number>();
			for (const x of n) if (x) times.set(x, (times.get(x) ?? 0) + 1);
			const [usual, same] = [...times].reduce((most, next) => (next[1] > most[1] ? next : most));
			// A title can stand above the table. But if only some of the lines below it split the same way, it's
			// a list with one column, and these are punctuation.
			if (start && (same < 2 || same * 3 < (n.length - start) * 2)) continue;
			// Prefer separators that split every line the same way, then the most fields.
			const score = (same / n.length) * 1000 + usual;
			if (score > best) {
				best = score;
				separator = sep;
			}
		}
	}
	return { separator: separator.charCodeAt(0), charset };
}

/** The import FilterOptions string: separator, quote ("), encoding, first line, column formats, language (en-US), quoted fields as text, detect special numbers. */
export function csvFilterOptions(o: CsvOptions): string {
	return `${o.separator},34,${o.charset},1,,1033,false,true`;
}
