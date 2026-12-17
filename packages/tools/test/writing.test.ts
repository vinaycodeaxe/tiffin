import { describe, expect, it } from 'vitest';
import { wordList } from '../src/lib/text';
import { alphabetNames, formatCaption, noteList, placeholderCopy, repetitions, styleText } from '../src/lib/writing';

describe('repetition in context', () => {
	it('matches canonical spellings while preserving original context and punctuation boundaries', () => {
		const text = 'A café bell rings. The CAFE\u0301\tbell chimes. Café, bell. café\nbell';
		const found = repetitions(text, 2, 8, false);
		expect(found).toHaveLength(1);
		expect(found[0]!.count).toBe(2);
		expect(found[0]!.examples.map((e) => e.match)).toEqual(['café bell', 'CAFE\u0301\tbell']);
		expect(found[0]!.examples[0]!.before).toBe('A ');
		expect(found[0]!.examples[1]!.after).toContain(' chimes.');
		expect(repetitions(text, 2, 9, false)).toEqual([]);
		expect(repetitions(text, 2, 1, true)).toEqual([]);
	});

	it('counts overlapping phrases and limits examples, not the frequency', () => {
		expect(repetitions('go go go go go', 2, 4, true)[0]).toMatchObject({ phrase: 'go go', count: 4 });
		const words = repetitions('a a by by by the the the the', 1, 2, false);
		expect(words.map((w) => w.count)).toEqual([4, 3]);
		expect(words[0]!.examples).toHaveLength(3);
		expect(() => repetitions('go go', 1, 0, false)).toThrow(/minimum/);
	});
});

it('restores each decorative alphabet without folding ligatures, keycaps or accented graphemes', () => {
	const original = 'Abc Z09 · e\u0301 1️⃣ Ⅳ ﬀ क्षि 👨‍👧';
	for (const style of alphabetNames) {
		const converted = styleText(original, style);
		expect(converted).toContain('· e\u0301 1️⃣ Ⅳ ﬀ क्षि 👨‍👧');
		expect(styleText(converted, 'Plain text')).toBe(original);
	}
	expect(styleText('A1b', 'Bold')).toBe('𝐀𝟏𝐛');
	expect(styleText('𝐀𝟏𝐛', 'Circled')).toBe('Ⓐ①ⓑ');
});

it('formats caption breaks and tag words, keeping accents, links and unselected options intact', () => {
	const caption = '  Day  one\r\n\r\n#river_walk #RiverWalk #caféTime\r\n#CAFÉTIME\r\nhttps://example.test/#caféTime';
	expect(formatCaption(caption, 'spaced', true, true)).toEqual({
		text: 'Day one\n\n#RiverWalk #CaféTime\n\nhttps://example.test/#caféTime', removed: 2
	});
	expect(formatCaption('Hi\n\n#hi_day #hi_day', 'keep', false, false).text).toBe('Hi\n\n#hi_day #hi_day');
	expect(formatCaption('#sun\n\n#Sun\nSky 🌇', 'compact', true, true).text).toBe('#Sun\nSky 🌇');
});

it('fills the requested number of words and nonempty paragraphs, even on uneven splits', () => {
	for (const [words, count] of [[1, 1], [3, 3], [17, 4], [85, 3], [3000, 50]] as const) {
		const copy = placeholderCopy(words, count);
		const paragraphs = copy.split('\n\n');
		expect(paragraphs).toHaveLength(count);
		expect(paragraphs.every((p) => p.endsWith('.'))).toBe(true);
		expect(wordList(copy)).toHaveLength(words);
	}
	expect(() => placeholderCopy(3, 4)).toThrow(/at least one word/);
	expect(() => placeholderCopy(1.5, 1)).toThrow(/whole word/);
	expect(() => placeholderCopy(3001, 2)).toThrow(/3,000/);
});

it('extracts complete selected items in note order, not login fields, fragments or query strings', () => {
	const notes = [
		'(#Sun) #sun green@example.test, GREEN@example.test 2024-02-29 2023-02-29',
		'https://example.test/Page. https://EXAMPLE.test/Page https://example.test/page',
		'https://reader:demo@example.test/p https://example.test/?thing=demo https://example.test/#excerpt',
		'www.example.test/ user:demo@example.test'
	].join('\n');
	expect(noteList(notes, ['Email addresses', 'Web links', 'Hashtags', 'ISO dates'])).toEqual({
		items: ['#Sun', 'green@example.test', '2024-02-29', 'https://example.test/Page', 'https://example.test/page'], duplicates: 3
	});
	expect(noteList(notes, ['Hashtags']).items).toEqual(['#Sun']);
	expect(noteList(notes, []).items).toEqual([]);
});
