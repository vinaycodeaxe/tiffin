import { beforeAll, describe, expect, it } from 'vitest';
import { applyFix, dialectFor, excerpt, follow, GRAMMAR_SAMPLE, ignoreKey, looksEnglish, marks, MAX_ISSUES, messageParts, moveIssues, passages, replaceAt, toIssues, type Change, type Finding, type GrammarDialect, type Issue } from '../src/lib/grammar';
import { loadGrammar, type GrammarEngine } from '../src/lib/grammar-engine';

const finding = (text: string, word: string, ...fixes: string[]): Finding => ({ start: text.indexOf(word), end: text.indexOf(word) + word.length, kind: 'Spelling', message: `Fix \`${word}\``, fixes: fixes.map((f) => ({ type: 'replace', text: f })) });
const words = (text: string, issues: Issue[]) => issues.map((i) => text.slice(i.start, i.end));
/** Apply a fix the way the page does. */
const fixed = (state: { text: string; issues: Issue[] }, issue: Issue, fix: string) => {
	const { text, change } = applyFix(state.text, issue, fix);
	return { text, issues: follow(state.issues, change) };
};

describe('Grammar findings', () => {
	const text = 'Teh cat adn teh dog.';
	const issues = toIssues(text, [finding(text, 'adn', 'and', 'and', 'adn'), finding(text, 'Teh', 'The'), finding(text, 'teh', 'the')]);

	it('sorts findings, drops repeats and turns every fix into replacement text', () => {
		expect(words(text, issues)).toEqual(['Teh', 'adn', 'teh']);
		expect(issues[1]!.fixes).toEqual(['and']);
		const other = toIssues('a b', [
			{ start: 0, end: 1, kind: 'Punctuation', message: '', fixes: [{ type: 'after', text: ',' }] },
			{ start: 0, end: 1, kind: 'Agreement', message: '', fixes: [{ type: 'remove', text: '' }] },
			{ start: 0, end: 1, kind: 'Spelling', message: 'again', fixes: [{ type: 'remove', text: '' }] },
			{ start: 2, end: 9, kind: 'Style', message: '', fixes: [] }
		]);
		expect(other.map((i) => [i.group, i.fixes])).toEqual([['punctuation', ['a,']], ['grammar', ['']]]);
		expect(toIssues('a'.repeat(900), Array.from({ length: 900 }, (_, i) => ({ start: i, end: i + 1, kind: 'Typo', message: '', fixes: [] })))).toHaveLength(MAX_ISSUES);
	});

	it('applies fixes one after another without drifting', () => {
		let state = { text, issues };
		for (const fix of ['The', 'and', 'the']) state = fixed(state, state.issues[0]!, fix);
		expect(state).toMatchObject({ text: 'The cat and the dog.', issues: [] });
		const longer = fixed({ text, issues }, issues[0]!, 'Wherever the');
		expect(words(longer.text, longer.issues)).toEqual(['adn', 'teh']);
	});

	it('takes back fixes in turn, and keeps what was typed since', () => {
		let now = '';
		let changes: Change[] = [];
		const start = (value: string) => {
			now = value;
			changes = [];
		};
		const replace = ({ text, change }: ReturnType<typeof replaceAt>) => {
			changes = follow(changes, change);
			now = text;
			return change;
		};
		const fix = (word: string, value: string) => {
			const at = now.indexOf(word);
			const change = replace(applyFix(now, { start: at, end: at + word.length }, value));
			changes = [...changes, change];
		};
		const type = (value: string) => {
			changes = moveIssues(changes, now, value);
			now = value;
		};
		const undo = () => {
			const last = changes.at(-1)!;
			changes = changes.slice(0, -1);
			replace(replaceAt(now, last, last.before));
		};
		start(text);
		fix('adn', 'as well as');
		fix('Teh', 'This');
		type(`Hello. ${now}`);
		type(`${now} It ran.`);
		type(now.replace('cat', 'small cat'));
		undo();
		expect(now).toBe('Hello. Teh small cat as well as teh dog. It ran.');
		undo();
		expect(now).toBe('Hello. Teh small cat adn teh dog. It ran.');
		expect(changes).toEqual([]);

		// Taking a word out leaves nothing to point at, but it still goes back in the same place.
		start('see the the box');
		fix('the ', '');
		type(`I ${now}`);
		type(now.replace('see ', 'see all '));
		type(`${now} now`);
		undo();
		expect(now).toBe('I see all the the box now');
		// A word that was changed again can't be put back.
		start('teh box');
		fix('teh', 'the');
		type('then box');
		expect(changes).toEqual([]);
	});

	it('removes a doubled word with one of its spaces', () => {
		const remove = (source: string, start: number, end: number) => applyFix(source, { start, end }, '').text;
		expect(remove('see the the box', 4, 8)).toBe('see the box');
		expect(remove('see the the box', 8, 11)).toBe('see the box');
		expect(remove('really good', 0, 6)).toBe('good');
		expect(remove('good really.', 5, 11)).toBe('good.');
		expect(remove('good, really', 4, 5)).toBe('good really');
	});

	it('follows typing before, after and between findings', () => {
		const typed = (after: string) => words(after, moveIssues(issues, text, after));
		expect(typed('So. Teh cat adn teh dog.')).toEqual(['Teh', 'adn', 'teh']);
		expect(typed('Teh cat adn teh dog. More')).toEqual(['Teh', 'adn', 'teh']);
		expect(typed('Teh big cat adn teh dog.')).toEqual(['Teh', 'adn', 'teh']);
		expect(typed('Teh cat and teh dog.')).toEqual(['Teh', 'teh']);
		expect(typed('Teh dog.')).toEqual(['Teh']);
		expect(typed('Tehn cat adn teh dog.')).toEqual(['adn', 'teh']);
		expect(typed('aTeh cat adn teh dog.')).toEqual(['adn', 'teh']);
		expect(typed('')).toEqual([]);
		expect(moveIssues(issues, text, text)).toBe(issues);
	});

	it('ignores the same words with the same message, whatever their case', () => {
		const same = toIssues('Tiffin tiffin', [{ start: 0, end: 6, kind: 'Spelling', message: 'x', fixes: [] }, { start: 7, end: 13, kind: 'Spelling', message: 'x', fixes: [] }]);
		expect(ignoreKey('Tiffin tiffin', same[0]!)).toBe(ignoreKey('Tiffin tiffin', same[1]!));
	});

	it('shows a finding in its sentence, cut at whole words', () => {
		const long = `First line\n${'one two three four five six seven eight nine ten '.repeat(2)}MARK ${'alpha beta gamma delta epsilon zeta eta theta iota '.repeat(2)}`;
		const start = long.indexOf('MARK');
		const part = excerpt(long, { start, end: start + 4 });
		expect(part.marked).toBe('MARK');
		expect(part.before).toMatch(/^…(?:three|four|five|six) /);
		expect(part.after).toMatch(/^ alpha beta .*[a-z]…$/);
		expect(excerpt('Teh cat', { start: 0, end: 3 })).toEqual({ before: '', marked: 'Teh', after: ' cat' });
		expect(excerpt(`${'x'.repeat(90)}Teh${'y'.repeat(90)}`, { start: 90, end: 93 }).marked).toBe('Teh');
	});

	it('marks text without losing or repeating any', () => {
		const overlapping: Issue[] = [...issues, { ...issues[2]!, id: 9, end: issues[2]!.end + 4 }];
		const parts = marks(text, overlapping);
		expect(parts.map((p) => p.text).join('')).toBe(text);
		expect(parts.filter((p) => p.issue).map((p) => p.text)).toEqual(['Teh', 'adn', 'teh']);
		expect(messageParts('Use `a` or `b`.')).toEqual([{ text: 'Use ', quoted: false }, { text: 'a', quoted: true }, { text: ' or ', quoted: false }, { text: 'b', quoted: true }, { text: '.', quoted: false }]);
	});

	it('splits long text at paragraphs, sentences or words, and loses nothing', () => {
		const joined = (text: string, max: number) => {
			const parts = passages(text, max);
			for (const p of parts) expect(text.slice(p.start, p.start + p.text.length)).toBe(p.text);
			for (const p of parts) expect(p.text.length).toBeLessThanOrEqual(max);
			return parts.map((p) => p.text);
		};
		expect(joined('One line.\nTwo line.\nThree', 22)).toEqual(['One line.\nTwo line.\n', 'Three']);
		expect(joined('First bit. Second bit. Third bit.', 24)).toEqual(['First bit. Second bit. ', 'Third bit.']);
		expect(joined('alpha beta gamma delta', 12)).toEqual(['alpha beta ', 'gamma delta']);
		expect(joined('x'.repeat(25), 10)).toEqual(['x'.repeat(10), 'x'.repeat(10), 'xxxxx']);
		expect(joined('\n\n  \n', 2)).toEqual([]);
		expect(joined('word '.repeat(5000), 3000).join('')).toBe('word '.repeat(5000));
	});

	it('starts with the reader’s English', () => {
		expect(dialectFor(['hi-IN', 'en-IN'])).toBe('in');
		expect(dialectFor(['hi-IN'])).toBe('in');
		expect(dialectFor(['en-NZ'])).toBe('uk');
		expect(dialectFor(['en-US'])).toBe('us');
		expect(dialectFor(['fr'])).toBe('us');
	});
});

describe('Grammar engine', () => {
	let engine: GrammarEngine;
	const issuesIn = async (text: string, dialect: GrammarDialect = 'us') => toIssues(text, await engine.check(text, dialect));
	beforeAll(async () => {
		engine = await loadGrammar(new URL('../node_modules/harper.js/dist/harper_wasm_slim_bg.wasm', import.meta.url).href, 'us');
	}, 30_000);

	it('finds and fixes the example’s mistakes', async () => {
		let state = { text: GRAMMAR_SAMPLE, issues: await issuesIn(GRAMMAR_SAMPLE) };
		expect(words(state.text, state.issues)).toEqual(expect.arrayContaining(['recieved', 'teh']));
		expect(state.issues.length).toBeGreaterThanOrEqual(5);
		while (state.issues.some((i) => i.fixes.length)) {
			const issue = state.issues.find((i) => i.fixes.length)!;
			state = fixed(state, issue, issue.fixes[0]!);
		}
		expect(state.text).toContain('received the parcel');
		expect(state.text).toContain('Could have been worse. The box');
		expect(state.text).toContain('a unit');
	});

	it('reports positions that match after emoji and other scripts', async () => {
		const text = '🍱🍱 नमस्ते, 👨‍👩‍👧 I recieved it. अच्छा है।';
		expect(words(text, await issuesIn(text))).toEqual(['recieved']);
		expect(await issuesIn('My re\u0301sume\u0301 is on the table.')).toEqual([]);
	});

	it('doesn’t take the words around another script for neighbours', async () => {
		const fine = ['My name is राम.', 'We ate पोहा, and then left.', 'This is the राम the king.', 'राम is good. पोहा is tasty.', 'राम’s house is big.', 'He is an अच्छा student with a अंडा.', 'I passed 12वीं ❤️ last year.'];
		for (const text of fine) expect(await issuesIn(text, 'in'), text).toEqual([]);
		// Real mistakes beside them are still found where they are.
		const text = 'I has पोहा, and teh राम .';
		expect(words(text, await issuesIn(text, 'in'))).toEqual(['has', 'teh', ' ']);
	});

	it('knows when text isn’t English', async () => {
		const english = async (text: string) => looksEnglish(text, await engine.check(text, 'in'));
		for (const text of [
			'See you tommorow!', 'Happy birthday Priyanka!', 'My name is Rajesh Kumar Sharma and I live in Vadodara, Gujarat.', 'Kal meeting hai, please come', 'We visited दिल्ली, आगरा and जयपुर last week.',
			'Add jeera, haldi, dhania powder and garam masala to the kadhai, then add the chopped pyaz and tamatar.', 'i wnt to th markt yestrday and bougt som aple and banna for my mothr', '12345'
		])
			expect(await english(text), text).toBe(true);
		for (const text of [
			'Le petit déjeuner est servi dans la grande salle, où les invités discutent du voyage.', 'Mujhe kal chutti chahiye kyunki meri behen ki shaadi hai aur ghar par bahut kaam hai', 'मैं ठीक हूँ। आप कैसे हैं?', 'कल meeting है, please आना', 'aZbQ9'.repeat(40)
		])
			expect(await english(text), text).toBe(false);
	}, 30_000);

	it('follows the chosen English', async () => {
		const text = 'The colour of the organisation is grey.';
		expect(await issuesIn(text, 'uk')).toEqual([]);
		expect(words(text, await issuesIn(text, 'us'))).toContain('colour');
		expect(await issuesIn(text, 'in')).toEqual([]);
	});

	it('skips pasted data that would use up its memory, and accepts unusual text', async () => {
		const data = ['a'.repeat(3000), 'aZbQ9'.repeat(400), "it's".repeat(700), `See https://example.com/${'abc/def-'.repeat(200)} now.`];
		for (const text of ['', ' \n\n ', '\0\u202E\uFFFF', '`*_#[](){}<b>&amp;', '\ud800 lone', ...data]) expect(Array.isArray(await issuesIn(text)), text.slice(0, 20)).toBe(true);
		const text = `Teh key is ${'aZbQ9'.repeat(400)} and teh end.`;
		expect(words(text, await issuesIn(text))).toEqual(['Teh', 'teh']);
	}, 20_000);
});
