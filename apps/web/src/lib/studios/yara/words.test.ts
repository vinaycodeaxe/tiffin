import { expect, it } from 'vitest';
import { colour, pieces } from './words';

const marked = (source: string) =>
	pieces(source).map(([from, to, kind]) => [kind, source.slice(from, to)]);

it('tells the pieces of a rule apart', () => {
	expect(
		marked(
			'rule a : t { // {x}\n strings: $a = "/* \\" */" wide $b = { 4? (41 | 42) } $c = /a\\/b"/i'
		)
	).toEqual([
		['word', 'rule'],
		['comment', '// {x}'],
		['word', 'strings'],
		['name', '$a'],
		['text', '"/* \\" */"'],
		['word', 'wide'],
		['name', '$b'],
		['bytes', '{ 4? (41 | 42) }'],
		['name', '$c'],
		['bytes', '/a\\/b"/i']
	]);
	expect(marked('condition: #a > 0x1F and @b[1] < 200KB and rules_of or filesize == 3')).toEqual([
		['word', 'condition'],
		['name', '#a'],
		['number', '0x1F'],
		['word', 'and'],
		['name', '@b'],
		['number', '1'],
		['number', '200KB'],
		['word', 'and'],
		['word', 'or'],
		['word', 'filesize'],
		['number', '3']
	]);
	// What isn't closed yet, while somebody types. A text ends with its line.
	expect(marked('$a = "abc\n$b = { 41\n42')).toEqual([
		['name', '$a'],
		['text', '"abc'],
		['name', '$b'],
		['bytes', '{ 41\n42']
	]);
	expect(marked('a /* b\nc')).toEqual([['comment', '/* b\nc']]);
});

it('colours a line on its own, also in the middle of a comment', () => {
	const source = 'rule a /* one\ntwo\nthree */ { condition: true }';
	const all = pieces(source);
	expect(colour(source, all, 0, 13)).toEqual([
		{ text: 'rule', kind: 'word' },
		{ text: ' a ' },
		{ text: '/* one', kind: 'comment' }
	]);
	expect(colour(source, all, 14, 17)).toEqual([{ text: 'two', kind: 'comment' }]);
	expect(colour(source, all, 18, source.length).map(({ text }) => text)).toEqual([
		'three */',
		' { ',
		'condition',
		': ',
		'true',
		' }'
	]);
	expect(colour(source, all, 14, 14)).toEqual([]);
});
