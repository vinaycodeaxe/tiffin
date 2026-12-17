import { describe, expect, it, vi } from 'vitest';
import { codeLayout, type SnapshotSettings } from '../src/lib/code-snapshot';
import { postPrefix, splitThread } from '../src/lib/thread';
import { inspectUnicode } from '../src/lib/unicode';

const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });
const segments = (text: string) => Array.from(segmenter.segment(text), (part) => part.segment);

describe('Unicode inspector', () => {
	it('keeps joined characters intact, reporting every point and the original UTF-16 offset', () => {
		const { groups, count } = inspectUnicode('e\u0301👩🏽‍💻🇮🇳क्षि\r\n');
		expect(count).toBe(14);
		expect(groups.map((g) => [g.offset, g.points.length])).toEqual([[0, 2], [2, 4], [9, 2], [13, 4], [17, 2]]);
		expect(groups[0]!.points[1]).toMatchObject({ glyph: '◌\u0301', escape: '\\u0301', script: 'Inherited', special: true });
		expect(groups[1]!.glyph).toBe('👩🏽‍💻');
		expect(groups[1]!.points[2]).toMatchObject({ label: 'Zero width joiner', glyph: '', code: 'U+200D', value: 8205 });
		expect(groups[1]!.points[3]!.escape).toBe('\\u{1F4BB}');
		expect(groups[3]!.points[0]!.script).toBe('Devanagari');
	});

	it('exposes separators, bidi controls and selectors without displaying invisible glyphs as letters', () => {
		const { groups } = inspectUnicode(' \t\u00a0\u200b\u202e\ufeff\ufe0f');
		expect(groups.every((g) => g.special && !g.glyph)).toBe(true);
		expect(groups.flatMap((g) => g.points.map((p) => p.label))).toEqual([
			'Space', 'Tab', 'No-break space', 'Zero width space', 'Right-to-left override', 'BOM / zero width no-break space', 'Variation selector'
		]);
	});

	it('does not claim to know grapheme boundaries without browser support', () => {
		vi.stubGlobal('Intl', {});
		try {
			const inspected = inspectUnicode('👩‍💻');
			expect(inspected.segmented).toBe(false);
			expect(inspected.groups.map((g) => g.points[0]!.code)).toEqual(['U+1F469', 'U+200D', 'U+1F4BB']);
		} finally {
			vi.unstubAllGlobals();
		}
	});
});

describe('thread preparation', () => {
	it('preserves every grapheme, line break and intact HTTP or www link in order', () => {
		const link = 'https://example.test/🙂?a=1&b=2';
		const second = 'www.example.test/path#one';
		const text = `  ${'👩🏽‍💻🇮🇳e\u0301किं'.repeat(12)}\r\nSee ${link}  then ${second}\n`;
		const posts = splitThread(text, 38);
		expect(posts.join('')).toBe(text);
		expect(posts.flatMap(segments)).toEqual(segments(text));
		for (const url of [link, second]) expect(posts.some((post) => post.includes(url))).toBe(true);
		for (const [i, body] of posts.entries())
			expect(segments(`${i + 1}/${posts.length} ${body}`).length).toBeLessThanOrEqual(38);
	});

	it.each([[54, 9], [55, 12], [500, 196]])('includes numbering growth when splitting %i characters', (n, expected) => {
		const text = '🌿'.repeat(n);
		const posts = splitThread(text, 10);
		expect(posts).toHaveLength(expected);
		expect(posts.join('')).toBe(text);
		for (const [i, body] of posts.entries()) {
			const label = postPrefix(i + 1, posts.length);
			expect(label).toBe(`${i + 1}/${posts.length} `);
			expect(segments(label + body).length).toBeLessThanOrEqual(10);
		}
	});

	it('gives an actionable error instead of splitting a link or losing input', () => {
		expect(() => splitThread('See https://example.test/read', 15)).toThrow(/link.*including numbering/);
		expect(() => splitThread('abcdefghij', 5)).toThrow(/Numbering/);
		expect(() => splitThread('word', 9.5)).toThrow(/whole/);
		expect(() => splitThread('x'.repeat(5000), 10)).toThrow(/300 posts/);
		expect(() => splitThread('🌿'.repeat(16_001), 280)).toThrow(/64 KB/);
		expect(splitThread('Hello     world', 9)).toEqual(['Hello', '     ', 'world']);
	});

	it('refuses to guess boundaries in a browser with no grapheme support', () => {
		vi.stubGlobal('Intl', {});
		try {
			expect(() => splitThread('👩‍💻👩‍💻', 5)).toThrow(/joined characters/);
		} finally {
			vi.unstubAllGlobals();
		}
	});
});

describe('code snapshot layout', () => {
	const settings: SnapshotSettings = { palette: 'dark', wrap: true, lineNumbers: true };
	const measure = (s: string) => segments(s).length * 10;

	it('wraps between graphemes without trimming indentation or numbering continuations', () => {
		const line = `\t${'👨‍👧'.repeat(94)}`;
		const layout = codeLayout(`head\r\n${line}\n\n  tail `, settings, measure);
		expect(layout.rows).toEqual([
			{ text: 'head', line: 1 },
			{ text: `    ${'👨‍👧'.repeat(92)}`, line: 2 },
			{ text: '👨‍👧👨‍👧' },
			{ text: '', line: 3 },
			{ text: '  tail ', line: 4 }
		]);
		const plain = codeLayout(line, { ...settings, wrap: false, lineNumbers: false }, measure);
		expect(plain.gutter).toBe(0);
		expect(plain.rows).toEqual([{ text: line.replace('\t', '    ') }]);
	});

	it('reports unsafe dimensions rather than cropping the source', () => {
		const wide = 'x'.repeat(240);
		const nowrap = { ...settings, wrap: false };
		expect(() => codeLayout('x'.repeat(500), nowrap, measure)).toThrow(/Turn on wrapping/);
		expect(() => codeLayout('x\n'.repeat(150), settings, measure)).toThrow(/Too many lines/);
		expect(() => codeLayout(`${wide}\n`.repeat(62), nowrap, (s) => s.length * 16)).toThrow(/8 megapixels/);
		expect(() => codeLayout('🌿'.repeat(4100), settings, measure)).toThrow(/16 KB/);
	});
});
