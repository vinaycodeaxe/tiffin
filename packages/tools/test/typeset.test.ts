import { describe, expect, it } from 'vitest';
import { breakLines, Flow, ids, layOut, onOnePage, paginate, place, type Measure, type SetPage, type Type } from '../src/lib/typeset';

// Every letter is half as wide as it's tall, so widths can be worked out by hand.
const fonts: Measure = { measure: (text, size) => [...text].length * size * 0.5 };
const body: Type = { size: 10, colour: '#000000', lead: 1.2 };
const texts = (width: number, ...spans: string[]) =>
	breakLines(fonts, spans.map((text, i) => ({ text, bold: i % 2 === 1 })), body, width).map((line) => line.parts.map((part) => part.text).join(''));

describe('breaking lines', () => {
	it('fills each line, and keeps the space that a break replaces so that copied words stay apart', () => {
		expect(texts(50, 'one two three four')).toEqual(['one two ', 'three four']);
		// 'two' and the comma are in different styles, but they're one word.
		expect(texts(40, 'one two', ', six')).toEqual(['one two, ', 'six']);
		expect(texts(35, 'one two', ', six')).toEqual(['one ', 'two, ', 'six']);
		expect(texts(60, 'north-western side')).toEqual(['north-', 'western side']);
	});

	it('measures a line as it’s printed, where words can take more room than on their own', () => {
		// As when digits and spaces take the font of the letters beside them.
		const wider: Measure = { measure: (text, size) => (text.length + (text.trim().split(' ').length - 1)) * size * 0.5 };
		const lines = breakLines(wider, [{ text: 'one two three four five' }], body, 50);
		expect(lines.map((line) => line.parts.map((part) => part.text).join(''))).toEqual(['one two ', 'three ', 'four five']);
		for (const line of lines) expect(line.width).toBeLessThanOrEqual(50);
	});

	it('cuts what is wider than a line: an address after a separator, and never through a letter', () => {
		expect(texts(60, 'asha.verma@example.com')).toEqual(['asha.verma@', 'example.com']);
		const word = 'क्षत्रियत्व'.repeat(6);
		const lines = texts(60, word);
		expect(lines.join('')).toBe(word);
		for (const line of lines) {
			expect([...line].length * 5).toBeLessThanOrEqual(60);
			// A vowel sign or a halant at the start of a line would have lost its consonant.
			expect(line).not.toMatch(/^\p{M}/u);
			expect(line).not.toMatch(/\u094d$/u);
		}
	});
});

/** A heading and paragraphs of so many lines each, in a column 100 wide. */
function column(...paragraphs: number[]) {
	const flow = new Flow(fonts, 100, ids());
	for (const lines of paragraphs) {
		flow.space(12);
		if (!lines) flow.text('H2', [{ text: 'Heading' }], body, { keep: true });
		else flow.text('P', [{ text: Array(lines).fill('x'.repeat(20)).join(' ') }], body);
	}
	return flow.strips;
}

describe('cutting a column into pages', () => {
	const pages = (room: number, ...paragraphs: number[]) =>
		paginate(column(...paragraphs), () => room).map((page) => page.map(({ strip }) => (strip.role === 'H2' ? 'H' : 'p')).join(''));

	it('never leaves a heading at the bottom, or one line of a paragraph alone', () => {
		// Five lines and the heading would fit on the first page.
		expect(pages(12 * 7, 5, 0, 3)).toEqual(['ppppp', 'Hppp']);
		// Two headings in a row go together with the text.
		expect(pages(12 * 9, 4, 0, 0, 2)).toEqual(['pppp', 'HHpp']);
		// Five of six lines fit. The last one would be alone, so two go to the next page.
		expect(pages(60, 6)).toEqual(['pppp', 'pp']);
		expect(pages(12 * 5, 3, 4)).toEqual(['ppp', 'pppp']);
	});

	it('leaves a short first page empty when what belongs together only fits on the next', () => {
		const cut = (first: number, ...paragraphs: number[]) =>
			paginate(column(...paragraphs), (page) => (page ? 120 : first)).map((page) => page.map(({ strip }) => (strip.role === 'H2' ? 'H' : 'p')).join(''));
		expect(cut(20, 0, 3)).toEqual(['', 'Hppp']);
		expect(cut(5, 1, 1)).toEqual(['', 'pp']);
		// A header that takes more than the page has can't make it go on for ever.
		expect(cut(-50, 0, 3)).toEqual(['', 'Hppp']);
		expect(cut(60, 0, 3)).toEqual(['Hppp']);
	});

	it('loses nothing and always comes to an end, whatever is kept together', () => {
		const paragraphs = [0, 1, 7, 0, 0, 3, 1, 2, 0, 40, 0];
		const strips = column(...paragraphs);
		for (let room = 1; room < 400; room += 7) {
			const cut = paginate(strips, () => room);
			expect(cut.flat().map(({ strip }) => strip)).toEqual(strips);
			for (const page of cut) {
				expect(page[0]!.y).toBe(0);
				const last = page.at(-1)!;
				if (page.length > 1) expect(last.y + last.strip.height).toBeLessThanOrEqual(room + 0.02);
			}
		}
	});

	it('gives the parts of a paragraph on two pages one id, so that they are read as one', () => {
		const set = paginate(column(6), () => 60).map((part) => {
			const page: SetPage = { width: 100, height: 60, groups: [] };
			place(page, part, 0, 0);
			return page.groups;
		});
		expect(set.map((groups) => groups.length)).toEqual([1, 1]);
		expect(set[0]![0]!.id).toBe(set[1]![0]!.id);
	});
});

describe('beside the text', () => {
	it('sets dates at the end of the line, or below when they would squeeze it', () => {
		const set = (right: string) => {
			const flow = new Flow(fonts, 200, ids());
			flow.text('H3', [{ text: 'Operations manager' }], body, { right: [{ text: right }] });
			return flow.strips.map((strip) => strip.marks.map((mark) => mark.kind === 'text' && [mark.text, mark.x, mark.width]));
		};
		expect(set('2021')).toEqual([[['Operations manager', 0, 90], ['2021', 180, 20]]]);
		expect(set('January 2021 – December 2022')).toEqual([[['Operations manager', 0, 90]], [['January 2021 – December 2022', 0, 140]]]);
	});

	it('leaves room for a photo only as far down as it reaches', () => {
		const flow = new Flow(fonts, 100, ids());
		flow.beside(30, 40);
		flow.text('P', [{ text: 'one two three' }], body);
		flow.text('P', [{ text: 'four five' }], body);
		flow.text('P', [{ text: 'six seven eight nine' }], body);
		expect(flow.strips.map((strip) => strip.marks.map((mark) => mark.kind === 'text' && mark.text).join(''))).toEqual(['one two ', 'three', 'four five', 'six seven eight nine']);
	});
});

describe('one page', () => {
	/** Needs `size` points as designed, and a third less at its tightest. */
	const pagesFor = (size: number) => (tight: number): SetPage[] =>
		Array.from({ length: Math.ceil((size * (1 - tight / 3)) / 100) }, () => ({ width: 100, height: 100, groups: [] }));

	it('tightens no more than it has to, and says when even that is not enough', () => {
		expect(onOnePage(pagesFor(120))!.tight).toBeCloseTo(6 / 12);
		expect(onOnePage(pagesFor(149))!.tight).toBe(1);
		expect(onOnePage(pagesFor(160))).toBeNull();
		expect(layOut(pagesFor(90), true)).toMatchObject({ tight: 0, fits: null });
		expect(layOut(pagesFor(120), false)).toMatchObject({ tight: 0, fits: true });
		const tooLong = layOut(pagesFor(160), true);
		expect(tooLong).toMatchObject({ tight: 0, fits: false });
		expect(tooLong.pages).toHaveLength(2);
	});
});
