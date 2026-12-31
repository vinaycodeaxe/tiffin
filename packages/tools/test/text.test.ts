import { describe, expect, it } from 'vitest';
import { normalizeRecipe, ToolRegistry } from '@tiffin/core';
import { caseConvert, clean as cleanMeta, count as countMeta } from '../src/text/meta';
import { cleanText, convertCase, smsInfo, splitWords, statsReport, textStats, topKeywords, unescapeField, xLength } from '../src/lib/text';
import { run as count } from '../src/text/count.run';
import { run as caseRun } from '../src/text/case.run';
import { run as clean } from '../src/text/clean.run';
import { ctx, file } from './helpers';

describe('text statistics', () => {
	it('counts physical lines without inventing a trailing paragraph and caps details, not totals', () => {
		const text = 'One 👍🏽\r\n \r\nTwo words\n';
		const stats = textStats(text, { lineDetail: true, platforms: 'none' });
		expect(stats.detail).toEqual({
			lines: 3, blank: 1,
			rows: [
				{ paragraph: 1, words: 1, characters: 5 },
				{ paragraph: null, words: 0, characters: 1 },
				{ paragraph: 2, words: 2, characters: 9 }
			]
		});
		expect(statsReport('draft', stats, 238, 150)).not.toContain('Limits');
		expect(textStats('', { lineDetail: true }).detail).toEqual({ lines: 0, blank: 0, rows: [] });
		const long = textStats('line\n'.repeat(101), { lineDetail: true });
		expect(long.detail!.lines).toBe(101);
		expect(long.detail!.rows).toHaveLength(100);
		expect(statsReport('long', long, 238, 150)).toContain('First 100 lines shown.');
	});

	it('separates platform grapheme estimates from UTF-8 byte limits only on request', () => {
		const joined = '👩🏽‍💻'.repeat(201);
		const extended = textStats(joined, { platforms: 'extended' });
		expect(extended.limits.find((l) => l.id === 'bluesky')?.used).toBe(201);
		expect(extended.limits.find((l) => l.id === 'bluesky-bytes')?.used).toBe(3015);
		expect(statsReport('emoji', extended, 238, 150)).toMatch(/Bluesky UTF-8 bytes\s+3,015 \/ 3,000\s+15 over/);
		expect(textStats(joined).limits.some((l) => l.id === 'bluesky')).toBe(false);
	});

	it('counts words, characters, sentences and paragraphs', () => {
		const st = textStats('Hello world. This is Tiffin!\n\nSecond paragraph here 👍🏽.');
		expect(st.words).toBe(8);
		expect(st.characters).toBe(54);
		expect(st.charactersNoSpaces).toBe(45);
		expect(st.sentences).toBe(3);
		expect(st.paragraphs).toBe(2);
		expect(st.readingSeconds).toBe(Math.round((8 / 238) * 60));
		expect(textStats('').words).toBe(0);
		expect(textStats('   ').sentences).toBe(0);
	});

	it('ranks keywords without stop words', () => {
		const kw = topKeywords(['Tiffin', 'tiffin', 'box', 'The', 'tiffin', 'box', 'is'], 2);
		expect(kw).toEqual([
			{ word: 'tiffin', count: 3, density: 42.9 },
			{ word: 'box', count: 2, density: 28.6 }
		]);
	});

	it('weighs X posts and SMS like the services do', () => {
		expect(xLength('hi https://example.com/very/long 😀')).toBe(29);
		expect(smsInfo('Hello')).toEqual({ encoding: 'GSM-7', length: 5, segments: 1, perSegment: 160 });
		expect(smsInfo('€').length).toBe(2);
		expect(smsInfo('a'.repeat(161))).toMatchObject({ segments: 2, perSegment: 153 });
		expect(smsInfo('नमस्ते')).toMatchObject({ encoding: 'Unicode', segments: 1, perSegment: 70 });
	});

	it('writes a readable report', () => {
		const report = statsReport('a.txt', textStats('One two. Three.'), 238, 150);
		expect(report).toMatch(/Words\s+3/);
		expect(report).toMatch(/X \(Twitter\) post\s+15 \/ 280\s+fits/);
	});
});

describe('case conversion', () => {
	it('creates line-wise dot and path identifiers, and folds Latin accents only in slugs', () => {
		const text = 'CrèmeBrûlée 2\n\nभारत पोस्ट';
		expect(convertCase(text, 'dot')).toBe('crème.brûlée.2\n\nभारत.पोस्ट');
		expect(convertCase(text, 'path')).toBe('crème/brûlée/2\n\nभारत/पोस्ट');
		expect(convertCase(text, 'slug')).toBe('creme-brulee-2\n\nभारत-पोस्ट');
		expect(convertCase("Sam's café!", 'slug')).toBe('sams-cafe');
		expect(convertCase("Sam's café!", 'kebab')).toBe('sam-s-café');
	});

	it('title-cases with small words, acronyms and hyphens', () => {
		expect(convertCase('the lord of the rings: the return of the king', 'title')).toBe('The Lord of the Rings: The Return of the King');
		expect(convertCase('NASA launches iPhone app', 'title')).toBe('NASA Launches iPhone App');
		expect(convertCase('HELLO WORLD', 'title')).toBe('Hello World');
		expect(convertCase('well-known facts', 'title')).toBe('Well-Known Facts');
		expect(convertCase('one (of) them… and, “in” all', 'title')).toBe('One (of) Them… and, “in” All');
	});

	it('sentence-cases and keeps “I” capital', () => {
		expect(convertCase('hello there. how are you? i am fine.\nnew line here', 'sentence')).toBe('Hello there. How are you? I am fine.\nNew line here');
	});

	it('converts identifiers line by line', () => {
		expect(splitWords('XMLHttpRequest id_2')).toEqual(['XML', 'Http', 'Request', 'id', '2']);
		expect(convertCase('XMLHttpRequest', 'snake')).toBe('xml_http_request');
		expect(convertCase('XMLHttpRequest', 'camel')).toBe('xmlHttpRequest');
		expect(convertCase('hello world-foo bar', 'pascal')).toBe('HelloWorldFooBar');
		expect(convertCase('Hello World', 'kebab')).toBe('hello-world');
		expect(convertCase('user id', 'constant')).toBe('USER_ID');
		expect(convertCase('first name\n\nlast name', 'snake')).toBe('first_name\n\nlast_name');
		expect(convertCase('hello world', 'alternating')).toBe('hElLo WoRlD');
		expect(convertCase('Ünïcode straße', 'upper')).toBe('ÜNÏCODE STRASSE');
	});
});

describe('clean & sort', () => {
	it('reads quoted tags as text without joining blocks or keeping script and style bodies', () => {
		const html = '<p title="x > y">Mint &amp; <b>tea</b></p><!-- note --><script>ignored</script><STYLE>hidden</STYLE><div>2 < 3<br/>4 > 1</div>';
		expect(cleanText(html, { stripTags: true }).text).toBe('Mint & tea\n2 < 3\n4 > 1');
		expect(cleanText(html).text).toBe(html);
	});

	it('normalises punctuation and removes old numbering before deduplication, then renumbers', () => {
		const source = '2) “Don’t…”\r\n3. "Don\'t..."\r\n1. 3.14—5\r\n';
		expect(cleanText(source, {
			stripNumbers: true, straightQuotes: true, simplePunctuation: true, dedupe: true, number: true, numberStart: 7
		})).toMatchObject({ text: '7. "Don\'t..."\n8. 3.14-5\n', duplicates: 1 });
		expect(cleanText('A\n\nB', { number: true, numberStart: 0, removeEmpty: false }).text).toBe('0. A\n\n1. B');
		expect(() => cleanText('X', { number: true, numberStart: 1.5 })).toThrow(/whole first line number/);
	});

	it('trims, drops empty and duplicate lines and sorts', () => {
		expect(cleanText('  banana\napple\n\nBanana\napple \ncherry\n', { trim: true, removeEmpty: true, dedupe: true, ignoreCase: true, sort: 'az' })).toEqual({
			text: 'apple\nbanana\ncherry\n',
			linesIn: 6,
			linesOut: 3,
			duplicates: 2,
			empty: 1,
			replacements: 0
		});
		expect(cleanText('item10\nitem2\nitem1', { sort: 'natural' }).text).toBe('item1\nitem2\nitem10');
		expect(cleanText('bb\na\nccc', { sort: 'length-desc' }).text).toBe('ccc\nbb\na');
		expect(cleanText('1\n2\n3', { sort: 'reverse' }).text).toBe('3\n2\n1');
	});

	it('finds and replaces text and regular expressions', () => {
		expect(cleanText('Cat cat CAT', { find: 'cat', replace: 'dog' })).toMatchObject({ text: 'dog dog dog', replacements: 3 });
		expect(cleanText('Cat cat', { find: 'cat', replace: 'dog', matchCase: true }).text).toBe('Cat dog');
		expect(cleanText('2024-01-31', { find: '(\\d+)-(\\d+)-(\\d+)', replace: '$3/$2/$1', regex: true })).toMatchObject({ text: '31/01/2024', replacements: 1 });
		expect(cleanText('a,b', { find: ',', replace: '\\n' }).text).toBe('a\nb');
		expect(() => cleanText('a', { find: '(', regex: true })).toThrow(/valid regular expression/);
		expect(unescapeField('a\\tb\\\\n')).toBe('a\tb\\n');
	});

	it('joins, splits, prefixes and numbers lines', () => {
		expect(cleanText('a\nb\nc', { lines: 'join', separator: ', ' }).text).toBe('a, b, c');
		expect(cleanText('a, b,c', { lines: 'split', separator: ',' }).text).toBe('a\nb\nc');
		expect(cleanText('x\n\ny', { number: true, prefix: '- ', removeEmpty: false }).text).toBe('1. - x\n\n2. - y');
		expect(cleanText('x', { suffix: ';' }).text).toBe('x;');
	});
});

describe('text tools', () => {
	it('runs earlier recipe settings without enabling any new clean-up, case or report options', async () => {
		const registry = new ToolRegistry([cleanMeta, caseConvert, countMeta]);
		const { steps } = normalizeRecipe({ schema: 'recipe/1', name: 'Earlier text settings', steps: [
			{ tool: 'text.clean', v: 1, params: { number: true } },
			{ tool: 'text.case', v: 1, params: {} },
			{ tool: 'text.count', v: 1, params: {} }
		] }, registry);
		const source = file('list.txt', 'text/plain', '  3. <b>“Hello…”</b>\n3. <b>“Hello…”</b>\n');
		const [out] = await clean([source], steps[0]!.params, ctx());
		expect(await out!.blob.text()).toBe('1. 3. <b>“Hello…”</b>\n');
		const [title] = await caseRun([file('text.txt', 'text/plain', 'the amber sky')], steps[1]!.params, ctx());
		expect(await title!.blob.text()).toBe('The Amber Sky');
		const [report] = await count([title!], steps[2]!.params, ctx());
		const text = await report!.blob.text();
		expect(text).toMatch(/Paragraphs\s+1/);
		expect(text).toMatch(/X \(Twitter\) post\s+13 \/ 280/);
		expect(text).not.toMatch(/Line detail|Bluesky|Threads post/);
	});

	it('counts into a report and keeps the original on request', async () => {
		const src = file('essay.txt', 'text/plain', '\uFEFFOne two three. Four five.');
		const [report] = await count([src], { readingWpm: 238, speakingWpm: 150, keywords: 5, keep: false }, ctx());
		expect(report!.name).toBe('essay-stats.txt');
		expect(await report!.blob.text()).toMatch(/Words\s+5/);
		expect(await count([src], { keep: true }, ctx())).toHaveLength(2);
	});

	it('converts case and keeps the file type', async () => {
		const [out] = await caseRun([file('n.md', 'text/markdown', '# hello')], { mode: 'upper' }, ctx());
		expect(out!.name).toBe('n-upper.md');
		expect(out!.type).toBe('text/markdown');
		expect(await out!.blob.text()).toBe('# HELLO');
	});

	it('cleans lists and explains what changed', async () => {
		const logs: string[] = [];
		const [out] = await clean([file('list.txt', 'text/plain', 'b\na\nb\n\n')], { trim: true, removeEmpty: true, dedupe: true, sort: 'az', lines: 'keep', separator: ', ' }, ctx(logs));
		expect(out!.name).toBe('list-clean.txt');
		expect(await out!.blob.text()).toBe('a\nb\n');
		expect(logs[0]).toMatch(/4 → 2 lines \(removed 1 duplicate and 1 empty line\)/);
		await expect(clean([file('x.txt', 'text/plain', 'a')], { find: '[', regex: true }, ctx())).rejects.toThrow(/regular expression/);
	});
});
