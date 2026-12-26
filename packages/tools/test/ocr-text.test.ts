import { describe, expect, it } from 'vitest';
import { readPage, readParagraphs, type ReadBlock } from '../src/lib/ocr-text';

/** Lines of a paragraph as the OCR engine gives them. Each letter is 10 wide and a line 20 high. A | goes to the next column. */
function paragraph(lines: string[], left = 0): ReadBlock['paragraphs'][number] {
	return {
		lines: lines.map((line, row) => {
			let x = left;
			const box = (from: number, to: number) => ({ x0: from, x1: to, y0: row * 30, y1: row * 30 + 20 });
			const words = line.split(' ').flatMap((text) => {
				if (text === '|') {
					x = Math.ceil((x + 50) / 500) * 500;
					return [];
				}
				const word = { text, bbox: box(x, x + text.length * 10) };
				x += (text.length + 1) * 10;
				return [word];
			});
			return { text: `${words.map((w) => w.text).join(' ')}\n`, bbox: box(left, x - 10), words };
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

describe('the page mode', () => {
	/** What the engine finds with the page as one column, and with a layout of its own. */
	async function choose(across: string[], own: string[]) {
		const modes: string[] = [];
		const page = await readPage((mode) => {
			modes.push(mode);
			const lines = mode === '4' ? across : own;
			return Promise.resolve({ text: lines.join('\n').replaceAll(' |', ''), confidence: 90, blocks: [{ paragraphs: [paragraph(lines)] }] });
		});
		return { modes: modes.join(' '), text: page.text };
	}

	it('keeps labels with their values, and rows of a table in one piece', async () => {
		// The engine's own layout puts all the labels first, and lost the quantities of the price list.
		const form = ['1. Name of the applicant in capital letters | Kavita Rani', '2. Name of father or husband | Ramesh Chand', '3. Date of birth as per certificate | 14 August 1988', '4. Full address with house number | 221 Gandhi Nagar near Old Bus Stand', '5. Number of members in the family | Five', '6. Do you have a gas connection? | Yes', '7. Yearly income of the family | 1,20,000 rupees'];
		const prices = ['Item | Qty | Amount', 'Notebook | 5 | 200', 'Pencil box | 2 | 150', 'Geometry set | 1 | 120', 'School bag | 1 | 850', 'Water bottle | 3 | 297', 'Lunch box | 2 | 360', 'Total | 1977'];
		const letter = ['We have sent the goods you ordered last week. The amounts due are given', 'below. Please pay within fifteen days of this letter reaching your office.', ...prices, 'Thank you for your business. We look forward to working with you again.', 'Yours faithfully, | Ramesh Gupta'];
		for (const lines of [form, prices, letter]) expect(await choose(lines, ['not asked for'])).toEqual({ modes: '4', text: lines.join('\n').replaceAll(' |', '') });
	});

	it('takes columns of running text apart, unless that loses words', async () => {
		const left = ['1. Which gas do green plants take in?', '(a) Oxygen', '(b) Carbon dioxide', '2. What is the unit of current?', '(a) Volt', '(b) Ampere', '3. Which planet is closest to us?', '(a) Venus'];
		const right = ['4. Water boils at what temperature?', '(a) 50 degrees', '(b) 100 degrees', '5. Which part of the eye is black?', '(a) Pupil', '(b) Lens', '6. Which metal is liquid at home?', '(a) Mercury'];
		const across = ['QUESTION PAPER IN SCIENCE FOR THE YEARLY EXAMINATION OF CLASS TEN', ...left.map((line, i) => `${line} | ${right[i]}`)];
		const own = [across[0]!, ...left, ...right];
		expect(await choose(across, own)).toEqual({ modes: '4 3', text: own.join('\n') });
		expect(await choose(across, own.slice(0, 9))).toEqual({ modes: '4 3', text: across.join('\n').replaceAll(' |', '') });
	});
});
