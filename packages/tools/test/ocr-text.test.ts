import { describe, expect, it } from 'vitest';
import { readPage, readParagraphs, type ReadBlock } from '../src/lib/ocr-text';

type Words = ReadBlock['paragraphs'][number]['lines'][number]['words'];
const lineOf = (words: Words) => ({ text: `${words.map((w) => w.text).join(' ')}\n`, bbox: { x0: words[0]!.bbox.x0, x1: words.at(-1)!.bbox.x1, y0: words[0]!.bbox.y0, y1: words[0]!.bbox.y1 }, words });

/**
 * Lines of a paragraph as the OCR engine gives them. Each letter is 10 wide and a line 20 high. A | goes to the next
 * column, and word~40 is one the engine is only 40% sure of.
 */
function paragraph(lines: string[], left = 0, top = 0): ReadBlock['paragraphs'][number] {
	return {
		lines: lines.flatMap((line, row) => {
			let x = left;
			const words = line.split(' ').flatMap((part) => {
				if (part === '|') {
					x = Math.ceil((x + 50) / 500) * 500;
					return [];
				}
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

	it('takes columns one after the other, and leaves out specks', () => {
		const column = (text: string, left: number): ReadBlock => ({ paragraphs: [paragraph([text], left)] });
		expect(readParagraphs([column('First column', 0), column('| ~ .', 0), column('Second column', 500)])).toEqual(['First column', 'Second column']);
		expect(readParagraphs([])).toEqual([]);
		expect(readParagraphs([{ paragraphs: [{ lines: [] }] }])).toEqual([]);
	});
});

describe('reading a page', () => {
	/** An engine that sees these lines, or those in an area. `lost` are words it doesn't find in the whole page. */
	async function see(page: ReturnType<typeof paragraph>, lost: (mode: string, text: string) => boolean = () => false) {
		const modes: string[] = [];
		const { text } = await readPage((mode, area) => {
			modes.push(area ? `${mode}*` : mode);
			const lines = page.lines.flatMap(({ words }) => {
				const seen = words.filter(({ text, bbox }) => (area ? bbox.x0 >= area.x0 && bbox.x1 <= area.x1 && bbox.y0 >= area.y0 && bbox.y1 <= area.y1 : !lost(mode, text)));
				return seen.length ? [lineOf(seen)] : [];
			});
			return Promise.resolve({ text: '', confidence: 90, blocks: [{ paragraphs: [{ lines }] }] });
		});
		return { modes: modes.join(' '), text };
	}
	const plain = (lines: string[]) => lines.join('\n').replaceAll(' |', '').replace(/~\d+/g, '');

	it('finds the numbers of a list that only the plain reading has, and leaves out what it made of a border', async () => {
		const points = ['Name of applicant', 'Father or husband', 'Date of birth', 'House and street', 'Village or town', 'District and state', 'Mobile number', 'Signature'];
		const list = points.map((point, i) => `${i + 1}. ${point}${i === 3 ? ' | 1~58' : ''}`);
		expect(await see(paragraph(list), (mode, text) => mode === '4' && /^\d/.test(text))).toEqual({ modes: '4 6', text: plain(list).replace('street 1', 'street') });
		// Often the dot is all that stays of a number. And a line of its own goes to its place.
		const dots = await readPage((mode) => Promise.resolve({ text: '', confidence: 90, blocks: [{ paragraphs: [paragraph(mode === '4' ? list.map((line, i) => (i === 5 ? '' : line.replace(/^\d/, '').replace(' | 1~58', ''))) : list)] }] }));
		expect(dots.text).toBe(plain(list).replace('street 1', 'street'));
	});

	it('keeps a table that the plain reading loses, and takes the plain one where there is nothing else', async () => {
		const prices = ['Item | Qty | Amount', 'Notebook | 5 | 200', 'Pencil box | 2 | 150', 'Geometry set | 1 | 120', 'Total | 470'];
		expect(await see(paragraph(prices), (mode) => mode === '6')).toEqual({ modes: '4 6', text: plain(prices) });
		expect(await see(paragraph(prices), (mode) => mode === '4')).toEqual({ modes: '4 6', text: plain(prices) });
		expect(await see(paragraph([]))).toEqual({ modes: '4 6', text: '' });
	});

	it('keeps labels with their values, and rows of a table in one piece', async () => {
		const form = ['1. Name of the applicant in capital letters | Kavita Rani', '2. Name of father or husband | Ramesh Chand', '3. Full address with house number | 221 Gandhi Nagar near Old Bus Stand', '4. Why do you need this certificate? | For my admission to the college', '5. How long have you lived here? | For more than twelve years now', '6. Do you have a gas connection? | Yes'];
		const words = ['Duty | Who does it', 'Open the main gate at seven | The guard of the night shift', 'and switch on the lights | hands over the keys', 'Water all the plants daily | The gardener or his helper', 'Check the pump in the evening | The guard of the day shift', 'and note down the reading | signs in the register'];
		const answers = ['1. Which gas do green plants take in from the air?', '(a) Oxygen | (b) Carbon dioxide', '(c) Nitrogen | (d) Hydrogen', '2. What is the unit of electric current?', '(a) Volt | (b) Ampere', '(c) Watt | (d) Ohm'];
		for (const lines of [form, words, answers]) expect(await see(paragraph(lines))).toEqual({ modes: '4 6', text: plain(lines) });
	});

	it('reads columns one after the other, with the numbers the whole page lacks', async () => {
		const heading = 'QUESTION PAPER IN SCIENCE FOR THE YEARLY EXAMINATION OF CLASS TEN';
		const left = ['1. Which gas do green plants take in?', '(a) Oxygen', '(b) Carbon dioxide', '2. What is the unit of current?', '(a) Volt', '(b) Ampere', '3. Which planet is closest to us?', '(a) Venus'];
		const right = ['4. Water boils at what temperature?', '(a) 50 degrees', '(b) 100 degrees', '5. Which part of the eye is black?', '(a) Pupil', '(b) Lens', '6. Which metal is liquid at home?', '(a) Mercury'];
		const across = [heading, ...left.map((line, i) => `${line} | ${right[i]}`)];
		expect(await see(paragraph(across), (mode, text) => /^[1-6]\.$/.test(text))).toEqual({ modes: '4 6* 6* 6', text: [heading, ...left, ...right].join('\n') });
		// Questions of one line each look like a table, but their numbers go on in the second column.
		const [first, second] = [left, right].map((side) => side.filter((line) => /^\d/.test(line)));
		expect(await see(paragraph(first!.map((line, i) => `${line} | ${second![i]}`)))).toEqual({ modes: '4 6* 6* 6', text: [...first!, ...second!].join('\n') });
	});

	it('knows columns by lines that are not level, and by text that goes on in both', async () => {
		const left = ['The library reopened on Monday', 'after four months of repairs.', 'Visitors will find new books', 'at the desk near the entrance.', 'It stays open until eight in', 'the evening on all weekdays.'];
		const right = ['Buses to the old town leave', 'from the new stand this week.', 'The road is closed for work', 'on the bridge over the river.'];
		const both = [...left, ...right].join('\n');
		// The second one is shorter and starts more than half a line lower.
		const lower = (one: string[], two: string[]) => [paragraph(one).lines, paragraph(two, 500, 14).lines] as const;
		const [one, two] = lower(left, right);
		expect(await see({ lines: [...one, ...two].sort((a, b) => a.bbox.y0 - b.bbox.y0) })).toEqual({ modes: '4 6* 6* 6', text: both });
		// The engine can take two such lines for one. What is in them looks like a table here.
		const [open, leave] = lower(['Open on all weekdays', 'Closed on Sundays', 'Free for children', 'Ask at the desk'], ['Buses leave at nine', 'Trains leave at ten', 'Taxis wait outside', 'Parking costs nothing']);
		expect((await see({ lines: open.map(({ words }, i) => lineOf([...words, ...leave[i]!.words])) })).modes).toBe('4 6* 6* 6');
		// Two long paragraphs in each, and all four start level with their neighbour.
		const long = (first: string) => [first, 'and goes on in the next line', 'and in the one after that too', 'with more words of the story', 'until it ends.'];
		const story = [...long('This paragraph starts here'), ...long('Another one starts up here')];
		const letter = [...long('In this column is a letter'), ...long('It was written long ago by')];
		expect(await see(paragraph(story.map((line, i) => `${line} | ${letter[i]}`)))).toEqual({ modes: '4 6* 6* 6', text: [...story, ...letter].join('\n') });
	});
});
