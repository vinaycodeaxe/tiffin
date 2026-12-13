/**
 * Find the first syntax error in JSON text. Browsers word (and position) JSON.parse errors
 * differently — V8 often gives no position at all — so we locate it ourselves.
 */
export interface JsonErrorLocation {
	offset: number;
	line: number;
	column: number;
	expected: string;
}

class Stop {
	constructor(
		readonly offset: number,
		readonly expected: string
	) {}
}

export function locateJsonError(text: string): JsonErrorLocation | null {
	const n = text.length;
	let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
	const stop = (expected: string): never => {
		throw new Stop(i, expected);
	};
	const ws = () => {
		while (i < n && (text[i] === ' ' || text[i] === '\t' || text[i] === '\n' || text[i] === '\r')) i++;
	};
	const string = () => {
		i++;
		while (i < n) {
			const c = text[i]!;
			if (c === '"') {
				i++;
				return;
			}
			if (c === '\\') {
				const e = text[i + 1] ?? '';
				if (e === 'u') {
					if (!/^[0-9a-fA-F]{4}$/.test(text.slice(i + 2, i + 6))) stop('4 hex digits after \\u');
					i += 6;
					continue;
				}
				if (!'"\\/bfnrt'.includes(e) || !e) stop('a valid escape such as \\n or \\"');
				i += 2;
				continue;
			}
			if (c < ' ') stop('no raw line breaks or tabs inside a string');
			i++;
		}
		stop('a closing "');
	};
	const number = () => {
		const m = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(text.slice(i, i + 512));
		if (!m || m[0] === '-' || !m[0]) stop('a number');
		i += m![0].length;
	};
	const value = (depth: number): void => {
		if (depth > 4096) stop('less nesting');
		ws();
		const c = text[i];
		if (c === '{') {
			i++;
			ws();
			if (text[i] === '}') {
				i++;
				return;
			}
			for (;;) {
				ws();
				if (text[i] !== '"') stop('a "quoted" key');
				string();
				ws();
				if (text[i] !== ':') stop('":"');
				i++;
				value(depth + 1);
				ws();
				if (text[i] === ',') {
					i++;
					ws();
					if (text[i] === '}') stop('another key — JSON does not allow trailing commas');
					continue;
				}
				if (text[i] === '}') {
					i++;
					return;
				}
				stop('"," or "}"');
			}
		}
		if (c === '[') {
			i++;
			ws();
			if (text[i] === ']') {
				i++;
				return;
			}
			for (;;) {
				value(depth + 1);
				ws();
				if (text[i] === ',') {
					i++;
					ws();
					if (text[i] === ']') stop('another value — JSON does not allow trailing commas');
					continue;
				}
				if (text[i] === ']') {
					i++;
					return;
				}
				stop('"," or "]"');
			}
		}
		if (c === '"') return string();
		if (c === '-' || (c !== undefined && c >= '0' && c <= '9')) return number();
		for (const lit of ['true', 'false', 'null']) {
			if (text.startsWith(lit, i)) {
				i += lit.length;
				return;
			}
		}
		stop(i >= n ? 'more text — the document ends too early' : c === "'" ? 'double quotes (") instead of single quotes' : 'a value');
	};
	try {
		value(0);
		ws();
		if (i < n) stop('the end of the document');
		return null;
	} catch (e) {
		if (!(e instanceof Stop)) throw e;
		const before = text.slice(0, e.offset);
		const line = before.split('\n').length;
		return { offset: e.offset, line, column: e.offset - before.lastIndexOf('\n'), expected: e.expected };
	}
}
