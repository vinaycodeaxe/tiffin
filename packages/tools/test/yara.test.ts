import { readFileSync } from 'node:fs';
import { renderMessage, type UiMessage } from '@tiffin/core';
import init, { Compiler } from '@virustotal/yara-x';
import { describe, expect, it } from 'vitest';
import { compile, matchesCsv, matchesJson, PLACES_MOST, readProblem, showBytes, yaraExamples, type Checked, type Matched } from '../src/lib/yara';

await init({ module_or_path: readFileSync(new URL('../node_modules/@virustotal/yara-x/pkg/yara_x_js_bg.wasm', import.meta.url)) });

const encode = (text: string) => new TextEncoder().encode(text);
const problems = (source: string) => {
	const { rules, problems: found } = compile({ Compiler }, source);
	rules?.free();
	return found;
};
/** Rule by rule, the places of each pattern. */
const run = (source: string, bytes: Uint8Array | string, path = 'file.bin'): Matched[] => {
	const { rules } = compile({ Compiler }, source);
	const found = rules!.scan(path, typeof bytes === 'string' ? encode(bytes) : bytes);
	rules!.free();
	return found;
};
const places = (found: Matched[]) => Object.fromEntries(found.map(({ rule, patterns }) => [rule, patterns.flatMap(({ id, places: list }) => list.map(({ at, length }) => `${id} ${at}+${length}`))]));

describe('checking rules', () => {
	it('says what’s wrong, and where', () => {
		expect(problems('rule a {\n  strings:\n    $a = "₹ नमस्ते"\n  condition:\n    $a and $b\n}')).toEqual([
			{ severity: 'error', line: 5, column: 12, length: 2, message: 'unknown pattern `$b`', note: 'this pattern is not declared in the `strings` section' }
		]);
		// In the order of their places, and the warnings beside the errors.
		expect(problems('rule a { strings: $x = "a\n condition: $x }\r\nrule b { condition: nope }\nrule c { condition: true }').map(({ severity, line, column }) => [severity, line, column])).toEqual([['error', 1, 24], ['error', 3, 21], ['warning', 4, 21]]);
		expect(problems('import "magic"')).toMatchObject([{ severity: 'error', line: 1, column: 1, message: 'unknown module `magic`' }]);
		expect(readProblem('something else')).toEqual({ severity: 'error', line: 0, column: 0, length: 0, message: 'something else', note: '' });
	});

	it('gives rules only without an error', () => {
		expect(compile({ Compiler }, 'rule a { condition: b }').rules).toBeNull();
		const slow = compile({ Compiler }, 'rule a { strings: $a = /.*x/ condition: $a }');
		expect(slow.problems).toEqual([{ severity: 'warning', line: 1, column: 19, length: 10, message: 'slow pattern', note: 'this pattern may slow down the scan' }]);
		expect(slow.rules).not.toBeNull();
		slow.rules!.free();
		expect(problems('')).toEqual([]);
		// It gives up on nesting before it runs out of room.
		expect(problems(`rule a { condition: ${'('.repeat(9000)}true${')'.repeat(9000)} }`)).toHaveLength(1);
	});
});

describe('running rules', () => {
	it('finds what the original YARA finds, at the same places', () => {
		// yara-python 4.5.4 with these rules and this text.
		const source = `
rule any_case { strings: $a = "lunch" nocase condition: $a }
rule whole { strings: $a = "lunch" fullword condition: $a }
rule both_widths { strings: $a = "Hi" wide ascii condition: $a }
rule hidden { strings: $a = "secret" xor(0x01-0xff) condition: $a }
rule coded { strings: $a = "This is a test" base64 condition: $a }
rule jump { strings: $a = { 31 [1-3] 34 ( 35 | 36 ) 3? } condition: $a }
rule expression { strings: $a = /\\d{4}-\\d\\d/ condition: $a }
rule counted { strings: $a = "l" condition: #a == 3 and @a[2] == 12 and !a[1] == 1 }
rule of_them { strings: $a = "Lunch" $b = "absent" condition: 1 of them and not all of them }
rule numbers { condition: uint32be(0) == 0x4C756E63 and filesize < 1KB }
rule never { strings: $a = "absent" condition: $a }`;
		const secret = String.fromCharCode(...[...'secret'].map((letter) => letter.charCodeAt(0) ^ 0x21));
		expect(places(run(source, `Lunch lunch lunchbox H\0i\0Hi ${secret} VGhpcyBpcyBhIHRlc3Q= 12345 123456 2027-01-02`))).toEqual({
			any_case: ['$a 0+5', '$a 6+5', '$a 12+5'], whole: ['$a 6+5'], both_widths: ['$a 21+4', '$a 25+2'], hidden: ['$a 28+6'], coded: ['$a 35+18'], jump: ['$a 62+6'],
			expression: ['$a 69+7'], counted: ['$a 6+1', '$a 12+1', '$a 50+1'], of_them: ['$a 0+5'], numbers: []
		});
	});

	it('gives tags, notes and the bytes, without what’s private', () => {
		const [found, ...others] = run('private rule small { condition: filesize < 99 }\nrule a : one two { meta: about = "x" n = -3 yes = true strings: $a = { 00 FF 41 } $b = "other" private condition: small and $a and $b }', Uint8Array.from([1, 0, 255, 65, ...encode('other')]));
		expect(others).toEqual([]);
		expect(found).toEqual({ rule: 'a', tags: ['one', 'two'], meta: [['about', 'x'], ['n', '-3'], ['yes', 'true']], patterns: [{ id: '$a', more: false, places: [{ at: 1, length: 3, bytes: Uint8Array.from([0, 255, 65]) }] }] });
	});

	it('lists so many places, and says when there are more', () => {
		const [many] = run('rule a { strings: $a = "ab" condition: $a }', 'ab'.repeat(PLACES_MOST + 50));
		expect(many!.patterns[0]).toMatchObject({ more: true });
		expect(many!.patterns[0]!.places).toHaveLength(PLACES_MOST);
		expect(run('rule a { strings: $a = "ab" condition: $a }', 'ab'.repeat(PLACES_MOST))[0]!.patterns[0]!.more).toBe(false);
	});

	it('tells conditions the name of each file', () => {
		const source = 'rule a { condition: filename == "b.TXT" and filepath == "x/y/b.TXT" and extension == "txt" }';
		expect(run(source, '', 'x/y/b.TXT')).toHaveLength(1);
		expect(run('rule a { condition: extension == "" }', '', '.hidden')).toHaveLength(1);
	});
});

describe('examples', () => {
	const png = Uint8Array.from([0x89, 80, 78, 71, 13, 10, 26, 10, 0, 0]);
	const all = yaraExamples.map(({ source }) => source).join('\n');
	const names = (bytes: Uint8Array | string, path: string) => run(all, bytes, path).map(({ rule }) => rule);

	it('work on their own and together', () => {
		for (const { title, source } of yaraExamples) expect(problems(source), String(title)).toEqual([]);
		expect(problems(all)).toEqual([]);
		expect(names(png, 'a.png')).toEqual(['png_picture']);
		expect(names(png, 'notes.txt')).toEqual(['png_picture', 'wrong_extension']);
		expect(names(Uint8Array.from([0xff, 0xd8, 0xff]), 'a.JPEG')).toEqual([]);
		expect(names('Lunch today: rice, ₹ 120. Lunch tomorrow: dosa, ₹90.', 'menu.txt')).toEqual(['lunch_menu']);
		let seed = 5;
		expect(names(Uint8Array.from({ length: 5000 }, () => (seed = Math.imul(seed, 48_271) + 11) >> 15), 'noise.bin')).toEqual(['looks_packed']);
	});
});

describe('saving what was found', () => {
	const files: Checked[] = [
		{ path: '=cmd/a "b".txt', size: 9, matches: run('rule a : x y { meta: n = 1 strings: $a = "ab" condition: $a }\nrule b { condition: filesize > 1 }', 'abcab') },
		{ path: 'none.txt', size: 0, matches: [] },
		{ path: 'slow.bin', size: 5, matches: [], failed: 'Stopped: this was taking too long.' }
	];
	const show = (text: UiMessage) => renderMessage(text);

	it('writes one line for each place, and no formulas', () => {
		expect(matchesCsv(files, show)).toBe(
			['File,Rule,Tags,Pattern,Offset,Length,Bytes,Problem', `"'=cmd/a ""b"".txt",a,x y,$a,0,2,61 62,`, `"'=cmd/a ""b"".txt",a,x y,$a,3,2,61 62,`, `"'=cmd/a ""b"".txt",b,,,,,,`, 'slow.bin,,,,,,,Stopped: this was taking too long.', ''].join('\r\n')
		);
	});

	it('shows bytes as letters where they are some', () => {
		expect(showBytes(Uint8Array.from([0x89, 80, 78, 71, 13, 0, ...encode('₹ 9')]))).toEqual({ hex: '89 50 4E 47 0D 00 E2 82 B9 20 39', text: '·PNG··₹ 9' });
	});

	it('writes everything as JSON', () => {
		expect(JSON.parse(matchesJson(files, show))).toEqual([
			{ file: '=cmd/a "b".txt', size: 9, matches: [{ rule: 'a', tags: ['x', 'y'], meta: { n: '1' }, patterns: [{ id: '$a', places: [{ offset: 0, length: 2, bytes: '61 62' }, { offset: 3, length: 2, bytes: '61 62' }] }] }, { rule: 'b', tags: [], meta: {}, patterns: [] }] },
			{ file: 'none.txt', size: 0, matches: [] },
			{ file: 'slow.bin', size: 5, problem: 'Stopped: this was taking too long.', matches: [] }
		]);
	});
});
