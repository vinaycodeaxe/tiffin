/** What a piece of a YARA rule is, for its colour. */
export type Kind = 'comment' | 'text' | 'bytes' | 'name' | 'word' | 'number';

const KEYWORDS =
	'all and any ascii at base64 base64wide condition contains defined endswith entrypoint false filesize for fullword global icontains iendswith iequals import in include istartswith matches meta nocase none not of or private rule startswith strings them true variables wide with xor';
const isKeyword = new Set(KEYWORDS.split(' '));

// Division is written \ in YARA, so a / always starts a pattern. Braces after = hold bytes, and all others hold rules.
const PIECES =
	/(\/\/.*|\/\*[^]*?(?:\*\/|$))|("(?:\\.|[^"\\\n])*"?)|(\/(?:\\.|[^/\\\n])+\/?[a-z]*)|=(\s*)(\{[^}]*\}?)|([$#@!][\w*]*)|(\b\d(?:x[\da-f]+|[\d.]*)(?:[KM]B)?)|([a-z_]\w*)/gi;

/** The pieces that have a colour, in order: where each starts and ends. Everything between them is plain. */
export function pieces(source: string): [from: number, to: number, kind: Kind][] {
	const found: [number, number, Kind][] = [];
	for (const match of source.matchAll(PIECES)) {
		const [whole, comment, text, pattern, space, bytes, name, number, word] = match;
		if (word && !isKeyword.has(word)) continue;
		const from = match.index + (bytes ? 1 + space!.length : 0);
		const kind = comment
			? 'comment'
			: text
				? 'text'
				: pattern || bytes
					? 'bytes'
					: name
						? 'name'
						: number
							? 'number'
							: 'word';
		found.push([from, match.index + whole.length, kind]);
	}
	return found;
}

/** One line in pieces of one colour each. `from` and `to` are its place in the whole text. */
export function colour(
	source: string,
	all: [number, number, Kind][],
	from: number,
	to: number
): { text: string; kind?: Kind }[] {
	if (from === to) return [];
	// The first piece that reaches into the line.
	let low = 0;
	for (let high = all.length; low < high;) {
		const middle = (low + high) >> 1;
		if (all[middle]![1] <= from) low = middle + 1;
		else high = middle;
	}
	const line: { text: string; kind?: Kind }[] = [];
	let at = from;
	for (let i = low; i < all.length && all[i]![0] < to; i++) {
		const [start, end, kind] = all[i]!;
		if (start > at) line.push({ text: source.slice(at, start) });
		line.push({ text: source.slice(Math.max(at, start), Math.min(end, to)), kind });
		at = Math.min(end, to);
	}
	if (at < to) line.push({ text: source.slice(at, to) });
	return line;
}
