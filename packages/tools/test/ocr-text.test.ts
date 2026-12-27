import { describe, expect, it } from 'vitest';
import { rightNumbers } from '../src/lib/ocr-numbers';
import { isWhole } from '../src/lib/ocr-scan';
import { readLines, readPage, readParagraphs, type ReadBlock } from '../src/lib/ocr-text';

type Lines = ReadBlock['paragraphs'][number]['lines'];
type Words = Lines[number]['words'];
const lineOf = (words: Words) => ({ text: words.map((w) => w.text).join(' '), bbox: { x0: words[0]!.bbox.x0, x1: words.at(-1)!.bbox.x1, y0: words[0]!.bbox.y0, y1: words[0]!.bbox.y1 }, words });

/**
 * Lines of a paragraph as the OCR engine gives them. Each letter is 10 wide and a line 20 high. @60 goes to that place, a |
 * to the next column, and word~40 is one the engine is only 40% sure of. An empty line leaves some space.
 */
function paragraph(lines: string[], left = 0, top = 0): ReadBlock['paragraphs'][number] {
	return {
		lines: lines.flatMap((line, row) => {
			let x = left;
			const words = line.split(' ').flatMap((part) => {
				if (part === '|') x = Math.ceil((x + 50) / 500) * 500;
				if (/^@\d/.test(part)) x = left + Number(part.slice(1));
				if (part === '|' || /^@\d/.test(part)) return [];
				const [text = '', confidence = '95'] = part.split('~');
				const word = { text, bbox: { x0: x, x1: x + text.length * 10, y0: top + row * 30, y1: top + row * 30 + 20 }, confidence: Number(confidence) };
				x += (text.length + 1) * 10;
				return text ? [word] : [];
			});
			return words.length ? [lineOf(words)] : [];
		})
	};
}
const read = (...paragraphs: string[][]) => readParagraphs([{ paragraphs: paragraphs.map((lines) => paragraph(lines)) }]);

describe('paragraphs from a picture', () => {
	it('lets lines run on, and makes words whole that were split between them', () => {
		expect(read(['The library reopened on Monday after four months', 'of repairs. Visitors will find some new informa-', 'tion at the desk near the entrance.'])).toEqual([
			'The library reopened on Monday after four months of repairs. Visitors will find some new information at the desk near the entrance.'
		]);
		// A dash before a capital, or between words, is part of the text.
		expect(read(['He took the train from the old town of Jaipur-', 'Sanganer and arrived there much later than planned -', 'at nine in the evening on a rather cold day'])).toEqual([
			'He took the train from the old town of Jaipur- Sanganer and arrived there much later than planned - at nine in the evening on a rather cold day'
		]);
	});

	it('keeps line breaks somebody made: addresses, lists, short lines and tables', () => {
		expect(read(['Meera Kulkarni', '14, Station Road', 'Nashik 422001'])).toEqual(['Meera Kulkarni\n14, Station Road\nNashik 422001']);
		expect(read(['1. Bring a photo of yourself taken this year', '2. Bring proof of your present address with you', '(iii) Fill in the short form at the desk'])).toEqual([
			'1. Bring a photo of yourself taken this year\n2. Bring proof of your present address with you\n(iii) Fill in the short form at the desk'
		]);
		// The next word would have fitted on the first line, so it was ended on purpose.
		expect(read(['Dear Sir or Madam,', 'I am writing to you about the notice that was put up', 'at the library on Monday of last week.'])).toEqual([
			'Dear Sir or Madam,\nI am writing to you about the notice that was put up at the library on Monday of last week.'
		]);
		expect(read(['Monday and all of Tuesday | 10 am | 8 pm', 'Saturday and Sunday too | 10 am | 5 pm'])).toEqual(['Monday and all of Tuesday 10 am 8 pm\nSaturday and Sunday too 10 am 5 pm']);
	});

	it('ends headings and centred lines, but lets a question run on after its number', () => {
		const text = ['City news of the whole week', '', 'The library reopened on Monday after four long months', 'of repairs and is open again until eight every evening'];
		expect(read(text)).toEqual(['City news of the whole week\nThe library reopened on Monday after four long months of repairs and is open again until eight every evening']);
		const news = ['The library reopened on Monday after four long months', 'of repairs and is open again until eight every evening', 'for all who live in the old town and in the new streets', '', 'Heavy rain closed the road to the old fort last night'];
		expect(read(news)[0]!.split('\n')).toEqual([news.slice(0, 3).join(' '), news[4]]);
		const notice = ['@100 All students of classes eight and nine', '@130 Saturday, 9 January, in the hall'];
		expect(read(notice)[0]!.split('\n')).toEqual(notice.map((line) => line.replace(/^\S+ /, '')));
		expect(read(['3. @60 Which part of the eye controls the light', '@60 that enters it every day?', '@60 a)Iris @300 b)Lens'])).toEqual(['3. Which part of the eye controls the light that enters it every day?\na)Iris b)Lens']);
	});

	it('keeps each line of a list in small letters', () => {
		for (const list of [['milk', 'bread and butter', 'eggs'], ['sunflower oil from the mill @400 145.00', 'groundnut oil in a tin @400 160.00', 'a bag of rice @400 650.00']])
			expect(read(list)[0]!.split('\n')).toHaveLength(3);
	});

	it('takes columns one after the other, and leaves out specks', () => {
		const column = (text: string, left: number): ReadBlock => ({ paragraphs: [paragraph([text], left)] });
		expect(readParagraphs([column('First column', 0), column('| ~ .', 0), column('Second column', 500)])).toEqual(['First column', 'Second column']);
		expect(readParagraphs([])).toEqual([]);
		expect(readParagraphs([{ paragraphs: [{ lines: [] }] }])).toEqual([]);
	});
});

describe('text from a picture', () => {
	const read = (...paragraphs: ReadBlock['paragraphs']) => readLines([{ paragraphs }]);

	it('keeps the lines of the page, with an empty one where there is more space', () => {
		const letter = ['Dear Madam,', '', 'the road to the old fort is closed. Buses', 'take the longer way.', '', 'Yours faithfully,', 'Anil Sharma'];
		expect(read(paragraph([...letter, '—']))).toBe(letter.join('\n'));
		expect(read(paragraph(['Only one line']))).toBe('Only one line');
	});

	it('puts one before the next column, unless the text goes on there', () => {
		const left = paragraph(['1. Which gas is it?', '(a) Oxygen']);
		expect(read(left, paragraph(['2. What is a volt?', '(a) Unit'], 400))).toBe('1. Which gas is it?\n(a) Oxygen\n\n2. What is a volt?\n(a) Unit');
		expect(read(paragraph(['Buses take the', 'longer way through']), paragraph(['the old market', 'and arrive late.'], 400))).toBe('Buses take the\nlonger way through\nthe old market\nand arrive late.');
	});

	it('measures from the last line of a question that was put together', () => {
		const whole = lineOf(paragraph(['3. Which part of the eye', '@30 controls the light?']).lines.flatMap(({ words }) => words));
		const answers = paragraph(['(a) Iris', '(b) Lens', '(c) Retina'], 30, 60).lines;
		expect(read({ lines: [whole, ...answers] })).toBe('3. Which part of the eye controls the light?\n(a) Iris\n(b) Lens\n(c) Retina');
	});
});

describe('reading a page', () => {
	const inside = (lines: Lines, isInside: (box: Words[number]['bbox']) => boolean) =>
		lines.flatMap(({ words }) => {
			const seen = words.filter(({ bbox }) => isInside(bbox));
			return seen.length ? [lineOf(seen)] : [];
		});
	/** An engine that sees these lines, or those in an area. `whole` is what it makes of the whole page: its parts. */
	async function see({ lines }: ReturnType<typeof paragraph>, whole: (mode: string, lines: Lines) => Lines[] = (_, lines) => [lines]) {
		const modes: string[] = [];
		const { text } = await readPage((mode, area) => {
			modes.push(area ? `${mode}*` : mode);
			const parts = area ? [inside(lines, ({ x0, x1, y0, y1 }) => x0 >= area.x0 && x1 <= area.x1 && y0 >= area.y0 && y1 <= area.y1)] : whole(mode, lines);
			return Promise.resolve({ text: '', confidence: 90, blocks: [{ paragraphs: parts.map((lines) => ({ lines })) }] });
		});
		return { modes: modes.join(' '), text };
	}
	const without = (lines: Lines, isLost: (text: string) => boolean) =>
		lines.flatMap(({ words }) => {
			const seen = words.filter(({ text }) => !isLost(text));
			return seen.length ? [lineOf(seen)] : [];
		});
	/** Cuts lines at these places, as the engine does where numbers or answers stand below each other. The last part comes first. */
	const torn = (...places: number[]) => (mode: string, lines: Lines) =>
		mode === '6' ? [lines] : [...places, Infinity].map((to, i) => inside(lines, ({ x0 }) => x0 >= (places[i - 1] ?? 0) && x0 < to)).reverse();
	const plain = (lines: string[]) => lines.filter(Boolean).join('\n').replace(/ (?:\||@\d+)(?= )|~\d+|^@\d+ /gm, '');
	const answers = ['(a) Oxygen @300 (b) Nitrogen @600 (c) Argon @900 (d) Helium', '(a) Volt @300 (b) Ampere @600 (c) Watt @900 (d) Ohm', '(a) Iris @300 (b) Lens @600 (c) Retina @900 (d) Cornea'];

	it('puts lines together that the engine tore apart, however it mixes them', async () => {
		const paper = Array.from({ length: 11 }, (_, i) => [`${i + 1}. @60 Which of these is right in question ${'abcdefghijk'[i]} here?`, answers[i % 3]!.replace('(a)', '@60 (a)')]).flat();
		expect(await see(paragraph(paper), torn(50, 550))).toEqual({ modes: '6 4', text: plain(paper) });
		const list = Array.from({ length: 12 }, (_, i) => `${i + 1}. @60 ${['Bring your card', 'Write with a pen', 'Check each page'][i % 3]}`);
		expect(await see(paragraph(list), torn(50))).toEqual({ modes: '6 4', text: plain(list) });
	});

	/** Lines of a second column beside those of a first one. */
	const beside = (one: string[], two: string[], x: number) =>
		Array.from({ length: Math.max(one.length, two.length) }, (_, i) => (two[i] ? `${one[i] ?? ''} @${x} ${two[i]!.replace(/@(\d+)/g, (_, own) => `@${Number(own) + x}`)}`.trim() : one[i]!));

	it('joins a line that the engine cut in two, even inside a word', async () => {
		const cut = (left: number, top: number) => [paragraph(['e whose boat had turned over'], left + 350, top), paragraph(['The river police rescued four peopl'], left, top), paragraph(['near the dam on Sunday.'], left, top + 30)].map(({ lines }) => lines);
		const seen = 'The river police rescued four people whose boat had turned over';
		expect((await see({ lines: cut(0, 0).flat() }, () => cut(0, 0))).text).toBe(`${seen}\nnear the dam on Sunday.`);
		// In a table, its other half isn't one more cell.
		const rows = ['Deposit @200 A small bridge near the old market was closed', '@200 last week.', '', 'Interest', '', '', 'Nominee @200 Volunteers planted nine hundred trees along the road', '@200 in May.'];
		const parts = [...cut(200, 90), paragraph(rows).lines];
		expect((await see({ lines: parts.flat() }, () => parts)).text.split('\n')).toEqual([
			'Deposit A small bridge near the old market was closed last week.',
			`Interest ${seen} near the dam on Sunday.`,
			'Nominee Volunteers planted nine hundred trees along the road in May.'
		]);
	});

	it('reads two columns below a short heading, with the numbers of the right one', async () => {
		const question = (n: number, text: string) => [`${n}. @60 ${text}`, '@60 (a) Oxygen @240 (b) Argon', '@60 (c) Neon @240 (d) Helium'];
		const left = [1, 2, 3].flatMap((n) => question(n, 'Which gas is it?'));
		const right = [4, 5, 6].flatMap((n) => question(n, 'What do we breathe?'));
		// Narrower than the gap between the columns, and starting where nothing else does. Or with something on both sides.
		for (const heading of ['@460 Class 8', '@400 Science Test paper', '@0 Class: 8 @400 Subject: Science', '@0 Name: Kavita Rani @840 Roll no. 28'])
			expect((await see(paragraph([heading, '', ...beside(left, right, 560)]), torn(50, 550, 610))).text).toBe(plain([heading, ...left, ...right]));
		// In sections, each part of the page is read by itself.
		const more = [7, 8].flatMap((n) => question(n, 'Which is a metal?'));
		const last = [9, 10].flatMap((n) => question(n, 'Which one floats?'));
		const sections = ['@450 Section A', '', ...beside(left, right, 560), '', '@0 Section B @400 Marks: 10 @700 Time: 1 hour', '', ...beside(more, last, 560)];
		expect(await see(paragraph(sections), torn(550))).toEqual({ modes: '6 4 6* 6* 6* 6*', text: plain(['Section A', ...left, ...right, 'Section B Marks: 10 Time: 1 hour', ...more, ...last]) });
		// With a printed line in a narrow gap, of which the engine makes this and that. And with an answer that got lost.
		const lost = right.map((line, i) => (i === 4 ? line.replace('@60 (a) Oxygen', '') : line));
		const ruled = beside(left, lost.map((line) => `@0 ${line}`), 380).map((line, i) => line.replace(' @380 ', i === 3 ? ' @345 _____~10 @380 ' : ' @355 |~40 @380 '));
		expect((await see(paragraph(ruled), torn(370))).text.replace(/ ?[|_]+ ?/g, '')).toBe(plain([...left, ...lost.map((line) => line.trim())]));
	});

	it('knows the marks for each question from the numbers of a column', async () => {
		for (const [mark, down] of [['(N)', 0], ['[N]', 1], ['(N marks)', 1]] as const) {
			const marked = (from: number) => [2, 2, 3].flatMap((marks, i) => [`(${from + i}) @60 Which gas is it? @330 ${mark.replace('N', String(marks))}`, '@60 (a) Oxygen @200 (b) Argon', '@60 (c) Neon @200 (d) Helium']);
			expect(await see(paragraph(marked(1)))).toEqual({ modes: '6 4', text: plain(marked(1)) });
			// The second column is level with the first one, or starts a line lower.
			const both = beside(marked(1), [...Array.from({ length: down }, () => ''), ...marked(4)], 500);
			expect(await see(paragraph(both))).toEqual({ modes: '6 4 6* 6*', text: plain([...marked(1), ...marked(4)]) });
		}
		const long = ['5. @60 A train leaves Jaipur at 6:40 in the morning @560 (3)', '@60 and reaches Delhi at 11:10. How long does the journey take if it stops', '@60 (a) 4 hours @300 (b) 5 hours'];
		expect((await see(paragraph(long))).text).toBe('5. A train leaves Jaipur at 6:40 in the morning and reaches Delhi at 11:10. How long does the journey take if it stops (3)\n(a) 4 hours (b) 5 hours');
	});

	it('reads papers of any kind in order, and nothing twice', async () => {
		let seed = 7;
		const random = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
		for (let i = 0; i < 150; i++) {
			const [per, columns, count, gap, hang] = [[1, 2, 4][random(3)]!, 1 + random(2), 4 + random(5), 40 + random(60), 50 + random(30)];
			const width = 40 + per * 130;
			let n = 0;
			const column = () => Array.from({ length: count }, () => [`${++n}. @${hang} ${['Which gas is it?', 'What is a volt?', 'Who was first?'][random(3)]}`, ...Array.from({ length: 4 / per }, (_, row) => Array.from({ length: per }, (_, k) => `@${hang + k * 130} (${'abcd'[row * per + k]}) word${random(99)}`).join(' '))]).flat();
			const texts = Array.from({ length: columns }, column);
			const parts = texts.map((lines, c) => paragraph(lines, c * (hang + width + gap), c * random(25)).lines);
			const page = parts.flat().sort((a, b) => a.bbox.y0 - b.bbox.y0);
			const places = [hang - 10, hang + 125, hang + width + gap / 2, hang + width + gap + hang - 10].filter(() => random(2));
			const { text } = await see({ lines: page }, (mode, lines) => torn(...places)(mode, mode === '4' ? without(lines, (text) => /^\d+\.$/.test(text) && !!random(2)) : lines));
			expect(text, `paper ${i}`).toBe(plain(texts.flat()));
		}
	});

	it('finds the numbers of a list that only the plain reading has, and leaves out scraps of the weaker one', async () => {
		const points = ['Name of applicant', 'Father or husband', 'Date of birth', 'House and street', 'Village or town', 'District and state', 'Mobile number', 'Signature'];
		// It isn't sure of the 4, but it looks like a number of the list.
		const list = points.map((point, i) => `${i + 1}.${i === 3 ? '~30' : ''} ${point}`);
		const seen = { modes: '6 4', text: plain(list) };
		expect(await see(paragraph(list), (mode, lines) => [mode === '4' ? without(lines, (text) => /^\d/.test(text)) : lines])).toEqual(seen);
		// Often the dot is all that stays of a number. And a line of its own goes to its place.
		const dots = await readPage((mode) => Promise.resolve({ confidence: 90, blocks: [{ paragraphs: [paragraph(mode === '4' ? list.map((line, i) => (i === 5 ? '' : line.replace(/^\d/, ''))) : list)] }] }));
		expect(dots.text).toBe(seen.text);
		// Something that only one reading has, and isn't sure of.
		const scraps = list.map((line, i) => (i === 3 ? `${line} | 1~58` : line));
		expect(await see(paragraph(scraps), (mode, lines) => [mode === '4' ? without(lines, (text) => text === '1') : without(lines, (text) => text === 'applicant')])).toEqual(seen);
	});

	it('uses only what is inside a column when it is read again, and the first reading where that has nothing', async () => {
		const columns = [1, 2, 3].flatMap((n) => [`${n}. @60 Which gas is it? @500 ${n + 3}. @560 What is a volt?`, '@60 (a) Oxygen @240 (b) Argon~40 @560 (a) Unit @740 (b) Metal']);
		const text = ['Test', ...[0, 1].flatMap((side) => [1, 2, 3].flatMap((n) => (side ? [`${n + 3}. What is a volt?`, '(a) Unit (b) Metal'] : [`${n}. Which gas is it?`, '(a) Oxygen (b) Argon'])))].join('\n');
		const { lines } = paragraph(columns, 0, 22);
		const all = [...paragraph(['@480 Test']).lines, ...lines];
		for (const again of [all, []]) {
			const { text: found } = await readPage((_, area) => {
				// It also reads letters that only reach into the area: the heading is just above.
				const seen = area ? inside(again, ({ x0, x1, y0, y1 }) => x1 > area.x0 && x0 < area.x1 && y1 > area.y0 && y0 < area.y1) : all;
				return Promise.resolve({ text: '', confidence: 90, blocks: [{ paragraphs: [{ lines: seen }] }] });
			});
			expect(found).toBe(text);
		}
	});

	it('reads a sheet that lay askew, and leaves its words where they are', async () => {
		const question = (n: number) => [`${n}. @60 Which of these gases is it?`, '@60 (a) Oxygen @260 (b) Argon'];
		const paper = beside([1, 2, 3, 4].flatMap(question), [5, 6, 7, 8].flatMap(question), 600);
		const bill = ['Basmati rice @900 50.00', 'Wheat flour @900 40.00', 'Sunflower oil @900 145.00', 'Tea @900 90.00', 'Washed oats @900 45.00'];
		// Only the last few rows are wide enough to show it.
		const mixed = [...['Argon', 'Neon', 'Radon', 'Xenon', 'Ozone', 'Steam'].map((gas) => `(a) Oxygen @250 (b) ${gas}`), ...bill.slice(0, 4)];
		for (const [lines, text] of [[paper, plain([1, 2, 3, 4, 5, 6, 7, 8].flatMap(question))], [bill, plain(bill)], [mixed, plain(mixed)]] as const)
			for (const tilt of [0.035, -0.02]) {
				const askew = paragraph(lines as string[]).lines.map((line) => lineOf(line.words.map((word) => {
					const [x, y] = [(word.bbox.x0 + word.bbox.x1) / 2, (word.bbox.y0 + word.bbox.y1) / 2 + 100];
					const [left, top] = [x - tilt * y - (word.bbox.x1 - word.bbox.x0) / 2, y + tilt * x - 10];
					return { ...word, bbox: { x0: left, x1: left + word.bbox.x1 - word.bbox.x0, y0: top, y1: top + 20 } };
				})));
				const page = await readPage((_, area) => Promise.resolve({ confidence: 90, blocks: [{ paragraphs: [{ lines: area ? inside(askew, ({ x0, x1, y0, y1 }) => x0 >= area.x0 && x1 <= area.x1 && y0 >= area.y0 && y1 <= area.y1) : askew }] }] }), () => false);
				expect(page.text).toBe(text);
				const places = new Map(askew.flatMap(({ words }) => words.map((word) => [word.bbox, word.text])));
				for (const { text, place } of page.blocks.flatMap(({ paragraphs }) => paragraphs.flatMap(({ lines }) => lines.flatMap(({ words }) => words)))) expect(places.get(place!)).toBe(text);
			}
	});

	it('reads once when that has all that is printed, and still puts columns in order', async () => {
		const [left, right] = [[1, 2, 3], [4, 5, 6]].map((side) => side.flatMap((n) => [`${n}. Which gas is it?`, '(a) Oxygen']));
		const { lines } = paragraph(beside(left!, right!, 400));
		const modes: string[] = [];
		const { text } = await readPage((mode) => {
			modes.push(mode);
			return Promise.resolve({ confidence: 90, blocks: [{ paragraphs: [{ lines }] }] });
		}, (words) => words.length === lines.flatMap(({ words }) => words).length);
		expect({ modes, text }).toEqual({ modes: ['6'], text: [...left!, ...right!].join('\n') });
	});

	it('knows that a reading has all when its sure words cover the ink', () => {
		const [width, height] = [200, 100];
		type Ink = [x0: number, y0: number, x1: number, y1: number];
		const page = (...boxes: Ink[]) => {
			const data = new Uint8ClampedArray(width * height * 4).fill(255);
			for (const [x0, y0, x1, y1] of boxes) for (let y = y0; y < y1; y++) data.fill(20, (y * width + x0) * 4, (y * width + x1) * 4);
			return { data, width, height };
		};
		const words = paragraph(['Name Asha']).lines[0]!.words;
		const [name, asha]: [Ink, Ink] = [[2, 2, 38, 18], [52, 2, 88, 18]];
		expect(isWhole(words, page(name, asha))).toBe(true);
		// A word below that it missed, a border, a word it isn't sure of, an empty page, and one that's dark.
		expect(isWhole(words, page(name, asha, [2, 60, 40, 76]))).toBe(false);
		expect(isWhole(words, page(name, asha, [0, 40, 200, 42]))).toBe(false);
		expect(isWhole([words[0]!, { ...words[1]!, confidence: 40 }], page(name, asha))).toBe(false);
		expect(isWhole([], page())).toBe(false);
		expect(isWhole(words, page([0, 0, 200, 100]))).toBe(false);
	});

	it('takes the reading of a word that is surer, but never one with less in it', async () => {
		const seen = (first: string, second: string) => (mode: string) => [paragraph([mode === '4' ? first : second]).lines];
		for (const [first, second, text] of [
			['The value~30 is~90 l0~20', 'The~20 value~80 is~40 10~75', 'The value is 10'],
			['Thevalue~96 of', 'The~90 value~80 of', 'The value of'],
			['@20 50~0', '¢)50~45', '¢)50'],
			['(B)15~45', '@30 15', '(B)15'],
			['@30 RISE~90 SCHOOL', 'SUNRISE~80 SCHOOL', 'SUNRISE SCHOOL'],
			['© @40 Zinc', '(C)~60 @40 Zinc', '(C) Zinc'],
			// The colon gets lost easily, but the engine doesn't invent one.
			['10:44~55 @60 1045~70', '1044 @60 10:45~65', '10:44 10:45'],
			['17.4.1~61', '17.41', '17.4.1'],
			['Date 12/~93 12/2026', 'Date 12/12/2026', 'Date 12/12/2026'],
			// A bar is a border, unless a small word follows it right there.
			['|~87 am here @300 |~87 @320 Tea', 'I~46 am here @320 Tea', 'I am here | Tea']
		] as const)
			expect((await see(paragraph([]), seen(first, second))).text).toBe(text);
		// The box of a word can reach into the next line. The words of both lines stay where they are.
		const tall = (mode: string, lines: Lines) => [mode === '4' ? lines : lines.map((line, i) => (i ? line : lineOf(line.words.map((word, k) => (k ? word : { ...word, bbox: { ...word.bbox, y1: 44 }, confidence: 99 })))))];
		expect((await see(paragraph(['What is the unit of', 'length?~90']), tall)).text).toBe('What is the unit of\nlength?');
	});

	it('keeps signs that stand by themselves, and leaves out what is made of borders', async () => {
		const code = ['for (const item of items) {', '@20 sum += item', '}'];
		const found = await readPage((mode) => Promise.resolve({ text: '', confidence: 90, blocks: [{ paragraphs: [paragraph(mode === '4' ? code.slice(0, 2) : [...code, '|', '_~70', '{~40'])] }] }));
		expect(readLines(found.blocks!)).toBe('for (const item of items) {\nsum += item\n}');
		expect(readParagraphs(found.blocks!).join('\n')).toMatch(/item\n}$/);
	});

	it('keeps a table that the plain reading loses, and takes the plain one where there is nothing else', async () => {
		const prices = ['Item | Qty | Amount', 'Notebook | 5 | 200', 'Pencil box | 2 | 150', 'Geometry set | 1 | 120', 'Total | 470'];
		for (const lost of ['4', '6']) expect(await see(paragraph(prices), (mode, lines) => (mode === lost ? [] : [lines]))).toEqual({ modes: '6 4', text: plain(prices) });
		expect(await see(paragraph([]))).toEqual({ modes: '6 4', text: '' });
	});

	it('keeps labels with their values, and rows of a table in one piece', async () => {
		const form = ['1. Name of the applicant in capital letters | Kavita Rani', '2. Name of father or husband | Ramesh Chand', '3. Full address with house number | 221 Gandhi Nagar near Old Bus Stand', '4. Why do you need this certificate? | For my admission to the college', '5. How long have you lived here? | For more than twelve years now', '6. Do you have a gas connection? | Yes'];
		// Small letters don't mean that a line goes on when all lines start with them.
		const goods = ['sunflower oil @200 2 kg @300 145.00', 'groundnut oil @200 1 kg @300 160.00', 'mustard oil @200 5 kg @300 650.00', 'washing powder @200 1 kg @300 240.00', 'turmeric powder @200 3 kg @300 280.00', 'black pepper @200 1 kg @300 90.00', 'wheat flour @200 5 kg @300 210.00'];
		const bags = ['sunflower oil @200 tin', 'groundnut oil @200 small bottle', 'mustard oil @200 tin', 'turmeric powder @200 paper bag', 'washing powder @200 big paper bag'];
		// The heading of a column is no part of the cell below it, and nor is a line that follows after a gap.
		const duties = ['Duty @300 Who', 'open the gate @300 guard', 'water the plants @300 gardener', '', 'as agreed in the last meeting'];
		for (const lines of [form, goods, bags, duties]) expect(await see(paragraph(lines))).toEqual({ modes: '6 4', text: plain(lines) });
	});

	it('reads cells and answers as a whole when they take more than one line', async () => {
		const duties = ['Duty | Who does it', '', 'Open the main gate at seven | The guard of the night shift', 'and switch on the lights | hands over the keys', '', 'Water all the plants daily | The gardener or his helper', '', 'Check the pump in the evening | The guard of the day shift', 'and note down the reading | signs in the register'];
		expect((await see(paragraph(duties))).text.split('\n')).toEqual([
			'Duty Who does it',
			'Open the main gate at seven and switch on the lights The guard of the night shift hands over the keys',
			'Water all the plants daily The gardener or his helper',
			'Check the pump in the evening and note down the reading The guard of the day shift signs in the register'
		]);
		const vitamins = ['1. @60 Which do we get from the light of the Sun in summer?', '@60 (a) Vitamin @190 (b) Vitamin @320 (c) @450 (d) Vitamin', '@60 A @190 B @280 —~20 @320 Calcium @450 D'];
		expect((await see(paragraph(['3. @60 Which one is the longest river of @480 (2)', '@60 India?', '4. @60 Which is the highest hill?']))).text).toBe('3. Which one is the longest river of India? (2)\n4. Which is the highest hill?');
		expect((await see(paragraph(vitamins))).text).toBe('1. Which do we get from the light of the Sun in summer?\n(a) Vitamin A (b) Vitamin B (c) Calcium (d) Vitamin D');
	});

	/** A table: lines of a cell are divided by a slash, and stand at the top, in the middle or at the bottom of their row. */
	function table(rows: string[][], [align, level]: [align: 0 | 0.5 | 1, level: 0 | 0.5 | 1] = [0.5, 0.5], [left, top] = [0, 0]): { lines: Lines } {
		let y = top;
		return { lines: rows.flatMap((row) => {
			const cells = row.map((cell) => cell.split(' / '));
			const most = Math.max(...cells.map((lines) => lines.length));
			const lines = cells.flatMap((cell, i) => cell.flatMap((text, n) => paragraph([text], left + i * 260 + align * (200 - 10 * text.length), y + (level * (most - cell.length) + n) * 30).lines));
			y += most * 30 + 30;
			return lines;
		}) };
	}
	const across = (rows: string[][]) => rows.map((row) => row.filter(Boolean).join(' ').replaceAll(' /', '')).join('\n');

	it('reads a table across, however its cells are aligned', async () => {
		const days = [['Day', '9:00', '10:00', '11:00', '12:00'], ['Monday', 'Maths', 'Science', 'Hindi', 'Sports'], ['Tuesday', 'English', 'Maths', 'History', 'Music'], ['Wednesday', 'Science', 'Hindi', 'Maths', 'Drawing'], ['Thursday', '', 'English', 'Science', 'Library']];
		const duties = [['Days of / the week', 'Subject', 'Room'], ['Monday', 'Social / Studies', '12'], ['Tuesday', 'Maths', 'Second / floor'], ['Friday', 'Read each / question / twice', '9'], ['Saturday', 'Sunflower / oil', '4']];
		for (const rows of [days, duties]) for (const align of [0, 0.5, 1] as const) for (const level of [0, 0.5, 1] as const)
			expect(await see(table(rows, [align, level]))).toEqual({ modes: '6 4', text: across(rows) });
	});

	it('keeps the rows of a group apart when one cell stands beside all of them', async () => {
		const marks = ['Section A @200 Asha @400 56 @500 78', '@200 Ravi @400 45 @500 67', '@200 Meena @400 77 @500 88', '', 'Section B @200 Imran @400 34 @500 41', '@200 Farah @400 59 @500 63', '@200 Kabir @400 72 @500 90', '', 'Section C @200 Zoya @400 81 @500 47'];
		expect(await see(paragraph(marks))).toEqual({ modes: '6 4', text: plain(marks) });
		// The label halfway beside its rows, and not above all of them.
		const halfway = [[0, 'A'], [120, 'B'], [240, 'C'], [360, 'D']].flatMap(([top, group]) => [...paragraph([`Section ${group}`], 0, Number(top) + 15).lines, ...paragraph(['@200 Asha @400 56 @500 78', '@200 Ravi @400 45 @500 67'], 0, Number(top)).lines]);
		expect((await see({ lines: halfway })).text).toMatch(/^Asha 56 78\nSection A\nRavi 45 67\nAsha/);
	});

	it('reads a text beside a table by itself, on either side', async () => {
		const text = ['Farmers near the river expect a good', 'harvest this year. They planted it', 'earlier than usual, and the canals', 'had enough water all summer.'];
		const goods = [['Item', 'Price'], ['Milk / powder', '40.00'], ['Tea', '90.00'], ['Wheat / flour', '55.00'], ['Salt', '20.00']];
		for (const isLeft of [true, false]) {
			const { modes, text: found } = await see({ lines: [...paragraph(text, isLeft ? 0 : 600, 7).lines, ...table(goods, [0.5, 0.5], [isLeft ? 500 : 0, 0]).lines] });
			expect({ modes, found }).toEqual({ modes: '6 4 6* 6*', found: (isLeft ? [...text, across(goods)] : [across(goods), ...text]).join('\n') });
		}
	});

	it('ends columns where the next section of a paper starts, but not for a shorter column', async () => {
		const first: [string[], string[]] = [['1. She goes to school.', '2. They were late.', '3. I have a dog.'], ['4. He runs fast.', '5. We are happy.', '6. It often rains.']];
		const read = async (...lines: string[]) => (await see(paragraph(lines))).text.split('\n');
		for (const [seven, eight] of [['7.', '8.'], ['1.', '2.']]) {
			const next = ['Section B: Write a short answer', `${seven} Who is your favourite writer?`, `${eight} Describe your village.`];
			expect(await read(...beside(...first, 400), '', ...next)).toEqual([...first.flat(), ...next]);
		}
		const second: [string[], string[]] = [['7. Name a river.', '8. Name a planet.'], ['9. Name a metal.', '10. Name a gas.']];
		expect(await read(...beside(...first, 400), '', 'Section B', ...beside(...second, 400))).toEqual([...first.flat(), 'Section B', ...second.flat()]);
		// Marks and misread letters of answers can look like the next number.
		const answers = (n: number) => [`(${n}) Which gas is it?`, `@40 (a) Oxygen @170 (${n % 4}) Argon`];
		const long = [[1, 2, 3, 4, 5], [6, 7, 8]].map((side) => side.flatMap(answers)) as [string[], string[]];
		expect(await read(...beside(...long, 420))).toEqual(long.flat().map((line) => line.replaceAll(/@\d+ /g, '')));
		// One question beside others is a column, too.
		const [three, one] = [['1. Which metal is it?', '@30 (a) Iron', '2. Which acid is it?', '@30 (a) Lactic'], ['3. Which gas is it?', '@30 (a) Argon']];
		expect(await read(...beside(three!, one!, 400))).toEqual([...three!, ...one!].map((line) => line.replace('@30 ', '')));
	});

	it('ends columns where a table starts, above or below them', async () => {
		const question = (n: number) => [`${n}. Which gas is it?`, '@30 (a) Oxygen @190 (b) Argon'];
		const [left, right] = [[1, 2, 3], [4, 5, 6]].map((side) => side.flatMap(question)) as [string[], string[]];
		const paper = beside(left, right, 420);
		const read = [...left, ...right].map((line) => line.replaceAll(/@\d+ /g, ''));
		const goods = [['Item', 'Qty', 'Price'], ['Tea', '2', '90.00'], ['Milk powder', '1', '45.50'], ['Salt', '3', '20.00']];
		// One is as wide as both columns, and one ends within the left one, after some space.
		const [wide, small] = [(top: number) => table(goods, [0.5, 0.5], [40, top]).lines, (top: number) => paragraph(['@15 Item @150 Qty @230 Price', '@15 Tea @150 2 @230 90.00', '@15 Salt @150 3 @230 20.00'], 0, top).lines];
		const smallRead = 'Item Qty Price\nTea 2 90.00\nSalt 3 20.00';
		expect((await see({ lines: [...paragraph(paper).lines, ...wide(210)] })).text).toBe([...read, across(goods)].join('\n'));
		expect((await see({ lines: [...wide(0), ...paragraph(paper, 0, 270).lines] })).text).toBe([across(goods), ...read].join('\n'));
		expect((await see({ lines: [...paragraph(paper).lines, ...small(230)] })).text).toBe([...read, smallRead].join('\n'));
	});

	it('takes justified text for columns, and pairs of short paragraphs for a table', async () => {
		const left = ['The river rose by two metres in the', 'night and reached the bridge.', '', 'Volunteers took bags of sand to the', 'market and closed the low road.', '', 'Schools near the bank stayed shut on', 'Monday, and buses went around.'];
		const right = ['By noon the rain had stopped and the', 'first shops opened their doors.', '', 'Engineers will look at the bridge at', 'dawn before any lorry crosses it.', '', 'The mayor thanked everyone who worked', 'through the night without rest.'];
		// Justified: full lines all end at the same place.
		const stretch = (lines: string[]) => paragraph(lines).lines.map(({ words }) => lineOf(words.map((word, i) => ({ ...word, bbox: { ...word.bbox, ...(words.at(-1)!.text.endsWith('.') ? {} : { x0: word.bbox.x0 + (i * (380 - words.at(-1)!.bbox.x1)) / (words.length - 1), x1: word.bbox.x1 + (i * (380 - words.at(-1)!.bbox.x1)) / (words.length - 1) }) } }))));
		const move = (lines: Lines) => lines.map(({ words }) => lineOf(words.map((word) => ({ ...word, bbox: { ...word.bbox, x0: word.bbox.x0 + 450, x1: word.bbox.x1 + 450 } }))));
		const full = (lines: string[]) => lines.filter(Boolean).join('\n');
		expect((await see({ lines: [...stretch(left), ...move(stretch(right))] })).text).toBe(`${full(left)}\n${full(right)}`);
		const pairs = await see({ lines: [...paragraph(left).lines, ...move(paragraph(right).lines)] });
		expect(pairs.text.split('\n')[0]).toBe([left[0], left[1], right[0], right[1]].join(' '));
	});

	it('knows columns without numbers by lines that are not level, and by text that goes on in both', async () => {
		const left = ['The library reopened on Monday', 'after four months of repairs.', 'Visitors will find new books', 'at the desk near the entrance.', 'It stays open until eight in', 'the evening on all weekdays.'];
		const right = ['Buses to the old town leave', 'from the new stand this week.', 'The road is closed for work', 'on the bridge over the river.'];
		const both = [...left, ...right].join('\n');
		// The second one is shorter and starts more than half a line lower.
		const lower = (one: string[], two: string[]) => [paragraph(one).lines, paragraph(two, 500, 14).lines] as const;
		const [one, two] = lower(left, right);
		expect(await see({ lines: [...one, ...two].sort((a, b) => a.bbox.y0 - b.bbox.y0) })).toEqual({ modes: '6 4 6* 6*', text: both });
		// The engine can take two such lines for one. What is in them looks like a table here.
		const [open, leave] = lower(['Open on all weekdays', 'Closed on Sundays', 'Free for children', 'Ask at the desk'], ['Buses leave at nine', 'Trains leave at ten', 'Taxis wait outside', 'Parking costs nothing']);
		expect((await see({ lines: open.map(({ words }, i) => lineOf([...words, ...leave[i]!.words])) })).modes).toBe('6 4 6* 6*');
		// Two long paragraphs in each, and all four start level with their neighbour.
		const long = (first: string) => [first, 'and goes on in the next line', 'and in the one after that too', 'with more words of the story', 'until it ends.'];
		const story = [...long('This paragraph starts here'), ...long('Another one starts up here')];
		const letter = [...long('In this column is a letter'), ...long('It was written long ago by')];
		expect(await see(paragraph(beside(story, letter, 500)))).toEqual({ modes: '6 4 6* 6*', text: [...story, ...letter].join('\n') });
		// Three of them, and the last one is short.
		const three = beside(beside(story, letter, 320), ['Then the river rose in June', 'and closed the road for good.'], 640);
		expect((await see(paragraph(three))).text).toBe([...story, ...letter, 'Then the river rose in June', 'and closed the road for good.'].join('\n'));
		const news = ['Library opens again', ...long('The library opened on Monday'), ...long('Heavy rain closed the road')];
		const short = ['Team wins at last', 'The school team won by two.'];
		expect((await see(paragraph(beside(news, short, 320)))).text).toBe([...news, ...short].join('\n'));
		// Numbers that go on across show that it isn't columns, even if the right side is lower.
		const across = [[1, 3, 5], [2, 4, 6]].map((side, i) => paragraph(side.map((n) => `${n}. Find the sum`), i * 500, i * 15).lines);
		expect((await see({ lines: across.flat().sort((a, b) => a.bbox.y0 - b.bbox.y0) })).text).toBe([1, 2, 3, 4, 5, 6].map((n) => `${n}. Find the sum`).join('\n'));
		// A list beside a text, each with lines of its own.
		const skills = ['Skills', 'Typing', 'Accounts', 'Hindi', 'English', 'Drawing'];
		const work = ['Work', 'I kept the accounts of a shop', 'for four years and wrote all', 'its letters. Before that I', 'was a helper at the post', 'office in the old town.'];
		const resume = [...paragraph(skills).lines, ...paragraph(work, 500, 15).lines].sort((a, b) => a.bbox.y0 - b.bbox.y0);
		expect((await see({ lines: resume })).text).toBe([...skills, ...work].join('\n'));
	});
});

describe('misread numbers', () => {
	const right = (numbers: string) => rightNumbers(numbers.split(' ')).join(' | ');

	it('puts one right when the numbers beside it prove it', () => {
		for (const [read, text] of [
			['Q4. (a) (b) (¢) (d) Qs. (a) (B) (c) Q6.', 'Q4. | (a) | (b) | (c) | (d) | Q5. | (a) | (B) | (c) | Q6.'],
			['i) if) iii) iv) 7. 3. 9. ii)', 'i) | ii) | iii) | iv) | 7. | 8. | 9. | ii)'],
			// Together with the answer, and in a row.
			['1. @9 ®)15 (c) @75 2. (@)A (b)', '1. | (a) 9 | (b) 15 | (c) | (d) 75 | 2. | (a) A | (b)'],
			['A) B) ©)21 D) (A) (8) (C) D)', 'A) | B) | C) 21 | D) | (A) | (B) | (C) | D)'],
			['(6) (A) (B) @) (A) (B) ®) ©) (10)', '(6) | (A) | (B) | (7) | (A) | (B) | (8) | (9) | (10)'],
			['(3) @) (5) (i) (i) (iif) (iv)', '(3) | (4) | (5) | (i) | (ii) | (iii) | (iv)'],
			['(A) (8) C) D)', '(A) | (B) | C) | D)']
		] as const)
			expect.soft(right(read), read).toBe(text);
	});

	it('leaves it as it is otherwise, with the text beside it', () => {
		for (const same of ['(¢) (¢)', '(a) (b) (d)', '1. 1. 2.', '3. 1. 2.', 'Qs. Qs.', '(a) @20 (b) ©50 (c) ©70', '(b) (9)21 (d)', '(3) @) (4)', '(6) @) (7)', '(c) @iv)o'])
			expect.soft(right(same), same).toBe(same.replaceAll(' ', ' | '));
	});
});
