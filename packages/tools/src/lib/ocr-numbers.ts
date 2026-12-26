/** How lines on a page are numbered: 7. and Q7 and (b) and iv). Their order tells how the page is read. */

/** Not 9.30 or 7.5. */
const NUMBER = /^(?:Q\.?\s?(\d{1,3})(?!\d)|(\(?)(?:(\d{1,3})|([ivx]{1,4})|([a-z]))(\)|\.(?!\d)))/i;
/** What stands where a number would when it was misread: (0) or iif) or Qs. for Q5, or a sign. */
const LIKE_NUMBER = /^(?:[([]?[@¢©®]|\(\S{1,4}\)|[ivxflt]{2,4}\)|Q(?!ty)\S{1,3}(?!\S))/i;
/** What's in brackets often comes out as one sign, together with the answer: ©21 for (c) 21, or @75 for (d) 75. */
const SIGN = /^[([]?([@¢©®])[€?]?[)\]]?(?!.*[()])/;
const LETTERS: Record<string, readonly number[]> = { '@': [1, 4], '¢': [3], '©': [3], '®': [2, 4] };
const DIGITS: Record<string, readonly number[]> = { '@': [2, 7], '¢': [], '©': [5, 9], '®': [8] };
const ROMAN = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x', 'xi', 'xii'];

/** The engine often takes (c) for (¢) or (©), (a) for (@), and (iii) for (iif). */
export const likely = (text: string) =>
	text.replace(/^(\(?)c?[¢©€]/, '$1c').replace(/^(\(?)@/, '$1a').replace(/^\(?i[iflt]{1,3}\)/, (mark) => mark.replace(/[flt]/g, 'i'));

interface Numbered {
	/** 3 for (c) and iii). */
	value: number;
	kind: 'question' | 'digits' | 'roman' | 'letter';
	open: string;
	close: string;
	isUpper: boolean;
}
function numberOf(text: string): Numbered | undefined {
	const found = NUMBER.exec(text);
	if (!found) return undefined;
	const [all, question, open = '', digits, roman, letter = '', close = ''] = found;
	const isUpper = /[A-Z]/.test(roman ?? letter);
	if (question) return { value: Number(question), kind: 'question', open: all.slice(0, -question.length), close: /^[.)]?/.exec(text.slice(all.length))![0], isUpper };
	if (digits) return { value: Number(digits), kind: 'digits', open, close, isUpper };
	if (roman) return { value: ROMAN.indexOf(roman.toLowerCase()) + 1, kind: 'roman', open, close, isUpper };
	return { value: letter.toLowerCase().charCodeAt(0) - 96, kind: 'letter', open, close, isUpper };
}

/** 7 for 7. and Q7) */
export function digitsOf(text: string): number | undefined {
	const number = numberOf(text);
	return number?.kind === 'digits' || number?.kind === 'question' ? number.value : undefined;
}
/** Another number, written like this one. */
export const writtenLike = (text: string, value: number) => written(numberOf(text)!, value);

/** Whether a text starts with a number. */
export const isNumber = (text: string) => !!numberOf(text);
/** The same, even when it was misread. */
export const isNumbered = (text: string) => isNumber(likely(text)) || LIKE_NUMBER.test(text);

/** How well texts follow their numbers: 1 2 3 4, or (a) (b) (c) (d) and (a) again. Each way of writing them counts by itself. */
export function inTurn(texts: readonly string[]): number {
	const last = new Map<string, number>();
	let turns = 0;
	for (const text of texts) {
		const number = numberOf(likely(text));
		if (!number) continue;
		const { value, kind, open, close } = number;
		const way = kind === 'question' ? kind : open + kind + close;
		const before = last.get(way);
		if (before !== undefined && value !== 1) turns += value === before + 1 ? 1 : -1;
		last.set(way, value);
	}
	return turns;
}

function written({ kind, open, close, isUpper }: Numbered, value: number): string {
	const text = kind === 'roman' ? (ROMAN[value - 1] ?? '') : kind === 'letter' ? String.fromCharCode(96 + value) : String(value);
	return open + (isUpper ? text.toUpperCase() : text) + close;
}

/**
 * Numbers as they are read, one after the other, with misread ones put right. Only the numbers beside them can prove it:
 * between (b) and (d) there's only (c), and after (b) a (¢) is that, too.
 */
export function rightNumbers(texts: readonly string[]): string[] {
	const right = [...texts];
	const numbers = texts.map(numberOf);
	const isIn = (kind: Numbered['kind'], i: number) => numbers[i]?.kind === kind && numbers[i]?.close === ')';
	const put = (i: number, like: Numbered, value: number, rest = '') => {
		numbers[i] = { ...like, value };
		right[i] = written(like, value) + (rest && ` ${rest}`);
	};
	const signs = texts.flatMap((text, i) => {
		const [sign, char] = SIGN.exec(text) ?? [];
		return sign && char ? [{ i, char, rest: text.slice(sign.length) }] : [];
	});
	// All of this is done twice: one that was put right can prove those beside it.
	for (const { i, char, rest } of [...signs, ...signs].reverse()) {
		const [before, after] = [i - 1, i + 1].map((i) => (isIn('letter', i) || isIn('roman', i) ? numbers[i] : undefined));
		const value = before ? before.value + 1 : after ? after.value - 1 : 0;
		// An amount can look like a sign, too: then its letter is there already.
		const isFree = !numbers[i] && (!before || !after || after.value === 1 || after.value === value + 1);
		if (isFree && LETTERS[char]!.includes(value)) put(i, (before ?? after)!, value, rest);
	}
	for (const { i, char, rest } of signs) {
		const before = numbers.findLast((_, k) => k < i && isIn('digits', k));
		if (!before || numbers[i]) continue;
		const value = before.value + 1;
		const after = numbers.find((_, k) => k > i && isIn('digits', k));
		if (after?.value === value + 1 || (DIGITS[char]!.includes(value) && (!after || after.value > value))) put(i, before, value, rest);
	}
	/** Where those are that are written alike: with a Q, in brackets, or with a dot. The first bracket of a letter can be lost. */
	const alike = new Map<string, number[]>();
	const isInBrackets = right.some((text, i) => isIn('letter', i) && text.startsWith('('));
	for (const [i, text] of right.entries()) {
		const way = /^Q/i.test(text) ? 'Q' : `${text.startsWith('(') || (isInBrackets && isIn('letter', i)) ? '(' : ''}${/[.)]/.exec(text)?.[0]}`;
		alike.set(way, [...(alike.get(way) ?? []), i]);
	}
	for (const places of alike.values()) {
		for (const [n, i] of [...places.entries(), ...places.entries()]) {
			const text = right[i]!;
			// Something else in the same word would get lost with it.
			if (!/^\(?[^\s().]{1,3}[.)]?$/.test(text)) continue;
			const [before, own, after] = [numbers[places[n - 1]!], numbers[i], numbers[places[n + 1]!]];
			const guess = own ? undefined : numberOf(likely(text));
			const isBetween = before && after && before.kind === after.kind && after.value === before.value + 2;
			const beside = isBetween ? before : [before, after].find((one, k) => one && guess && one.kind === guess.kind && one.value === guess.value + (k ? 1 : -1));
			if (!beside) continue;
			const value = isBetween ? before.value + 1 : guess!.value;
			if (own?.value !== value || own.kind !== beside.kind) put(i, beside, value);
		}
	}
	return right;
}
