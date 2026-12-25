import { PDFDocument } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { sheetPapers } from '../src/lib/page-art';
import { directions, makePuzzle, puzzleText, readWords, sightings, STEPS, suggestedSize, wordCells, type Puzzle, type WordSearchOptions } from '../src/lib/word-search';
import { puzzleFonts, puzzlePdf, puzzleSheets, type PuzzleStyle } from '../src/lib/word-search-sheet';
import { ctx, pdfPlaces } from './helpers';

/** Repeatable picks, so a failure can be run again. */
function picker(seed: number) {
	let s = seed;
	return (n: number) => {
		s = (s + 0x6d2b79f5) | 0;
		let t = Math.imul(s ^ (s >>> 15), 1 | s);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) % n;
	};
}
const every: WordSearchOptions = { columns: 15, rows: 15, across: true, down: true, diagonal: true, backwards: true };
const words = (text: string) => readWords(text, 'upper').words;
const read = (p: Puzzle, i: number) => wordCells(p.words[i]!, p.columns).map((cell) => p.grid[cell]).join('');
/** Where one of these can be read in a puzzle, other than inside one of its own words. */
function strays(p: Puzzle, list: string[]) {
	const covers = p.words.map((w) => new Set(wordCells(w, p.columns)));
	return list.flatMap((w) => sightings(p.grid, p.columns, words(w)[0]!.cells)).filter((cells) => !covers.some((c) => cells.every((cell) => c.has(cell))));
}
const animals = 'tiger\nelephant\npeacock\nlion\nbear\nwolf\nmonkey\ncobra\nleopard\nrhino\ndeer\ncrane';

describe('reading the words', () => {
	it('splits Hindi by visible character and keeps conjuncts and vowel signs whole', () => {
		expect(words('क्षत्रिय, विद्यालय')).toEqual([
			{ text: 'क्षत्रिय', cells: ['क्ष', 'त्रि', 'य'] },
			{ text: 'विद्यालय', cells: ['वि', 'द्या', 'ल', 'य'] }
		]);
	});

	it('gives each Tamil letter its own square, and one to க்ஷ and ஸ்ரீ', () => {
		// ம் is a letter there, not half of a joined one. Elsewhere conjuncts stay whole.
		for (const word of ['அ|ம்|மா', 'வ|ண்|ண|த்|து|ப்|பூ|ச்|சி', 'ல|க்ஷ்|மி', 'ஸ்ரீ|ர|ங்|க|ம்', 'అ|మ్మ', 'അ|മ്മ', 'বা|ক্স', 'ಅ|ಕ್ಷ|ರ'])
			expect(words(word.replaceAll('|', ''))[0]!.cells, word).toEqual(word.split('|'));
	});

	it('lists a phrase as typed but hides only its letters', () => {
		expect(words("ice cream; o'clock\nx-ray")).toEqual([
			{ text: 'ICE CREAM', cells: [...'ICECREAM'] },
			{ text: "O'CLOCK", cells: [...'OCLOCK'] },
			{ text: 'X-RAY', cells: [...'XRAY'] }
		]);
		expect(readWords('Straße', 'upper').words[0]!.cells).toEqual([...'STRASSE']);
		expect(readWords('ıspanak izmir', 'upper', 'tr').words[0]!.text).toBe('ISPANAK İZMİR');
	});

	it('reports repeats and words of one letter instead of hiding them', () => {
		expect(readWords('cat, Cat, a, ice cream, icecream', 'lower')).toMatchObject({ words: [{ text: 'cat' }, { text: 'ice cream' }], repeated: ['Cat', 'icecream'], short: ['a'] });
		expect(() => words(Array.from({ length: 61 }, (_, i) => `word${i}`).join('\n'))).toThrow('up to 60 words');
		expect(() => words('سلام')).toThrow('right to left');
	});
});

describe('hiding the words', { timeout: 60_000 }, () => {
	it('hides every word once, where it says and only in the chosen directions', () => {
		for (let seed = 1; seed <= 40; seed++) {
			const o = [every, { ...every, backwards: false }, { ...every, diagonal: false, backwards: false }][seed % 3]!;
			const p = makePuzzle(words(animals), o, picker(seed));
			expect(p.missing).toEqual([]);
			expect(p.grid).toHaveLength(225);
			expect(p.grid.every(Boolean)).toBe(true);
			const allowed = o.backwards ? [0, 1, 2, 3, 4, 5, 6, 7] : o.diagonal ? [0, 1, 2, 7] : [0, 2];
			p.words.forEach((w, i) => {
				expect(read(p, i)).toBe(w.cells.join(''));
				expect(allowed, directions[w.direction]).toContain(w.direction);
				expect(sightings(p.grid, p.columns, w.cells), `${w.text}, seed ${seed}`).toHaveLength(1);
			});
		}
	});

	it('never repeats even two-letter Hindi words by accident', () => {
		const list = readWords('घर, राम, पानी, माला, नदी, किताब, विद्यालय, क्षत्रिय, सूरज, चाँद', 'upper').words;
		for (let seed = 1; seed <= 25; seed++) {
			const p = makePuzzle(list, { ...every, columns: 12, rows: 12 }, picker(seed));
			expect(p.missing).toEqual([]);
			for (const w of p.words) expect(sightings(p.grid, p.columns, w.cells), `${w.text}, seed ${seed}`).toHaveLength(1);
			// Letters with vowel signs fill the gaps too, or the hidden words would stand out.
			const hidden = new Set(p.words.flatMap((w) => wordCells(w, p.columns)));
			expect(p.grid.filter((cell, i) => !hidden.has(i) && /\p{M}/u.test(cell)).length).toBeGreaterThan(10);
		}
	});

	it('finds a short word inside a longer one rather than hiding it twice', () => {
		const p = makePuzzle(words('catalogue, cat, log, gol'), every, picker(3));
		const [catalogue, cat, log, gol] = p.words;
		expect(p.words.map((_, i) => read(p, i))).toEqual(['CATALOGUE', 'CAT', 'LOG', 'GOL']);
		expect(sightings(p.grid, p.columns, cat!.cells)).toHaveLength(1);
		expect(cat!.direction).toBe(catalogue!.direction);
		expect(gol!.direction).toBe((log!.direction + 4) % 8);
		expect(p.notes.map((n) => (typeof n === 'string' ? n : n.values?.host))).toEqual(['CATALOGUE', 'CATALOGUE', 'CATALOGUE']);
		// Read backwards only when the puzzle allows it.
		const forward = makePuzzle(words('live, evil'), { ...every, backwards: false }, picker(4));
		expect(forward.words.every((w) => [0, 1, 2, 7].includes(w.direction))).toBe(true);
		expect(forward.words.map((_, i) => read(forward, i))).toEqual(['LIVE', 'EVIL']);
	});

	it('says when a longer word repeats a short one by itself', () => {
		const p = makePuzzle(words('banana, an, level'), every, picker(5));
		expect(sightings(p.grid, p.columns, ['A', 'N']).length).toBeGreaterThan(1);
		expect(p.notes.filter((n) => typeof n !== 'string' && n.source.includes('more than one place'))).toHaveLength(1);
		// A palindrome reads both ways from one place, which isn't a repeat.
		expect(sightings(p.grid, p.columns, [...'LEVEL'])).toHaveLength(1);
	});

	it('names the words that don’t fit, and why', () => {
		const p = makePuzzle(words('pneumonoultramicroscopic, tiger, bear'), { ...every, columns: 6, rows: 6 }, picker(6));
		expect(p.missing).toEqual([{ text: 'PNEUMONOULTRAMICROSCOPIC', long: true }]);
		expect(p.words.map((w) => w.text)).toEqual(['TIGER', 'BEAR']);
		const crowded = makePuzzle(words('ABCDE, FGHIJ, KLMNO, PQRST, UVWXY, ZABCD, EFGHI, JKLMN, OPQRS'), { columns: 5, rows: 5, across: true, down: false, diagonal: false, backwards: false }, picker(7));
		expect(crowded.words).toHaveLength(5);
		expect(crowded.missing).toHaveLength(4);
		expect(crowded.missing.every((w) => !w.long)).toBe(true);
	});

	it('keeps rude words out of the random letters but leaves the person’s own words alone', () => {
		for (let seed = 1; seed <= 40; seed++) {
			const p = makePuzzle(words('grass, title, sextant, circus'), { ...every, columns: 20, rows: 20 }, picker(seed));
			expect(strays(p, ['ASS', 'SEX', 'TIT', 'FAG', 'CUM']), `seed ${seed}`).toEqual([]);
			expect(p.words).toHaveLength(4);
		}
	});

	it('never puts words side by side so that they spell a rude one, and still hides them all', () => {
		const o = { columns: 12, rows: 12, across: true, down: true, diagonal: false, backwards: false };
		const lists: [string, string[]][] = [
			['class, glass, grass, chalk, board, desk, pencil, eraser, teacher, student, scissors', ['ASS', 'ARSE', 'TIT', 'ANUS']],
			// In Hindi such words take only two squares, and चू and त are in many lists.
			['चूहा, तोता, लंगूर, डाक, चोटी, दवात, रोटी', ['\u091a\u0942\u0924', '\u0932\u0902\u0921', '\u091a\u094b\u0926']]
		];
		for (const [list, rude] of lists) for (let seed = 1; seed <= 40; seed++) {
			const p = makePuzzle(words(list), o, picker(seed));
			expect(strays(p, rude), `${list}, seed ${seed}`).toEqual([]);
			expect(p.missing).toEqual([]);
		}
		// However these are stacked, an A stands over or under two S's. One is left out, as when there's no room.
		const tight = makePuzzle(words('apple, stone, shark, snake, sugar'), { ...o, columns: 5, rows: 5, down: false }, picker(1));
		expect([strays(tight, ['ASS']), tight.words.length, tight.missing.length]).toEqual([[], 4, 1]);
	});

	it('checks its settings', () => {
		expect(() => makePuzzle(words('cat'), { ...every, columns: 4 })).toThrow('5 to 40');
		expect(() => makePuzzle(words('cat'), { ...every, across: false, down: false, diagonal: false })).toThrow('at least one direction');
		expect(() => makePuzzle([], every)).toThrow('at least one word');
		expect(suggestedSize(words(animals))).toBeGreaterThanOrEqual(10);
		expect(suggestedSize(words('cat'))).toBe(5);
		expect(suggestedSize(words('pneumonoultramicroscopic'))).toBe(24);
	});

	it('copies as text with a row on each line', () => {
		const p = makePuzzle(words('cat, dog'), { ...every, columns: 6, rows: 5 }, picker(8));
		const lines = puzzleText(p).trimEnd().split('\n');
		expect(lines.slice(0, 5).every((l) => l.split(' ').length === 6)).toBe(true);
		expect(lines.slice(6)).toEqual(['CAT', 'DOG']);
	});
});

describe('the printed sheets', { timeout: 60_000 }, () => {
	const style = (more: Partial<PuzzleStyle> = {}): PuzzleStyle => ({ paper: sheetPapers[0]!, landscape: false, title: 'Animals', note: 'Name: ________', ruled: false, ...more });
	async function sheets(p: Puzzle, s: PuzzleStyle) {
		return puzzleSheets(p, s, await puzzleFonts(await PDFDocument.create(), p, s, ctx()));
	}

	it('centres each letter in its square and circles each answer from end to end', async () => {
		const p = makePuzzle(words(animals), every, picker(9));
		const { puzzle, answers, cell } = await sheets(p, style());
		const frame = puzzle.shapes.at(-1)!.path;
		const [x0, y0] = [frame[0]![1]!, frame[0]![2]!] as [number, number];
		const letters = puzzle.labels.filter((l) => l.align === 'center' && !l.bold);
		expect(letters).toHaveLength(225);
		letters.forEach((l, i) => {
			expect(l.x).toBeCloseTo(x0 + ((i % 15) + 0.5) * cell, 6);
			// Capitals reach about 0.72 em above the baseline, so their middle is the middle of the square.
			expect(l.y - (0.36 * l.size * 25.4) / 72).toBeCloseTo(y0 + (Math.floor(i / 15) + 0.5) * cell, 6);
		});
		expect(puzzle.shapes.some((s) => s.fill)).toBe(false);
		const loops = answers.shapes.filter((s) => s.fill);
		expect(loops).toHaveLength(p.words.length);
		p.words.forEach((w, i) => {
			const xs = loops[i]!.path.flatMap((step) => (step[0] === 'Z' ? [] : [step.at(-2) as number]));
			const ys = loops[i]!.path.flatMap((step) => (step[0] === 'Z' ? [] : [step.at(-1) as number]));
			const [dr, dc] = STEPS[w.direction]!;
			const reach = w.cells.length - 1;
			const slant = dr && dc ? 1 : 0;
			// Diagonals stick out less along each axis than their round ends do along the line.
			expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan((Math.abs(dc) * reach + (slant ? 0.5 : 0.79)) * cell);
			expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan((Math.abs(dr) * reach + (slant ? 0.5 : 0.79)) * cell);
		});
		// Both grids are in the same place, so the key can be held over a puzzle.
		expect(answers.shapes.at(-1)!.path).toEqual(frame);
	});

	it('keeps everything on the paper with a full list, on small and wide sheets', async () => {
		const many = words(Array.from({ length: 60 }, (_, i) => `${'QWERTYUIOPASDFGHJKLZXCVBNM'[i % 26]}ELEPHANT${String.fromCharCode(65 + (i % 20))}${i}`).join('\n'));
		const size = suggestedSize(many);
		const p = makePuzzle(many, { ...every, columns: size, rows: size }, picker(10));
		expect(p.missing).toEqual([]);
		for (const s of [style(), style({ landscape: true }), style({ paper: sheetPapers[3]!, title: '', note: '' })]) {
			const { puzzle } = await sheets(p, s);
			const outside = puzzle.labels.filter((l) => {
				const left = l.align === 'center' ? l.x - l.width! / 2 : l.x;
				return left < 9 || left + l.width! > puzzle.width - 9 || l.y < 9 || l.y > puzzle.height - 9;
			});
			expect(outside.map((l) => l.text)).toEqual([]);
			// The list doesn't run into the grid.
			const frame = puzzle.shapes.at(-1)!.path.flatMap((step) => (step[0] === 'Z' ? [] : [[step[1], step[2]] as const]));
			const [right, bottom] = [Math.max(...frame.map((f) => f[0])), Math.max(...frame.map((f) => f[1]))];
			const list = puzzle.labels.slice(-60);
			expect(list.every((l) => l.x > right || l.y > bottom)).toBe(true);
		}
		await expect(sheets(makePuzzle(many, { ...every, columns: 40, rows: 40 }, picker(11)), style({ paper: sheetPapers[2]! }))).rejects.toThrow('mm wide');
	});

	it('shrinks only the letters that are wider than their square', async () => {
		const p = makePuzzle(readWords('विद्यार्थी, क्ष्मी घर, कमल', 'upper').words, { ...every, columns: 10, rows: 10 }, picker(12));
		const { puzzle, cell } = await sheets(p, style({ title: 'शब्द खोज' }));
		const letters = puzzle.labels.filter((l) => l.align === 'center' && !l.bold);
		for (const l of letters) expect(l.width!).toBeLessThanOrEqual(cell * 0.9 + 1e-6);
		expect(letters.find((l) => l.text === 'क')?.size ?? 0).toBeCloseTo(cell * 0.62 * (72 / 25.4), 3);
	});

	it('prints the puzzle first and its answers second, with every letter as real text', async () => {
		const p = makePuzzle(readWords('घर, राम, पानी, किताब', 'upper').words, { ...every, columns: 8, rows: 8 }, picker(13));
		const pages = await pdfPlaces(await puzzlePdf(p, style({ title: 'शब्द खोज', note: '' }), ctx()));
		expect(pages).toHaveLength(2);
		const text = pages.map((page) => page.text.map((t) => t.str).join(''));
		for (const w of p.words) for (const page of text) expect(page).toContain(w.text);
		expect(text[0]).not.toContain('Answers');
		expect(text[1]).toContain('Answers');
		await expect(puzzlePdf(makePuzzle(words('日本語, 学校'), { ...every, columns: 6, rows: 6 }, picker(14)), style(), ctx())).rejects.toThrow('can’t print');
		await expect(puzzlePdf(p, style({ note: 'שם: ____ 2026' }), ctx())).rejects.toThrow('right to left');
	});
});
