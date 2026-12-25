/**
 * Word search puzzles from a person's own words. A cell holds one visible character, so क्ष or कि takes one
 * place like any letter. A listed word is never left where it can be found twice.
 */
import { phrase, ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import { randomIndex, shuffled } from './draw';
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
		if (/[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u.test(text))
			throw new ToolError('Words written from right to left can’t be hidden here yet.');
		const cells = graphemes(text.replace(/[^\p{L}\p{M}\p{N}\u200c\u200d]/gu, ''));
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
	[/\p{Script=Tamil}/u, 'கஙசஞடணதநபமயரலவழளறன', 'ாிீுூெேைொோ'],
	[/\p{Script=Telugu}/u, 'కఖగఘచఛజఝటఠడఢణతథదధనపఫబభమయరలవశషసహళ', 'ాిీుూెేైొో'],
	[/\p{Script=Kannada}/u, 'ಕಖಗಘಚಛಜಝಟಠಡಢಣತಥದಧನಪಫಬಭಮಯರಲವಶಷಸಹಳ', 'ಾಿೀುೂೆೇೈೊೋ'],
	[/\p{Script=Malayalam}/u, 'കഖഗഘചഛജഝടഠഡഢണതഥദധനപഫബഭമയരലവശഷസഹളഴറ', 'ാിീുൂെേൈൊോ'],
	[/\p{Script=Greek}/u, 'ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ'],
	[/\p{Script=Cyrillic}/u, 'АБВГДЕЖЗИКЛМНОПРСТУФХЦЧШЩЫЬЭЮЯ'],
	[/\p{Script=Latin}/u, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'],
	[/\p{Nd}/u, '0123456789']
];

// A random three-letter word turns up in about one grid in ten, so teachers would meet these. In ROT13.
const RUDE = 'nff phz snt gvg frk xxx shx shpx fuvg phag pbpx qvpx cvff fyhg gjng jnax encr nefr nahf nany cbea anmv wvmm xvxr pbba fcvp qlxr'
	.replace(/[a-z]/g, (c) => String.fromCharCode(((c.charCodeAt(0) - 84) % 26) + 97))
	.split(' ');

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
	const rude = RUDE.map((w) => [...(small ? w : w.toUpperCase())]);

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
			if (!spots.length) continue;
			// Of two random places take the one that crosses more letters, which leaves room for later words.
			const [a, b] = [spots[pick(spots.length)]!, spots[pick(spots.length)]!];
			const { row, column } = a.shared >= b.shared ? a : b;
			cells.forEach((cell, i) => (grid[(row + dr * i) * columns + column + dc * i] = cell));
			return { row, column, direction };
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

	/** Would this letter, in this empty cell, finish a listed or rude word in any direction? */
	function finishes(grid: string[], index: number, letter: string, patterns: string[][]) {
		const r = Math.floor(index / columns);
		const c = index % columns;
		return patterns.some((cells) =>
			cells.some((cell, at) => cell === letter && STEPS.some(([dr, dc]) => {
				const sr = r - dr * at;
				const sc = c - dc * at;
				const er = sr + dr * (cells.length - 1);
				const ec = sc + dc * (cells.length - 1);
				if (Math.min(sr, er) < 0 || Math.max(sr, er) >= rows || Math.min(sc, ec) < 0 || Math.max(sc, ec) >= columns) return false;
				return cells.every((want, i) => i === at || grid[(sr + dr * i) * columns + sc + dc * i] === want);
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
