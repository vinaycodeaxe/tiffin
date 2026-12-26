import { describe, expect, it } from 'vitest';
import { readParagraphs, type ReadBlock } from '../src/lib/ocr-text';

/** Lines of a paragraph as the OCR engine gives them. Each letter is 10 wide and a line 20 high. A | is a wide gap. */
function paragraph(lines: string[], left = 0): ReadBlock['paragraphs'][number] {
	return {
		lines: lines.map((line, row) => {
			let x = left;
			const box = (from: number, to: number) => ({ x0: from, x1: to, y0: row * 30, y1: row * 30 + 20 });
			const words = line.split(' ').flatMap((text) => {
				if (text === '|') {
					x += 100;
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
