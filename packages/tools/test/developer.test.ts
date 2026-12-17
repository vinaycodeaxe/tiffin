import { describe, expect, it } from 'vitest';
import { compareVersions, increments, parseVersion, satisfies } from '../src/lib/semver';
import { buildQuery, maxFields } from '../src/lib/query-string';
import { describeChange, ignoreFile } from '../src/lib/changes';
import { convertText } from '../src/lib/text-codes';
import { sampleIds } from '../src/lib/codec';
import { evaluateRegex, type RegexOptions } from '../src/lib/regex';

describe('semantic versions', () => {
	it('orders numeric components without rounding and compares prerelease identifiers by SemVer precedence', () => {
		const ordered = [
			'1.0.0-1', '1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta',
			'1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.2', '1.0.0-rc.10', '1.0.0',
			'1.9.9', '1.10.0', '1.9007199254740992.0', '1.9007199254740993.0', '2.0.0-0'
		].map(parseVersion);
		for (const [i, a] of ordered.entries()) {
			for (const [j, b] of ordered.entries()) expect(compareVersions(a, b)).toBe(Math.sign(i - j));
		}
		expect(compareVersions(parseVersion('1.0.0+001'), parseVersion('1.0.0+other'))).toBe(0);
		expect(compareVersions(parseVersion('1.0.0-rc.A'), parseVersion('1.0.0-rc.a'))).toBe(-1);
	});

	it('promotes a prerelease, drops build labels and increments the last numeric identifier', () => {
		expect(increments(parseVersion('1.2.3+build.8'))).toEqual({ Major: '2.0.0', Minor: '1.3.0', Patch: '1.2.4', Prerelease: '1.2.4-0' });
		expect(increments(parseVersion('2.0.0-rc.9+002'))).toEqual({ Major: '2.0.0', Minor: '2.0.0', Patch: '2.0.0', Prerelease: '2.0.0-rc.10' });
		expect(increments(parseVersion('1.3.1-dev')).Prerelease).toBe('1.3.1-dev.0');
	});

	it('supports intersections, alternatives, partial ranges and the first non-zero caret boundary', () => {
		const accepts = (range: string, candidate: string) => satisfies(parseVersion(candidate), range);
		expect(accepts('>= 1.2 <2 || 3.x', '1.10.3+local')).toBe(true);
		expect(accepts('1.2 - 2.4', '2.4.99')).toBe(true);
		expect(accepts('~1.2.3', '1.3.0')).toBe(false);
		expect(accepts('^0.2.1', '0.3.0')).toBe(false);
		expect(accepts('^0.0.3', '0.0.4')).toBe(false);
		expect(accepts('^0.0', '0.0.9')).toBe(true);
		expect(accepts('1.2.*', '1.2.10')).toBe(true);
		expect(accepts('=1.2.3+build.x', '1.2.3')).toBe(true);
		expect(accepts('>1.2', '1.2.9')).toBe(false);
	});

	it('requires an explicit prerelease on the same core in the same comparator set', () => {
		const rc = parseVersion('1.2.3-rc.10+ci');
		expect(satisfies(rc, '>=1.2.3-rc.2 <1.2.3')).toBe(true);
		expect(satisfies(rc, '^1.2.3-beta.x')).toBe(true);
		expect(satisfies(rc, '>=1.2.2-rc.2 <2.0.0')).toBe(false);
		expect(satisfies(rc, '* || 1.2.3-rc.1')).toBe(false);
		expect(satisfies(rc, '1.2.3-rc.1 - 1.2.3')).toBe(true);
		expect(satisfies(parseVersion('2.0.0-beta'), '^1.0.0 >=2.0.0-alpha')).toBe(false);
	});

	it('rejects invalid and unsupported inputs even in an unused alternative', () => {
		for (const invalid of ['1.0', '01.0.0', '1.0.0-a.01', '1.0.0+a..b', 'v1.2.3', '1.2.3-🍱', '1.2.3+' + 'a'.repeat(251)])
			expect(() => parseVersion(invalid), invalid).toThrow();
		for (const invalid of ['', 'latest', '1.x.2', '1.2.3 || bogus', '1.2.3 ||', '>=1, <2', '> =1.0.0', '*'.repeat(1025)])
			expect(() => satisfies(parseVersion('1.2.3'), invalid), invalid).toThrow();
	});
});

describe('query strings', () => {
	it('preserves the order, empty values and literal plus signs in UTF-8 form encoding', () => {
		const fields = [
			{ name: 'item', value: 'a+b' }, { name: 'item', value: 'c&d' },
			{ name: 'value', value: '' }, { name: 'label', value: 'कमल' }
		];
		const query = buildQuery('', fields);
		expect(query.encoded).toBe('item=a%2Bb&item=c%26d&value=&label=%E0%A4%95%E0%A4%AE%E0%A4%B2');
		expect([...new URLSearchParams(query.encoded)]).toEqual(fields.map(({ name, value }) => [name, value]));
		expect(query.link).toBeUndefined();
	});

	it('appends after existing fields but before the fragment, and never drops a blank row', () => {
		const q = buildQuery('https://example.test/a b?x=1&x=%2B#part?x=2', [{ name: '', value: '' }, { name: 'a b', value: '#%=🍱' }]);
		expect(q.plain).toBe('x=1&x=+&=&a b=#%=🍱');
		expect(q.link).toBe('https://example.test/a%20b?x=1&x=%2B&=&a+b=%23%25%3D%F0%9F%8D%B1#part?x=2');
		expect(buildQuery('https://example.test/?q=a%20b#notes', []).link).toBe('https://example.test/?q=a+b#notes');
	});

	it('rejects invalid links, damaged Unicode and excessive fields instead of repairing or truncating', () => {
		for (const base of ['not a link', 'file:///a', 'https://example.test/?a=%ff', 'https://example.test/?q=%', 'https://example.test/#%xy'])
			expect(() => buildQuery(base, [])).toThrow();
		expect(() => buildQuery('', [{ name: '\udfff', value: '' }])).toThrow(/Unicode/);
		expect(() => buildQuery('', Array.from({ length: maxFields + 1 }, () => ({ name: '', value: '' })))).toThrow(/fields/);
		expect(() => buildQuery('', [{ name: 'a', value: 'a'.repeat(16_384) }])).toThrow(/16,384/);
	});
});

it('uses the supplied words for a single-line subject and a portable branch label', () => {
	expect(describeChange('fix', 'ui/menu', '  show\nCafé & Tea! ', true)).toEqual({
		subject: 'fix(ui/menu)!: show Café & Tea!',
		branch: 'fix/ui-menu-show-cafe-tea'
	});
	expect(describeChange('docs', '', 'add कमल', false).branch).toBe('docs/add-कमल');
	expect(() => describeChange('feat', 'ui)', 'add totals', false)).toThrow(/scope/);
	expect(() => describeChange('docs', '', '...', false)).toThrow(/word/);
	expect(() => describeChange('feat', '', '本'.repeat(90), false)).toThrow(/240/);
});

it('deduplicates templates, keeping hand-written exceptions, spacing and order intact', () => {
	const file = ignoreFile(['Node.js', 'Python', 'Java / Gradle'], 'out/\n!out/\nout/\nfile\\ ');
	expect(file.match(/^dist\/$/gm)).toHaveLength(1);
	expect(file.match(/^build\/$/gm)).toHaveLength(1);
	expect(file.endsWith('out/\n!out/\nout/\nfile\\ \n')).toBe(true);
	expect(ignoreFile([], '')).toBe('');
	expect(() => ignoreFile([], '\0')).toThrow(/plain text/);
});

describe('text codes', () => {
	it('round-trips UTF-8 as complete bytes, preserving a leading BOM, combining marks, emoji and NUL', () => {
		const input = '\ufeffTiffin\0\r\nकमल e\u0301 🍱';
		for (const code of ['hex', 'binary', 'octal', 'base32', 'rot13'] as const)
			expect(convertText(code, 'decode', convertText(code, 'encode', input)), code).toBe(input);
		expect(convertText('hex', 'decode', 'F09F8DB1')).toBe('🍱');
		expect(convertText('binary', 'encode', 'é')).toBe('11000011 10101001');
		expect(convertText('octal', 'encode', 'é')).toBe('303 251');
		expect(convertText('base32', 'encode', 'foo')).toBe('MZXW6===');
		expect(convertText('base32', 'decode', 'mzxw6')).toBe('foo');
		expect(convertText('rot13', 'encode', 'Navy 123!')).toBe('Anil 123!');
	});

	it('uses 7-bit decimal ASCII and explicit Morse word gaps', () => {
		expect(convertText('ascii', 'encode', 'A\tz')).toBe('65 9 122');
		expect(convertText('ascii', 'decode', '0 32 127')).toBe('\0 \x7f');
		expect(convertText('morse', 'encode', 'SOS 2')).toBe('... --- ... / ..---');
		expect(convertText('morse', 'decode', convertText('morse', 'encode', ' abc  9/?-. '))).toBe(' ABC  9/?-. ');
		expect(() => convertText('morse', 'encode', 'ß')).toThrow(/Morse/);
		expect(() => convertText('ascii', 'encode', 'é')).toThrow(/ASCII/);
	});

	it('refuses malformed Unicode, partial bytes, non-canonical Base32 and excessive output', () => {
		for (const [code, input] of [
			['hex', 'e2 82'], ['hex', 'ed a0 80'], ['hex', 'f'], ['binary', '0000012x'],
			['octal', '401'], ['ascii', '128'], ['morse', '.-...-.'], ['base32', 'MZ======'],
			['base32', 'MY==='], ['base32', 'A'], ['base32', '8'], ['base32', '74======']
		] as const) expect(() => convertText(code, 'decode', input), input).toThrow();
		expect(() => convertText('hex', 'encode', '\ud800')).toThrow(/Unicode/);
		const boundary = '🍱'.repeat(4096);
		expect(convertText('binary', 'decode', convertText('binary', 'encode', boundary))).toBe(boundary);
		expect(() => convertText('base32', 'encode', boundary + 'a')).toThrow(/16,384/);
		expect(() => convertText('hex', 'decode', '41'.repeat(16_385))).toThrow(/16,384/);
	});
});

it('generates predictable fixed-width sample labels using only a selected alphabet', () => {
	expect(sampleIds(3, 4, 'Letters')).toEqual(['aaaa', 'aaab', 'aaac']);
	const ids = sampleIds(1000, 3, 'Digits');
	expect(new Set(ids).size).toBe(1000);
	expect(ids.at(-1)).toBe('999');
	expect(sampleIds(40, 5, 'Readable').every((s) => /^[A-HJ-NP-Z2-9]{5}$/.test(s))).toBe(true);
	for (const [count, length] of [[1001, 4], [1, 17], [1, 2], [1.5, 4]] as const)
		expect(() => sampleIds(count, length, 'Letters')).toThrow();
});

describe('regex worker operations', () => {
	const options: RegexOptions = { view: 'list', flags: 'gu', pattern: '', text: '', replacement: '', literal: false };

	it('escapes literal punctuation and slashes for matching and copying, preserving repeated splits and empty ends', () => {
		const input = { ...options, pattern: '[.]/+', literal: true, text: '[.]/+a[.]/+[.]/+' };
		const result = evaluateRegex(input);
		expect(result.source).toBe('/\\[\\.\\]\\/\\+/gu');
		expect(JSON.parse(result.list!)).toMatchObject([{ index: 0 }, { index: 6 }, { index: 11 }]);
		expect(JSON.parse(evaluateRegex({ ...input, view: 'split' }).split!)).toEqual(['', 'a', '', '']);
	});

	it('keeps Unicode boundaries, zero-width matches, unmatched groups and JavaScript replacement semantics', () => {
		const result = evaluateRegex({ ...options, pattern: '(?=.)', text: '🍱é' });
		expect(result.matches.map((m) => m.index)).toEqual([0, 2]);
		const input = { ...options, pattern: '(?<sep>,)|;', text: 'a,b;c' };
		expect(JSON.parse(evaluateRegex({ ...input, flags: '', view: 'split' }).split!)).toEqual(['a', ',', 'b', null, 'c']);
		expect(JSON.parse(evaluateRegex(input).list!)[1]).toEqual({ index: 3, end: 4, value: ';', groups: [null], named: { sep: null } });
		expect(evaluateRegex({ ...input, view: 'replace', replacement: '[$<sep>]' }).replaced).toBe('a[,]b[]c');
	});

	it('never presents a partial list as a complete export and caps large expansions', () => {
		const input = { ...options, pattern: 'a', text: 'a'.repeat(5001) };
		expect(evaluateRegex(input)).toMatchObject({ truncated: true, list: null });
		expect(() => evaluateRegex({ ...input, view: 'split' })).toThrow(/5,001/);
		expect(() => evaluateRegex({ ...input, view: 'replace', text: 'a'.repeat(3000), replacement: "$'" })).toThrow(/large/);
		expect(() => evaluateRegex({ ...input, pattern: 'a'.repeat(4097) })).toThrow(/4,096/);
		expect(() => evaluateRegex({ ...input, text: 'a'.repeat(1_000_001) })).toThrow(/1,000,000/);
	});
});
