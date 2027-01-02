import { beforeAll, describe, expect, it, vi } from 'vitest';
import { renderMessage } from '@tiffin/core';
import { generatePassphrase, generatePassword } from '../src/lib/passwords';
import { INDIA_WORDS } from '../src/security/india-words';
import { passwordChecker, type Checker } from '../src/security/password-check';

// Thousands of passwords take a while on a busy computer.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

let check: Checker;
beforeAll(async () => {
	check = await passwordChecker();
});
/** "Rahul: Name, @: Symbol, 1995: Year" */
const madeOf = (password: string) =>
	check(password).parts.map((part) => `${password.slice(part.from, part.to)}: ${[part.what, ...part.how].map((text) => renderMessage(text)).join(' + ')}`).join(', ');
const full = { lower: true, upper: true, digits: true, symbols: true, avoidAmbiguous: false };

describe('password check', () => {
	it('finds names, places and words from India, with what people add to them', () => {
		const words = Object.entries(INDIA_WORDS).flatMap(([kind, list]) => (kind === 'passwords' ? [] : list.split(' ').slice(0, 100)));
		const strong = words.flatMap((word) => ['@123', '@1995', '123', '#1', '@2024', '143'].map((tail) => word[0]!.toUpperCase() + word.slice(1) + tail)).filter((password) => check(password).score > 0);
		expect(strong).toEqual([]);
		for (const password of ['jaimatadi', 'omsairam', 'Pass@123', 'iloveindia', '15081947', '1qaz2wsx', 'P@ssw0rd', 'abcabcabc']) expect(check(password).score, password).toBe(0);
	});

	it('says what each part is', () => {
		expect(madeOf('Rahul@1995')).toBe('Rahul: A name, @: A symbol, 1995: A year');
		expect(madeOf('Mumbai#47')).toBe('Mumbai: A place, #: A symbol, 47: A number');
		expect(madeOf('P@ssw0rd')).toBe('P@ssw0rd: Often used password + Symbols instead of letters');
		expect(madeOf('nimda')).toBe('nimda: Often used password + Backwards');
		expect(madeOf('zxcvbnm,./')).toMatch(/Neighbouring keys|Often used password/);
		expect(madeOf('15081947')).toBe('15081947: A date');
		expect(madeOf('Tr0ub4dor&3')).toBe('Tr0ub4dor: No pattern found, &: A symbol, 3: A number');
		expect(madeOf('k9$Vx!2mQp')).toBe('k9$Vx!2mQp: Random');
		expect(madeOf('नमस्तेजी!')).toBe('नमस्तेजी: No pattern found, !: A symbol');
	});

	it('knows number plates and PANs, which only look random', () => {
		for (const password of ['DL8CAF5031', 'MH12AB1234', 'ka 05 mx 7788', '22BH1234AA', 'ABCPK1234F', 'GJ-01-XY-9081']) {
			expect(check(password).score, password).toBeLessThan(3);
			expect(madeOf(password), password).toBe(`${password}: A number plate or PAN`);
		}
		expect(madeOf('DL8CAF5031@')).toBe('DL8CAF5031: A number plate or PAN, @: A symbol');
		expect(check('AKPPS6372L!').score).toBeLessThan(3);
		expect(madeOf('QX8CAF5031')).not.toContain('plate');
	});

	it('never calls strong what somebody’s profile shows, or what many people say', () => {
		const profile = [
			'priya.patel@yahoo.com', 'Rahul.Sharma1995@Gmail.com', '21bce1045@vitstudent.ac.in', "pat.o'brien@example.com!", 'priya.patel@okhdfcbank', '+1 (415) 555-2671', 'Priya Patel +91 98765 43210',
			'Priya Patel, 15 August 1998, Pune', 'Gurpreet Singh Dhaliwal 1987', 'Venkatanarasimharajuvaripeta', 'Krzysztof Brzęczyszczykiewicz', 'gurpreet.singh.dhaliwal', 'https://linkedin.com/in/priyapatel98', 'instagram.com/priya_98',
			'Indian Institute of Technology Bombay', 'Tata Consultancy Services', '12 MG Road Pune 411001', 'Om Namah Shivay 108', 'Jai-Shri-Ram@108', 'OM SAI RAM 786', 'Jai*Mata*Di', 'Bharat Mata Ki Jai', 'To be or not to be', 'work hard play hard',
			'1RV17CS045', '20CSE1045', '1rv17cs045@123', '#20CSE1045', '1RV-17-CS-045', '2018A7PS0123P', '20K41A0501', 'AM.EN.U4CSE18001', '2K18/SE/045', 'Priya@20CSE1045', 'DL8CAF5031Priya'
		];
		expect(profile.filter((password) => check(password).score > 2)).toEqual([]);
		expect(['priya.patel@yahoo.com', 'priya.patel@yahoo.com1', 'Jai Mata Di 786'].map((password) => check(password).score)).toEqual([0, 0, 0]);
		expect(madeOf('Priya.Patel@yahoo.com@123')).toBe('Priya.Patel@yahoo.com: Email, @: A symbol, 123: A number');
		expect(madeOf('Jai Mata Di 786')).toBe('Jai Mata Di: A word,  : A symbol, 786: A number');
		expect(madeOf('1RV-17-CS-045')).toBe('1RV-17-CS-045: Registration number');
	});

	it('takes nothing random, and no words drawn by lot, for any of that', () => {
		// The first one is how Apple makes them.
		for (const password of ['rytkuq-gocNut-5hazmu', 'd5@vYpc5Ogp.Xoi$', 'w8f3-k2m9-x7q4', '7KQ29XB041ZP83', 'Yo-yo-Pointed-Sharpie-Startling', 'outthink.taekwondo2.monastery.net', 'i never eat yellow snow on sundays', 'meri billi doodh nahi peeti roz'])
			expect(check(password).score, password).toBeGreaterThan(2);
	});

	it('takes random characters for what they are', () => {
		const made = Array.from({ length: 300 }, () => check(generatePassword({ ...full, length: 16 }).value));
		expect(made.filter((result) => result.score === 4).length).toBeGreaterThan(290);
		// About 94¹⁶ tries, give or take the words of three letters that chance puts in.
		expect(Math.log10(made.map((result) => result.guesses).sort((a, b) => a - b)[150]!)).toBeCloseTo(31.5, -1);
		const short = Array.from({ length: 300 }, () => check(generatePassword({ ...full, length: 8 }).value).score);
		expect(short.filter((score) => score === 3).length).toBeGreaterThan(240);
	});

	it('counts words drawn by lot as words', () => {
		const scores = (words: number) => new Set(Array.from({ length: 60 }, () => check(generatePassphrase({ words, separator: '-', capitalize: true, number: false }).value).score));
		expect([...scores(5)]).toEqual([4]);
		expect([...scores(4)].every((score) => score >= 3)).toBe(true);
		expect(check('correct horse battery staple').score).toBe(3);
		expect(check('tiger-coffee-monday').score).toBe(2);
	});

	it('copes with odd and very long ones', () => {
		for (const password of ['a', ' ', '😀'.repeat(60), 'ab'.repeat(5000), '@$4!'.repeat(500), '0'.repeat(9999), '\0\n\t']) {
			const { score, guesses, parts } = check(password);
			expect(score).toBeLessThan(3);
			expect(guesses).toBeGreaterThan(0);
			expect(parts.at(-1)!.to).toBeLessThanOrEqual(password.length);
		}
		expect(check(generatePassword({ ...full, length: 256 }).value)).toMatchObject({ score: 4 });
	});
});
