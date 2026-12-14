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
const UTF8 = 76;
const UTF16 = 65535;
const CP1252 = 1;

function decodeSample(bytes: Uint8Array): { text: string; charset: number } {
	const head = bytes.subarray(0, 256 * 1024);
	if (head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf)
		return { text: new TextDecoder('utf-8').decode(head.subarray(3)), charset: UTF8 };
	if ((head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff))
		return { text: new TextDecoder(head[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(head.subarray(2)), charset: UTF16 };
	// A multi-byte character cut off at the end of the sample mustn't decide the encoding.
	const utf8 = (b: Uint8Array) => {
		try {
			return new TextDecoder('utf-8', { fatal: true }).decode(b);
		} catch {
			return null;
		}
	};
	let text = utf8(head);
	for (let cut = 1; text === null && cut <= 3 && head.length < bytes.length; cut++)
		text = utf8(head.subarray(0, head.length - cut));
	return text !== null
		? { text, charset: UTF8 }
		: { text: new TextDecoder('windows-1252').decode(head), charset: CP1252 };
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
	const { text, charset } = decodeSample(bytes);
	const lines = text.split(/\r\n|\n|\r/).filter((l) => l.trim()).slice(0, 50);
	let separator: string = /\.tsv$|\.tab$/i.test(name) ? '\t' : ',';
	if (!/\.tsv$|\.tab$/i.test(name) && lines.length) {
		const perLine = lines.map(counts);
		let best = -1;
		for (const sep of SEPARATORS) {
			const n = perLine.map((c) => c[sep] ?? 0);
			const first = n[0]!;
			if (!first) continue;
			// Prefer separators that split every line the same way, then the most fields.
			const consistent = n.filter((x) => x === first).length / n.length;
			const score = consistent * 1000 + first;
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
