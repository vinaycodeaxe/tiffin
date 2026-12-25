import { Duplex, PDFDocument, PrintScaling } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { cardGrids, cardPages, cardsCsv, cardsFromRows, cardSize, cardsText, guessSeparator, readCardFile, readCards, type Card, type CardStyle } from '../src/lib/flashcards';
import { cardsPdf } from '../src/lib/flashcard-pdf';
import { readRows } from '../src/lib/list-table';
import { sheetPapers } from '../src/lib/page-art';
import { pdfTextFonts } from '../src/lib/pdf-text';
import { maxCards } from '../src/lib/print-limits';
import { ctx, file, pdfPlaces } from './helpers';

const style = (more: Partial<CardStyle> = {}): CardStyle => ({ paper: sheetPapers[0]!, landscape: false, columns: 2, rows: 4, flip: 'long', lines: true, ...more });
const deck = (n: number): Card[] => Array.from({ length: n }, (_, i) => ({ front: `Q${i + 1}`, back: `A${i + 1}`, known: false }));
const pairs = (text: string, separator: Parameters<typeof readCards>[1] = 'auto') => readCards(text, separator).cards.map((c) => [c.front, c.back]);

describe('reading cards', () => {
	it('works out what stands between the two sides', () => {
		expect(pairs('dog - कुत्ता\ncat – बिल्ली')).toEqual([['dog', 'कुत्ता'], ['cat', 'बिल्ली']]);
		expect(pairs('dog\tchien\nwell-known\tcélèbre, connu')).toEqual([['dog', 'chien'], ['well-known', 'célèbre, connu']]);
		expect(pairs('H2O = water, a molecule\nNaCl = salt')).toEqual([['H2O', 'water, a molecule'], ['NaCl', 'salt']]);
		expect(pairs('France: Paris\nIndia: New Delhi')).toEqual([['France', 'Paris'], ['India', 'New Delhi']]);
		expect(pairs('mammal, dog, cat, whale\nbird, crow')).toEqual([['mammal', 'dog, cat, whale'], ['bird', 'crow']]);
		expect(pairs('"Paris, France","The capital, since 987"\nRome,Italy')).toEqual([['Paris, France', 'The capital, since 987'], ['Rome', 'Italy']]);
		expect(guessSeparator('')).toBe('\t');
		expect(pairs('a, b - c, d\ne, f - g', ',')).toEqual([['a', 'b - c, d'], ['e', 'f - g']]);
	});

	it('reports lines with only one side instead of guessing', () => {
		expect(readCards('dog - chien\nJust a heading\n\ncat - chat\nfish -', 'auto')).toEqual({
			cards: [{ front: 'dog', back: 'chien', known: false }, { front: 'cat', back: 'chat', known: false }],
			incomplete: ['Just a heading', 'fish -']
		});
		expect(readCards('', 'auto')).toEqual({ cards: [], incomplete: [] });
	});

	it('keeps every line when a side starts with a quotation mark', () => {
		expect(pairs('dog\tchien\nthe dog\t"le chien" (m.)\ncat\tchat\nsun\tsoleil')).toEqual([['dog', 'chien'], ['the dog', '"le chien" (m.)'], ['cat', 'chat'], ['sun', 'soleil']]);
	});

	it('reads lines typed under a saved deck, whichever mark is chosen', () => {
		// Its own cards are shown with tabs, and the Tab key leaves the box.
		const lines = `${cardsText(deck(2))}\nsun - soleil`;
		for (const mark of ['\t', 'auto', '-'] as const) expect(pairs(lines, mark), mark).toEqual([['Q1', 'A1'], ['Q2', 'A2'], ['sun', 'soleil']]);
		// Another mark leaves the new line out and says so, but the deck stays.
		expect(readCards(lines, '=')).toMatchObject({ cards: deck(2), incomplete: ['sun - soleil'] });
	});

	it('keeps cards with line breaks whole in an opened deck, whichever mark is chosen', () => {
		const cards = [{ front: 'traffic light', back: 'red\nyellow\nblue', known: false }, { front: 'well - known', back: '"a", b; c\n\nd: e', known: false }];
		for (const mark of ['auto', '\t', '-', '=', ':', ',', ';', '|'] as const) {
			expect(readCards(cardsText(cards), mark), mark).toEqual({ cards, incomplete: [] });
			expect(readCards(`${cardsText(cards)}\nsun - soleil`, mark).cards.slice(0, 2), mark).toEqual(cards);
		}
	});

	it('reads a numbered list from Word, which has a tab after each number', () => {
		for (const [mark, between] of [['-', ' - '], ['=', ' = '], [',', ', '], [':', ': ']] as const) {
			const { cards } = readCards(`1.\tdog${between}chien\n2)\tcat${between}chat\n•\tfish${between}poisson`, mark);
			expect(cards.map(({ front, back }) => `${front}/${back}`), mark).toEqual(['dog/chien', 'cat/chat', 'fish/poisson']);
		}
		expect(readCards('7\tseven - lucky', '-').cards[0]).toMatchObject({ front: '7', back: 'seven - lucky' });
		// A deck can have such a front of its own.
		for (const mark of ['-', ',', ';'] as const) expect(readCards('1.\terste', mark).cards[0]).toMatchObject({ front: '1.', back: 'erste' });
	});

	it('never lets one quotation mark on its own reach for another rows below', async () => {
		const typed = 'dog,chien\nhound,"\ncat,chat\nkitty,"\nsun,soleil';
		expect(pairs(typed).map(([front]) => front)).toEqual(['dog', 'hound', 'cat', 'kitty', 'sun']);
		expect((await readCardFile(file('words.csv', '', typed))).cards).toHaveLength(5);
		// But our own export is exact CSV, where a card may start with a comma.
		const cards = [{ front: 'comma', back: ',', known: true }, { front: ', and', back: ',\nor a line,\nthen another,', known: false }];
		expect((await readCardFile(file('deck.csv', '', `\ufeff${cardsCsv(cards)}`))).cards).toEqual(cards);
	});

	it('keeps several lines on one side when they’re quoted', () => {
		const { cards } = readCards('Primary colours\t"red\nyellow\nblue"', 'auto');
		expect(cards[0]!.back).toBe('red\nyellow\nblue');
		expect(readCards(cardsText(cards), '\t').cards).toEqual(cards);
	});

	it('says which limit a deck passes', () => {
		expect(() => readCards(Array.from({ length: maxCards + 1 }, (_, i) => `q${i} = a`).join('\n'), 'auto')).toThrow('up to 500 cards');
		expect(() => readCards(`a = b\nc = ${'x'.repeat(501)}`, 'auto')).toThrow('Card 2 is longer than 500');
	});

	it('uses named columns, or the first two, or the ones chosen', () => {
		expect(cardsFromRows([['Chapter', 'Answer', 'Question'], ['1', 'Paris', 'Capital of France?']])).toMatchObject({ table: { headed: true, front: 2, back: 1 }, cards: [{ front: 'Capital of France?', back: 'Paris' }] });
		expect(cardsFromRows([['1', 'dog', 'chien']], 1, 2).cards).toEqual([{ front: 'dog', back: 'chien', known: false }]);
		// Named like headings, but a card in a deck of opposites.
		const opposites = [['front', 'back'], ['up', 'down']];
		expect(cardsFromRows(opposites).cards).toHaveLength(1);
		expect(cardsFromRows(opposites, 0, 1, false).cards.map((c) => c.back)).toEqual(['back', 'down']);
	});

	it('leaves a table’s one-sided rows in place, where they’re reported and can be completed', () => {
		const { cards, text, separator, table } = cardsFromRows([['dog', 'chien'], ['cat', ''], ['sun', 'soleil']]);
		expect([cards.length, table.headed]).toEqual([2, false]);
		expect(readCards(text, separator)).toEqual({ cards, incomplete: ['cat'] });
		expect(pairs(text.replace('cat\t', 'cat\tchat'), separator)).toHaveLength(3);
	});

	it('reads a text file as if it were typed, and columns where a file promises them', async () => {
		const read = async (name: string, text: string) => {
			const found = await readCardFile(file(name, '', text));
			expect(readCards(found.text, found.separator).cards, name).toEqual(found.cards);
			return found.cards.map((c) => [c.front, c.back]);
		};
		expect(await read('words.txt', 'dog - कुत्ता\ncat - बिल्ली\nwater - पानी')).toEqual([['dog', 'कुत्ता'], ['cat', 'बिल्ली'], ['water', 'पानी']]);
		expect(await read('words.txt', 'dog - chien, toutou\ncat - chat, minou')).toEqual([['dog', 'chien, toutou'], ['cat', 'chat, minou']]);
		expect(await read('words.csv', 'dog - chien\ncat - chat')).toEqual([['dog', 'chien'], ['cat', 'chat']]);
		expect(await read('words.csv', 'well - known,célèbre\ncat,chat')).toEqual([['well - known', 'célèbre'], ['cat', 'chat']]);
		expect(await read('from-excel.txt', 'Front\tBack\tNote\ndog\tchien\tx')).toEqual([['dog', 'chien']]);
	});

	it('comes back from its own CSV unchanged, with formulas made safe for a spreadsheet', () => {
		const cards: Card[] = [
			{ front: '=SUM(A1)', back: '-ing', known: true }, { front: "'-tion", back: '-5', known: false },
			{ front: 'Say "hi", twice', back: 'line one\nline two', known: false }, { front: 'पानी', back: '@home', known: true }
		];
		const csv = cardsCsv(cards);
		for (const cell of readRows(csv, ',', 500).flat()) expect(/^[=+@]/.test(cell) || /^-\D/.test(cell), cell).toBe(false);
		expect(cardsFromRows(readRows(csv, 'auto', 500)).cards).toEqual(cards);
	});
});

describe('double-sided sheets', { timeout: 60_000 }, () => {
	const fonts = async (cards: Card[]) => pdfTextFonts(await PDFDocument.create(), ctx(), cards.flatMap((c) => [c.front, c.back]));

	/** Where a card is after turning the sheet over like a page, and whether its back is upright there. */
	function behind(back: { x: number; y: number; turned: boolean }, page: { width: number; height: number }, edge: 'long' | 'short') {
		// The printer turns the paper about its long or short edge. On upright paper the long edge is vertical.
		const vertical = (page.height > page.width) === (edge === 'long');
		return vertical
			? { x: page.width - back.x, y: back.y, upright: !back.turned }
			: { x: back.x, y: page.height - back.y, upright: back.turned };
	}

	it('puts every back behind its own front, upright, for either flip edge and page direction', async () => {
		for (const landscape of [false, true]) for (const flip of ['long', 'short'] as const) for (const count of [1, 2, 7, 8, 11]) {
			const s = style({ landscape, flip });
			const pages = await pdfPlaces(await cardsPdf(deck(count), s, ctx()));
			expect(pages).toHaveLength(Math.ceil(count / 8) * 2);
			const { width, height } = cardSize(s);
			for (let i = 0; i < count; i++) {
				const sheet = Math.floor(i / 8) * 2;
				const front = pages[sheet]!.text.find((t) => t.str === `Q${i + 1}`)!;
				const back = pages[sheet + 1]!.text.find((t) => t.str === `A${i + 1}`)!;
				const middle = { x: back.x + (back.turned ? -1 : 1) * (back.width / 2), y: back.y, turned: back.turned };
				const at = behind(middle, pages[sheet]!, flip);
				const label = `card ${i + 1} of ${count}, ${landscape ? 'landscape' : 'portrait'}, ${flip} edge`;
				expect(at.upright, label).toBe(true);
				expect(Math.abs(at.x - (front.x + front.width / 2)), label).toBeLessThan(0.3);
				expect(Math.abs(at.y - front.y), label).toBeLessThan(front.turned === back.turned ? 0.3 : height * 0.3);
				expect(front.x).toBeGreaterThan(8 + (i % 2) * width);
			}
		}
	});

	it('tells the print dialog the flip edge and to keep the size', async () => {
		for (const [flip, duplex] of [['long', Duplex.DuplexFlipLongEdge], ['short', Duplex.DuplexFlipShortEdge]] as const) {
			const prefs = (await PDFDocument.load(await cardsPdf(deck(1), style({ flip }), ctx()))).catalog.getViewerPreferences()!;
			expect([prefs.getDuplex(), prefs.getPrintScaling()]).toEqual([duplex, PrintScaling.None]);
		}
	});

	it('draws cut lines on fronts only, around the cards there are', async () => {
		const cards = deck(9);
		const { pages } = cardPages(cards, style(), await fonts(cards));
		expect(pages.map((p) => p.shapes.length)).toEqual([1, 0, 1, 0]);
		const last = pages[2]!.shapes[0]!.path.flatMap((p) => (p[0] === 'Z' ? [] : [[p[1], p[2]] as const]));
		const { width, height } = cardSize(style());
		expect(Math.max(...last.map((p) => p[0]))).toBeCloseTo(8 + width, 6);
		expect(Math.max(...last.map((p) => p[1]))).toBeCloseTo(8 + height, 6);
		expect(cardPages(cards, style({ lines: false }), await fonts(cards)).pages[0]!.shapes).toEqual([]);
	});

	it('fits long and mixed-script text inside its card, and lists the cards it can’t', async () => {
		const cards: Card[] = [
			{ front: 'Photosynthesis: how do green plants turn light, water and carbon dioxide into sugar and oxygen?', back: 'प्रकाश संश्लेषण — பச்சை தாவரங்கள் ஒளியை உணவாக மாற்றுகின்றன', known: false },
			{ front: 'Short', back: 'x '.repeat(249), known: false }
		];
		const set = await fonts(cards);
		for (const grid of cardGrids) for (const landscape of [false, true]) {
			const s = style({ ...grid, landscape });
			const { pages, long } = cardPages(cards, s, set);
			const { width, height } = cardSize(s);
			const label = `${grid.columns}×${grid.rows}`;
			if (!long.includes(0)) for (const l of pages[0]!.labels.filter((l) => l.text !== 'Short')) {
				expect(l.x - l.width! / 2, label).toBeGreaterThanOrEqual(8);
				expect(l.width!, label).toBeLessThanOrEqual(width - 10 + 1e-6);
				expect(l.y, label).toBeGreaterThan(8);
				expect(l.y, label).toBeLessThan(8 + height);
			}
		}
		const crowded = [{ front: 'Short', back: 'WWMWW '.repeat(80).trim(), known: false }, ...deck(1)];
		const saving = cardsPdf(crowded, style({ columns: 3, rows: 6 }), ctx()).then(() => 'saved', (e: Error) => e.message);
		expect(await saving).toBe('Too much text for this card size on card 1.');
		expect(cardPages(crowded, style({ columns: 1, rows: 2 }), await fonts(crowded)).long).toEqual([]);
	});

	it('refuses an empty deck, and text that would print in the wrong order', async () => {
		await expect(cardsPdf([], style(), ctx())).rejects.toThrow('at least one card');
		await expect(cardsPdf([{ front: 'year', back: 'שנת 2026', known: false }], style(), ctx())).rejects.toThrow('right to left');
	});
});
