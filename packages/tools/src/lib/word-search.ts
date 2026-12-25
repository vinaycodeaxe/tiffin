/**
 * Word search puzzles from a person's own words. A cell holds one visible character, so क्ष or कि takes one
 * place like any letter. A listed word is never left where it can be found twice.
 */
import { phrase, ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import { randomIndex, shuffled } from './draw';
import { rightToLeft } from './page-art';
import { graphemes } from './wrap';

export const MAX_WORDS = 60;
export const GRID = { least: 5, most: 40 };

export interface WordSearchOptions {
	columns: number;
	rows: number;
	across: boolean;
	down: boolean;
	diagonal: boolean;
	backwards: boolean;
}

export interface SearchWord {
	text: string;
	cells: string[];
}

export interface HiddenWord extends SearchWord {
	/** From 0, at the word's first letter. */
	row: number;
	column: number;
	/** Index into `directions` and `STEPS`. */
	direction: number;
}

export interface Puzzle {
	columns: number;
	rows: number;
	/** Row by row. */
	grid: string[];
	words: HiddenWord[];
	missing: { text: string; long: boolean }[];
	notes: UiMessage[];
}

/** Row and column steps, clockwise from the right. Opposites are four apart. */
export const STEPS = [[0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1]] as const;
export const directions = [
	uiLabel('right'), uiLabel('down and right'), uiLabel('down'), uiLabel('down and left'),
	uiLabel('left'), uiLabel('up and left'), uiLabel('up'), uiLabel('up and right')
];

/**
 * A letter with its marks for each square, and conjuncts such as क्ष in one. Tamil draws a consonant without a vowel as
 * a letter of its own, so அம்மா takes three squares. Only க்ஷ and ஸ்ரீ join there.
 */
const TAMIL = /(?:க\u0bcdஷ|[ஶஸ]\u0bcdர(?=\u0bc0)|[^\p{M}\u200c\u200d])[\p{M}\u200c\u200d]*/gu;
const squares = (text: string): string[] => graphemes(text).flatMap((cell) => (/\p{Script=Tamil}/u.test(cell) && cell.match(TAMIL)) || [cell]);

/** One word per line, or separated by commas or semicolons. Spaces and punctuation stay out of the grid. */
export function readWords(input: string, letters: 'upper' | 'lower', locale?: string) {
	const words: SearchWord[] = [];
	const repeated: string[] = [];
	const short: string[] = [];
	const seen = new Set<string>();
	for (const part of input.normalize('NFC').split(/[\r\n\t,;،]+/)) {
		const plain = part.trim().replace(/\s+/g, ' ');
		if (!plain) continue;
		const text = letters === 'upper' ? plain.toLocaleUpperCase(locale) : plain.toLocaleLowerCase(locale);
		if (rightToLeft.test(text)) throw new ToolError('Words written from right to left can’t be hidden here yet.');
		const cells = squares(text.replace(/[^\p{L}\p{M}\p{N}\u200c\u200d]/gu, ''));
		const key = cells.join('\n');
		if (cells.length < 2) short.push(plain);
		else if (seen.has(key)) repeated.push(plain);
		else {
			seen.add(key);
			words.push({ text, cells });
		}
	}
	if (words.length > MAX_WORDS) throw new ToolError(phrase('Use up to {most} words in one puzzle.', { most: MAX_WORDS }));
	const long = words.find((w) => w.text.length > 80);
	if (long) throw new ToolError(phrase('“{word}” is too long. Put each word on its own line.', { word: `${long.text.slice(0, 40)}…` }));
	return { words, repeated, short };
}

/** The smallest square with room to spare for these words. */
export function suggestedSize(words: SearchWord[]): number {
	const longest = Math.max(GRID.least, ...words.map((w) => w.cells.length));
	const letters = words.reduce((n, w) => n + w.cells.length, 0);
	return Math.min(GRID.most, Math.max(longest, Math.ceil(Math.sqrt(letters * 1.9))));
}

const same = (a: string[], b: string[], from: number) => b.every((cell, i) => a[from + i] === cell);

function positions(inside: string[], cells: string[]): number[] {
	const found: number[] = [];
	for (let i = 0; i + cells.length <= inside.length; i++) if (same(inside, cells, i)) found.push(i);
	return found;
}

/** Every cell of a word, as indexes into the grid. */
export function wordCells(w: Pick<HiddenWord, 'row' | 'column' | 'direction' | 'cells'>, columns: number): number[] {
	const [dr, dc] = STEPS[w.direction]!;
	return w.cells.map((_, i) => (w.row + dr * i) * columns + w.column + dc * i);
}

/** Everywhere the cells can be read in a straight line, in any of the eight directions. */
export function sightings(grid: string[], columns: number, cells: string[]): number[][] {
	const rows = grid.length / columns;
	const found = new Map<string, number[]>();
	const last = cells.length - 1;
	for (let start = 0; start < grid.length; start++) {
		if (grid[start] !== cells[0]) continue;
		const r = Math.floor(start / columns);
		const c = start % columns;
		for (const [dr, dc] of STEPS) {
			const er = r + dr * last;
			const ec = c + dc * last;
			if (er < 0 || er >= rows || ec < 0 || ec >= columns) continue;
			const step = dr * columns + dc;
			if (!cells.every((cell, i) => grid[start + i * step] === cell)) continue;
			// A palindrome reads both ways from the same place, which is still one place.
			const end = start + last * step;
			found.set(`${Math.min(start, end)}:${Math.max(start, end)}`, cells.map((_, i) => start + i * step));
		}
	}
	return [...found.values()];
}

const LETTERS: [RegExp, string, string?][] = [
	[/\p{Script=Devanagari}/u, 'कखगघचछजझटठडढणतथदधनपफबभमयरलवशषसह', 'ािीुूेैोौं'],
	[/\p{Script=Bengali}/u, 'কখগঘচছজঝটঠডঢণতথদধনপফবভমযরলশষসহ', 'ািীুূেো'],
	[/\p{Script=Gurmukhi}/u, 'ਕਖਗਘਚਛਜਝਟਠਡਢਣਤਥਦਧਨਪਫਬਭਮਯਰਲਵਸਹ', 'ਾਿੀੁੂੇੈੋੌ'],
	[/\p{Script=Gujarati}/u, 'કખગઘચછજઝટઠડઢણતથદધનપફબભમયરલવશષસહળ', 'ાિીુૂેૈોૌ'],
	[/\p{Script=Oriya}/u, 'କଖଗଘଚଛଜଝଟଠଡଢଣତଥଦଧନପଫବଭମଯରଲଳଶଷସହ', 'ାିୀୁୂେୋ'],
	[/\p{Script=Tamil}/u, 'கஙசஞடணதநபமயரலவழளறன', 'ாிீுூெேைொோ\u0bcd'],
	[/\p{Script=Telugu}/u, 'కఖగఘచఛజఝటఠడఢణతథదధనపఫబభమయరలవశషసహళ', 'ాిీుూెేైొో'],
	[/\p{Script=Kannada}/u, 'ಕಖಗಘಚಛಜಝಟಠಡಢಣತಥದಧನಪಫಬಭಮಯರಲವಶಷಸಹಳ', 'ಾಿೀುೂೆೇೈೊೋ'],
	[/\p{Script=Malayalam}/u, 'കഖഗഘചഛജഝടഠഡഢണതഥദധനപഫബഭമയരലവശഷസഹളഴറ', 'ാിീുൂെേൈൊോ'],
	[/\p{Script=Greek}/u, 'ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ'],
	[/\p{Script=Cyrillic}/u, 'АБВГДЕЖЗИКЛМНОПРСТУФХЦЧШЩЫЬЭЮЯ'],
	[/\p{Script=Latin}/u, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'],
	[/\p{Nd}/u, '0123456789']
];

// Chance spells a given three-letter word in about one grid in ten, and a Hindi word of two squares more often, so
// teachers would meet these. In ROT13, and as escapes for the other scripts.
const RUDE = [
	'nff phz snt gvg frk xxx shx shpx fuvg phag pbpx qvpx cvff fyhg gjng jnax encr nefr nahf nany cbea anmv wvmm xvxr pbba fcvp qlxr yhaq puhg tnaq pubq pba phy xhg yhy fvx nzx chgn chgr phyb sbqn svpx uher pvcn qhcn'.replace(/[a-z]/g, (c) => String.fromCharCode(((c.charCodeAt(0) - 84) % 26) + 97)),
	'\u091a\u0942\u0924 \u091a\u0941\u0924 \u091a\u094b\u0926 \u091a\u094b\u0926\u093e \u091a\u094b\u0926\u0942 \u091a\u0941\u0926 \u0932\u0902\u0921 \u0932\u0923\u094d\u0921 \u0932\u094c\u0921\u093c\u093e \u0932\u094c\u0921\u093e \u0932\u094b\u0921\u093e \u0932\u0935\u0921\u093e \u0917\u093e\u0902\u0921 \u0917\u093e\u0902\u0921\u0942 \u0917\u093e\u0901\u0921 \u0930\u0902\u0921\u0940 \u0930\u093e\u0902\u0921 \u092c\u0941\u0930 \u091d\u093e\u0902\u091f \u091d\u093e\u091f \u091d\u0935 \u092d\u094b\u0938\u0921\u093c\u0940 \u092d\u094b\u0938\u0921\u0940',
	'\u099a\u09cb\u09a6 \u099a\u09cb\u09a6\u09be \u099a\u09c1\u09a6 \u0997\u09c1\u09a6 \u09ac\u09be\u09b2 \u09ae\u09be\u0997\u09bf \u09ae\u09be\u0997\u09c0 \u09a7\u09cb\u09a8 \u09aa\u09cb\u0981\u09a6 \u09ac\u09be\u0981\u09a1\u09bc\u09be',
	'\u0a1a\u0a42\u0a24 \u0a1a\u0a4b\u0a26 \u0a1a\u0a41\u0a26 \u0a32\u0a70\u0a21 \u0a32\u0a70\u0a28 \u0a17\u0a3e\u0a02\u0a21 \u0a2b\u0a41\u0a26\u0a40 \u0a2b\u0a41\u0a71\u0a26\u0a40 \u0a30\u0a70\u0a21\u0a40 \u0a2c\u0a41\u0a70\u0a21',
	'\u0a9a\u0ac2\u0aa4 \u0a9a\u0acb\u0aa6 \u0a9a\u0ac1\u0aa6 \u0ab2\u0a82\u0aa1 \u0ab2\u0acb\u0aa1\u0acb \u0ab2\u0acb\u0aa1\u0abe \u0a97\u0abe\u0a82\u0aa1 \u0aad\u0acb\u0ab8 \u0ab0\u0abe\u0a82\u0aa1',
	'\u0b1a\u0b4b\u0b26 \u0b17\u0b47\u0b39 \u0b2c\u0b3f\u0b06 \u0b17\u0b3e\u0b23\u0b4d\u0b21\u0b3f \u0b2c\u0b3e\u0b23\u0b4d\u0b21',
	'\u0b95\u0bc2\u0ba4\u0bbf \u0baa\u0bc1\u0ba3\u0bcd\u0b9f\u0bc8 \u0b9a\u0bc1\u0ba9\u0bcd\u0ba9\u0bbf \u0baa\u0bc2\u0bb2\u0bcd \u0b93\u0ba4\u0bcd\u0ba4\u0bbe \u0b9a\u0bc2\u0ba4\u0bcd\u0ba4\u0bc1',
	'\u0c2a\u0c42\u0c15\u0c41 \u0c32\u0c02\u0c1c \u0c2e\u0c4a\u0c21\u0c4d\u0c21 \u0c17\u0c41\u0c26\u0c4d\u0c26 \u0c26\u0c46\u0c02\u0c17\u0c41 \u0c38\u0c41\u0c32\u0c4d\u0c32\u0c3f',
	'\u0ca4\u0cc1\u0cb2\u0ccd\u0cb2\u0cc1 \u0cb8\u0cc2\u0cb3\u0cc6 \u0ca4\u0cc1\u0ca3\u0ccd\u0ca3\u0cc6 \u0ca4\u0cbf\u0c95 \u0cb6\u0cbe\u0c9f',
	'\u0d2a\u0d42\u0d31\u0d4d \u0d2a\u0d42\u0d31\u0d3f \u0d15\u0d41\u0d23\u0d4d\u0d23 \u0d2e\u0d48\u0d30\u0d4d \u0d24\u0d3e\u0d2f\u0d4b\u0d33\u0d3f',
	'\u0445\u0443\u0439 \u0445\u0435\u0440 \u0431\u043b\u044f \u0441\u0443\u043a\u0430 \u0436\u043e\u043f\u0430 \u03ba\u03c9\u03bb\u03bf \u03b3\u03b1\u03bc\u03c9 \u03bc\u03bf\u03c5\u03bd\u03b9'
].flatMap((line) => line.split(' '));

/** Letters that look like they belong: half from the words themselves, half from the same alphabets. */
function filler(words: SearchWord[], pick: (n: number) => number) {
	const own = words.flatMap((w) => w.cells);
	const sets = new Map<string, { letters: string[]; signs: string[] } | null>();
	return () => {
		const sample = own[pick(own.length)]!;
		if (pick(2)) return sample;
		let set = sets.get(sample);
		if (set === undefined) {
			const found = LETTERS.find(([script]) => script.test(sample));
			const small = sample !== sample.toUpperCase();
			set = found
				? { letters: [...(small ? found[1].toLowerCase() : found[1])], signs: /\p{M}/u.test(sample) ? [...(found[2] ?? '')] : [] }
				: null;
			sets.set(sample, set);
		}
		if (!set) return sample;
		return set.letters[pick(set.letters.length)]! + (set.signs.length ? set.signs[pick(set.signs.length)]! : '');
	};
}

export function makePuzzle(words: SearchWord[], o: WordSearchOptions, pick: (n: number) => number = randomIndex): Puzzle {
	const { columns, rows } = o;
	if (![columns, rows].every((n) => Number.isInteger(n) && n >= GRID.least && n <= GRID.most))
		throw new ToolError(phrase('Use {least} to {most} columns and rows.', GRID));
	const allowed = [...(o.across ? [0] : []), ...(o.down ? [2] : []), ...(o.diagonal ? [1, 7] : [])];
	if (!allowed.length) throw new ToolError('Choose at least one direction for the words.');
	if (o.backwards) allowed.push(...allowed.map((d) => (d + 4) % 8));
	if (!words.length) throw new ToolError('Add at least one word with two or more letters.');
	const reach = (d: number) => (STEPS[d]![0] === 0 ? columns : STEPS[d]![1] === 0 ? rows : Math.min(columns, rows));
	const longest = Math.max(...allowed.map(reach));

	const order = [...words].sort((a, b) => b.cells.length - a.cells.length).filter((w) => w.cells.length <= longest);
	// CAT hidden on its own beside CATALOGUE could be found twice, so it's found inside the longer word instead.
	const hosts = new Map<SearchWord, { word: SearchWord; at: number; reversed: boolean }>();
	order.forEach((word, i) => {
		const reversed = [...word.cells].reverse();
		for (const host of order.slice(0, i)) {
			const forward = positions(host.cells, word.cells)[0];
			const at = forward ?? (o.backwards ? positions(host.cells, reversed)[0] : undefined);
			if (at === undefined) continue;
			hosts.set(word, { word: host, at, reversed: forward === undefined });
			break;
		}
	});

	const next = filler(order.length ? order : words, pick);
	const small = order.some((w) => w.cells.some((c) => c !== c.toUpperCase()));
	const rude = RUDE.map((w) => squares(small ? w : w.toUpperCase()));

	function place(grid: string[], cells: string[]) {
		const last = cells.length - 1;
		for (const direction of shuffled(allowed, pick)) {
			const [dr, dc] = STEPS[direction]!;
			const spots: { row: number; column: number; shared: number }[] = [];
			for (let row = dr < 0 ? last : 0; row < (dr > 0 ? rows - last : rows); row++) {
				for (let column = dc < 0 ? last : 0; column < (dc > 0 ? columns - last : columns); column++) {
					let shared = 0;
					let i = 0;
					for (; i <= last; i++) {
						const cell = grid[(row + dr * i) * columns + column + dc * i];
						if (cell && cell !== cells[i]) break;
						if (cell) shared++;
					}
					if (i > last && shared <= last) spots.push({ row, column, shared });
				}
			}
			while (spots.length) {
				// Of two random places take the one that crosses more letters, which leaves room for later words.
				const [a, b] = [pick(spots.length), pick(spots.length)];
				const [{ row, column }] = spots.splice(spots[a]!.shared >= spots[b]!.shared ? a : b, 1) as [(typeof spots)[number]];
				const own = wordCells({ row, column, direction, cells }, columns);
				const before = own.map((index) => grid[index]!);
				own.forEach((index, i) => (grid[index] = cells[i]!));
				if (!own.some((index, i) => !before[i] && finishes(grid, index, cells[i]!, rude, own))) return { row, column, direction };
				// Together with its neighbours it spells something rude there.
				own.forEach((index, i) => (grid[index] = before[i]!));
			}
		}
		return undefined;
	}

	function arrange() {
		const grid: string[] = Array<string>(columns * rows).fill('');
		const spots = new Map<SearchWord, HiddenWord>();
		for (const word of order) {
			const host = hosts.get(word);
			const around = host && spots.get(host.word);
			if (around) {
				const [dr, dc] = STEPS[around.direction]!;
				const from = host.reversed ? host.at + word.cells.length - 1 : host.at;
				spots.set(word, {
					...word,
					row: around.row + dr * from,
					column: around.column + dc * from,
					direction: host.reversed ? (around.direction + 4) % 8 : around.direction
				});
				continue;
			}
			const spot = place(grid, word.cells);
			if (spot) spots.set(word, { ...word, ...spot });
		}
		const hidden = [...spots.values()];
		const covers = hidden.map((w) => new Set(wordCells(w, columns)));
		const stray = hidden.some((w) =>
			sightings(grid, columns, w.cells).some((cells) => !covers.some((cover) => cells.every((cell) => cover.has(cell))))
		);
		return stray ? null : { grid, hidden };
	}

	/** Would this letter, in this cell, finish one of these words in any direction? Not counting one inside `own`, the cells of a listed word. */
	function finishes(grid: string[], index: number, letter: string, patterns: string[][], own: number[] = []) {
		const r = Math.floor(index / columns);
		const c = index % columns;
		return patterns.some((cells) =>
			cells.some((cell, at) => cell === letter && STEPS.some(([dr, dc]) => {
				const sr = r - dr * at;
				const sc = c - dc * at;
				const er = sr + dr * (cells.length - 1);
				const ec = sc + dc * (cells.length - 1);
				if (Math.min(sr, er) < 0 || Math.max(sr, er) >= rows || Math.min(sc, ec) < 0 || Math.max(sc, ec) >= columns) return false;
				const cellAt = (i: number) => (sr + dr * i) * columns + sc + dc * i;
				return cells.every((want, i) => i === at || grid[cellAt(i)] === want) && !cells.every((_, i) => own.includes(cellAt(i)));
			}))
		);
	}

	function fillIn(start: string[], hidden: HiddenWord[]) {
		const grid = [...start];
		const patterns = [...hidden.map((w) => w.cells), ...rude];
		for (const index of shuffled([...grid.keys()].filter((i) => !grid[i]), pick)) {
			let letter = '';
			for (let i = 0; i < 200 && !letter; i++) {
				const candidate = next();
				if (!finishes(grid, index, candidate, patterns)) letter = candidate;
			}
			if (!letter) return null;
			grid[index] = letter;
		}
		return grid;
	}

	let best: { grid: string[]; hidden: HiddenWord[] } | undefined;
	const until = Date.now() + 1200;
	for (let i = 0; i < 120 && best?.hidden.length !== order.length && (i < 12 || Date.now() < until); i++) {
		const attempt = arrange();
		if (!attempt || (best && attempt.hidden.length <= best.hidden.length)) continue;
		const grid = fillIn(attempt.grid, attempt.hidden);
		if (grid) best = { grid, hidden: attempt.hidden };
	}
	if (order.length && !best) throw new ToolError('Couldn’t hide these words without one showing up twice. Use longer words or a bigger grid.');
	if (!best) best = { grid: fillIn(Array<string>(columns * rows).fill(''), [])!, hidden: [] };
	const { grid, hidden } = best;
	const kept = new Set(hidden.map((w) => w.text));
	const notes: UiMessage[] = [];
	for (const word of order) {
		const host = hosts.get(word)?.word.text;
		if (!kept.has(word.text)) continue;
		if (host && kept.has(host)) notes.push(phrase('“{word}” is part of “{host}”, so it’s found there.', { word: word.text, host }));
		if (sightings(grid, columns, word.cells).length > 1)
			notes.push(phrase('“{word}” can be found in more than one place, because longer words contain it.', { word: word.text }));
	}
	return {
		columns, rows, grid, notes,
		words: words.flatMap((w) => hidden.filter((h) => h.text === w.text)),
		missing: words.filter((w) => !kept.has(w.text)).map((w) => ({ text: w.text, long: w.cells.length > longest }))
	};
}

/** The grid and its words as text, for pasting elsewhere. */
export function puzzleText(p: Puzzle): string {
	const lines = Array.from({ length: p.rows }, (_, r) => p.grid.slice(r * p.columns, (r + 1) * p.columns).join(' '));
	return `${lines.join('\n')}\n\n${p.words.map((w) => w.text).join('\n')}\n`;
}
