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

/** The comma comes last. It's in amounts and addresses too, so where another one fits as well, that's the separator. */
const SEPARATORS = ['\t', '|', ';', ','] as const;
/** Cells in quotation marks can hold separators and line breaks. */
const QUOTED = /(?<=^|[,;\t|])"[^"]*(?:""[^"]*)*"(?=[,;\t|\r\n]|$)/gm;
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

/** The first separator in the text, unless that one is only in a title and the table below it has another. */
function findSeparator(text: string): string {
	const lines = text.replace(QUOTED, '""').split(/\r\n|\n|\r/).filter((l) => l.trim()).slice(0, 50);
	const found = SEPARATORS.map((separator) => {
		const has = lines.map((line) => line.includes(separator));
		const first = has.indexOf(true);
		const times = has.filter(Boolean).length;
		// Inside text, there's always a space after it: “Shirt M; blue”.
		const tight = lines.some((line) => line.split(separator).slice(1).some((after) => !after.startsWith(' ')));
		// The same number of cells in every line is a good sign, unless all it splits is amounts like 1,50.
		const counts = lines.map((line) => line.split(separator).length);
		const amounts = separator === ',' && !lines.some((line) => /(?<!\d),|,(?!\d)/.test(line));
		const cells = amounts || counts.some((n) => n !== counts[0]) ? 0 : counts[0]!;
		// Some lines of a list with one column have a semicolon in them. Of a table, nearly all do.
		return { separator, has, first, tight, cells, often: times > 1 && times >= (lines.length - first) * 0.8 };
	}).filter(({ first, often }) => first === 0 || often)
		.filter((mark, _, all) => mark.tight || !all.some((other) => other.tight && other.first <= mark.first))
		.sort((a, b) => a.first - b.first || b.cells - a.cells || Number(b.often) - Number(a.often));
	let best = found[0];
	for (const next of found) {
		const rows = ({ has }: typeof next) => has.slice(next.first, next.has.lastIndexOf(true) + 1).filter(Boolean).length;
		// The headings have the table's own separator, but rarely the commas that are in the title and in the rows.
		if (best && next.often && !best.has[next.first] && rows(next) > rows(best)) best = next;
	}
	return best?.separator ?? ',';
}

export function sniffCsv(bytes: Uint8Array, name = ''): CsvOptions {
	const { text, charset } = decodeText(bytes.subarray(0, SAMPLE), bytes.length > SAMPLE);
	const separator = /\.(?:tsv|tab)$/i.test(name) ? '\t' : findSeparator(text);
	return { separator: separator.charCodeAt(0), charset };
}

/** The import FilterOptions string: separator, quote ("), encoding, first line, column formats, language (en-US), quoted fields as text, detect special numbers. */
export function csvFilterOptions(o: CsvOptions): string {
	return `${o.separator},34,${o.charset},1,,1033,false,true`;
}
