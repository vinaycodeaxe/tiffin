import { describe, expect, it } from 'vitest';
import { attendanceReport, standing } from '../src/lib/attendance';
import { creditText, gradePercentage, gradeText, knownCgpa, modelGrades, neededSgpa, OWN_POINTS, printedCgpa, transcript, type Semester, type Subject } from '../src/lib/grades';
import { passageWords, practiceText, typingResult, TypingMatch } from '../src/lib/typing';
import { PASSAGES } from '../src/lib/typing-passages';

const subject = (credits: string, grade: string, points = ''): Subject => ({ name: '', credits, grade, points });
const taught = (...subjects: Subject[]): Semester => ({ mode: 'subjects', subjects, sgpa: '', credits: '' });
const graded = (credits: string, sgpa: string): Semester => ({ mode: 'sgpa', subjects: [], sgpa, credits });

describe('SGPA and CGPA', () => {
	// The worked example in the UGC's guidelines for choice-based credits.
	const semester = taught(subject('3', 'A'), subject('4', 'B+'), subject('3', 'B'), subject('3', 'O'), subject('3', 'C'), subject('4', 'B'));
	const record = [['20', '6.9'], ['22', '7.8'], ['25', '5.6'], ['26', '6.0'], ['26', '6.3'], ['25', '8.0']].map(([c, s]) => graded(c!, s!));

	it('matches the UGC example for one semester and for six', () => {
		const one = transcript(modelGrades(), [semester]);
		expect(gradeText(one.terms[0]!.sgpa!)).toBe('6.95');
		expect(creditText(one.credits)).toBe('20');
		expect(gradeText(transcript(modelGrades(), record).cgpa!)).toBe('6.73');
	});

	it('weights by credits, counts a fail as zero, and has no average without credits', () => {
		const sgpa = (...subjects: Subject[]) => transcript(modelGrades(), [taught(...subjects)]).cgpa;
		expect(gradeText(sgpa(subject('4', 'O'), subject('1.5', 'F'))!)).toBe('7.27');
		expect(gradeText(sgpa(subject('4', 'A'), subject('0', 'F'))!)).toBe('8.00');
		expect(sgpa(subject('0', 'O'))).toBeNull();
		// Exactly 8.345 rounds half up, not down through binary floating point.
		expect(gradeText(sgpa(subject('1', OWN_POINTS, '8.345'))!)).toBe('8.35');
	});

	it('follows an edited scale and leaves unfinished rows out', () => {
		const scale = modelGrades().map((g) => (g.id === 'A' ? { ...g, name: 'S', points: '8.5' } : g));
		const t = transcript(scale, [taught(subject('2', 'A'), subject('3', ''), subject('', 'O'), subject('', ''))]);
		expect(gradeText(t.cgpa!)).toBe('8.50');
		expect(t.unfinished).toBe(2);
		expect(() => transcript(scale, [taught(subject('4a', 'A'))])).toThrow(/semester 1, subject 1/);
		expect(() => transcript(scale, [graded('20', '101')])).toThrow(/0 to 100/);
	});

	it('converts with the common published rules', () => {
		const of = (cgpa: string, multiply: string, add: string) =>
			gradeText(gradePercentage(knownCgpa(cgpa).cgpa!, multiply, add));
		expect(of('7.8', '9.5', '')).toBe('74.10');
		expect(of('8.25', '10', '-7.5')).toBe('75.00');
		expect(of('8', '7.25', '11')).toBe('69.00');
		// 271 ÷ 32.5 = 8.338…, which a grade card prints as 8.34.
		const { cgpa } = transcript(modelGrades(), [taught(subject('4', 'A+'), subject('4', 'B+'), subject('3', 'A'), subject('1.5', 'O')), graded('20', '8.4')]);
		expect(gradeText(gradePercentage(printedCgpa(cgpa!), '9.5', ''))).toBe('79.23');
	});

	it('finds an SGPA that is just enough, and says when none is', () => {
		const t = transcript(modelGrades(), record);
		const need = neededSgpa(t, '7', '22');
		expect(need).toEqual({ state: 'open', sgpa: '8.76' });
		const after = (sgpa: string) => transcript(modelGrades(), [...record, graded('22', sgpa)]).cgpa!;
		expect(Number(after('8.76').n) / Number(after('8.76').d)).toBeGreaterThanOrEqual(7);
		expect(Number(after('8.75').n) / Number(after('8.75').d)).toBeLessThan(7);
		expect(neededSgpa(t, '6.5', '22')).toEqual({ state: 'open', sgpa: '4.99' });
		expect(neededSgpa(t, '5', '22')).toEqual({ state: 'met' });
		// Straight tens would give 7.165, which must not be promised as 7.17.
		expect(neededSgpa(t, '9', '22')).toEqual({ state: 'out', best: '7.16' });
		expect(() => neededSgpa(t, '7', '0')).toThrow(/more than zero/);
		// The same record, entered as a CGPA with its credits.
		expect(neededSgpa(knownCgpa('7.5', '60'), '8', '20')).toEqual({ state: 'open', sgpa: '9.50' });
		expect(neededSgpa(knownCgpa('3.2', '60', '4'), '3.5', '20')).toEqual({ state: 'out', best: '3.40' });
		expect(() => knownCgpa('101')).toThrow(/CGPA/);
	});
});

describe('attendance', () => {
	it('agrees with counting classes one by one', () => {
		for (const target of [100, 6667, 7500, 8550, 9999])
			for (let held = 1; held <= 40; held++)
				for (let attended = 0; attended <= held; attended++) {
					const enough = (a: number, h: number) => a * 10000 >= target * h;
					const { outlook, met } = standing(attended, held, null, target);
					expect(met).toBe(enough(attended, held));
					if (outlook.kind === 'spare') {
						expect(enough(attended, held + outlook.miss)).toBe(true);
						expect(enough(attended, held + outlook.miss + 1)).toBe(false);
					} else if (outlook.kind === 'behind') {
						expect(enough(attended + outlook.attend, held + outlook.attend)).toBe(true);
						expect(enough(attended + outlook.attend - 1, held + outlook.attend - 1)).toBe(false);
					} else throw new Error(outlook.kind);
				}
	});

	it('handles full attendance, a missed 100% target and a term before its first class', () => {
		expect(standing(20, 20, null, 7500).outlook).toEqual({ kind: 'spare', miss: 6, held: 26 });
		expect(standing(20, 20, null, 10000).outlook).toEqual({ kind: 'spare', miss: 0, held: 20 });
		expect(standing(19, 20, null, 10000).outlook).toEqual({ kind: 'out', best: null, left: null });
		expect(standing(0, 0, null, 7500)).toMatchObject({ percent: null, met: false, outlook: { kind: 'none' } });
		expect(standing(0, 0, 40, 7500).outlook).toEqual({ kind: 'plan', attend: 30, miss: 10, left: 40 });
		// Exactly 73.6%, which floating point puts just below.
		expect(standing(62, 95, 30, 9000).outlook).toEqual({ kind: 'out', best: 73.6, left: 30 });
	});

	it('plans the classes left and combines subjects', () => {
		const row = (attended: string, held: string, left = '') => ({ name: 'Physics', attended, held, left });
		const r = attendanceReport([row('30', '50', '40'), row('30', '50', '20'), row('', '10')], '75');
		expect(r.courses[0]!.outlook).toEqual({ kind: 'plan', attend: 38, miss: 2, left: 40 });
		expect(r.courses[1]!.outlook).toMatchObject({ kind: 'out', left: 20 });
		expect(r.courses[2]).toBeNull();
		expect(r.all).toMatchObject({ attended: 60, held: 100, percent: 60, outlook: { kind: 'plan', left: 60 } });
		expect(attendanceReport([row('30', '50', '40'), row('30', '50')], '75').all.outlook.kind).toBe('behind');
		expect(() => attendanceReport([row('51', '50')], '75')).toThrow(/Physics/);
		expect(() => attendanceReport([row('', '')], '75')).toThrow(/at least one/);
		expect(() => attendanceReport([row('1', '2')], '0')).toThrow(/1% to 100%/);
	});
});

describe('typing test', () => {
	const read = (passage: string, typed: string) => new TypingMatch(passageWords(passage)).read(typed);
	const minute = 60_000;

	it('uses the standard formulas for speed, accuracy and key presses per hour', () => {
		// 100 key presses in a minute is 20 words a minute and 6,000 presses an hour.
		const passage = 'abcd '.repeat(20);
		expect(typingResult(read(passage, passage), minute)).toEqual({ minutes: 1, gross: 20, net: 20, accuracy: 100, hourly: 6000 });
		const slips = passage.replace(/abcd abcd abcd/, 'abcx abxd axcd');
		expect(typingResult(read(passage, slips), minute)).toMatchObject({ gross: 20, net: 17, accuracy: 96.25 });
		expect(typingResult(read(passage, slips), 2 * minute)).toMatchObject({ gross: 10, net: 8.5 });
		expect(typingResult(read(passage, ''), minute)).toMatchObject({ gross: 0, net: 0, accuracy: null });
		expect(typingResult(read(passage, 'z z z z'), minute).net).toBe(0);
	});

	it('finds missed and extra words without marking everything after them wrong', () => {
		const r = read('the quick brown fox jumps over the lazy dog', 'the brown fox really jumps ovr the lazy dog');
		expect(r.slips).toEqual([
			{ kind: 'missed', expected: 'quick', typed: '' },
			{ kind: 'extra', expected: '', typed: 'really' },
			{ kind: 'changed', expected: 'over', typed: 'ovr' }
		]);
		expect(r.complete).toBe(true);
		expect(r.marks.filter((m) => m === 'right')).toHaveLength(7);
	});

	it('keeps its place while a word is typed, and does not count an unfinished word as a slip', () => {
		const m = new TypingMatch(passageWords('the quick brown cat'));
		expect(m.read('the ')).toMatchObject({ at: 1, astray: false });
		// "c" also starts "cat", but one wrong letter must not skip two words.
		expect(m.read('the c')).toMatchObject({ at: 1, astray: true, slips: [] });
		expect(m.read('the quick')).toMatchObject({ at: 1, astray: false, complete: false });
		expect(m.read('the quick brown c')).toMatchObject({ at: 3, slips: [], complete: false, right: 14, compared: 14 });
		expect(m.read('the quick brown cot')).toMatchObject({ astray: true, complete: false });
		expect(m.read('the quick brown cot ')).toMatchObject({ complete: true });
		expect(m.read('the quick brown cat').complete).toBe(true);
	});

	it('gives the same reading whether text arrives key by key, with corrections, or at once', () => {
		const passage = PASSAGES.hi[0]!.text;
		const words = passageWords(passage);
		const live = new TypingMatch(words);
		const typed = passage.slice(0, 160).replace('दादी', 'दीदी');
		for (let i = 1; i <= typed.length; i++) live.read(typed.slice(0, i));
		live.read(typed.slice(0, 40));
		expect(live.read(typed)).toEqual(new TypingMatch(words).read(typed));
	});

	it('compares Hindi by visible letters', () => {
		const wrong = read('क्षत्रिय', 'क्षत्रीय ');
		expect(wrong).toMatchObject({ right: 2, compared: 3, presses: 9 });
		// The same letters can be stored in different ways, and joiners can't be seen.
		expect(read('सड़क पढ़ना', 'सड़क पढ़ना ').slips).toEqual([]);
		expect(read('क्या', 'क्\u200dया ').slips).toEqual([]);
		expect(read('आवाज़ सफ़र', 'आवाज सफर ').slips).toEqual([]);
		expect(read('सड़क', 'सडक ').slips).toHaveLength(1);
		expect(read('पाँच', 'पांच ').slips).toHaveLength(1);
	});

	it('waits for a whole Hindi letter before judging it', () => {
		const m = new TypingMatch(passageWords('नई शक्ति'));
		// क, क् and क्त are all on the way to क्ति.
		for (const part of ['नई श', 'नई शक', 'नई शक्', 'नई शक्त'])
			expect(m.read(part), part).toMatchObject({ at: 1, astray: false, slips: [], complete: false, right: 3, compared: 3 });
		expect(m.read('नई शक्ति')).toMatchObject({ complete: true, right: 4, compared: 4 });
		expect(m.read('नई शख')).toMatchObject({ at: 1, astray: true, complete: false });
	});

	it('accepts what a keyboard types for printed punctuation, in mixed scripts', () => {
		expect(read('“It’s” – हाँ…', '"It\'s" - हाँ... ').slips).toEqual([]);
	});

	it('has enough distinct practice text for long tests', () => {
		for (const language of ['en', 'hi'] as const) {
			expect(practiceText(language, 2, 1)).toBe(PASSAGES[language][2]!.text);
			const long = passageWords(practiceText(language, 4, 15));
			expect(long.length).toBeGreaterThan(600);
			expect(long.length).toBe(PASSAGES[language].reduce((n, p) => n + passageWords(p.text).length, 0));
		}
	});
});
