import { describe, expect, it } from 'vitest';
import { groupDigits, numberLines, numberWords, readNumber, type WordOptions } from '../src/lib/number-words';
import { rupeesInWords } from '../src/lib/numwords';

const options = (over: Partial<WordOptions> = {}): WordOptions => ({ language: 'en', grouping: 'indian', style: 'number', currency: 'INR', letters: 'sentence', ...over });
const say = (text: string, over?: Partial<WordOptions>) => numberWords(readNumber(text), options(over));

describe('number to words', () => {
	it('uses lakh and crore or million and billion', () => {
		expect(say('12345678')).toBe('One crore twenty-three lakh forty-five thousand six hundred seventy-eight');
		expect(say('12345678', { grouping: 'international' })).toBe('Twelve million three hundred forty-five thousand six hundred seventy-eight');
		expect(say('0')).toBe('Zero');
		expect(say('007')).toBe('Seven');
	});

	it('keeps every digit of numbers too long for ordinary arithmetic', () => {
		expect(say('999999999999999999', { grouping: 'international', letters: 'title' })).toBe(
			'Nine Hundred Ninety-Nine Quadrillion Nine Hundred Ninety-Nine Trillion Nine Hundred Ninety-Nine Billion Nine Hundred Ninety-Nine Million Nine Hundred Ninety-Nine Thousand Nine Hundred Ninety-Nine'
		);
		expect(say('3300000000000')).toBe('Three lakh thirty thousand crore');
		expect(say('100000000000001')).toBe('One crore crore one');
		expect(() => say('1' + '0'.repeat(18))).toThrow(/18 digits/);
	});

	it('writes Hindi with its own words to 99 and its larger places', () => {
		const hi = (text: string, over?: Partial<WordOptions>) => say(text, { language: 'hi', ...over });
		expect(hi('12345678')).toBe('एक करोड़ तेईस लाख पैंतालीस हजार छह सौ अठहत्तर');
		expect(hi('100')).toBe('एक सौ');
		// Spellings the Central Hindi Directorate chose where several are in use.
		expect(['53', '63', '88', '95', '99'].map((n) => hi(n))).toEqual(['तिरपन', 'तिरसठ', 'अठासी', 'पचानवे', 'निन्यानवे']);
		expect(hi('987654321098765432')).toBe('नौ शंख सतासी पद्म पैंसठ नील तैंतालीस खरब इक्कीस अरब नौ करोड़ सतासी लाख पैंसठ हजार चार सौ बत्तीस');
		expect(hi('2500000', { grouping: 'international' })).toBe('दो मिलियन पाँच सौ हजार');
		expect(hi('-3.05')).toBe('ऋण तीन दशमलव शून्य पाँच');
	});

	it('reads decimals digit by digit and never rounds money', () => {
		expect(say('3.140')).toBe('Three point one four zero');
		expect(say('.5')).toBe('Zero point five');
		expect(say('-0.0')).toBe('Zero point zero');
		expect(say('1250.5', { style: 'currency' })).toBe('One thousand two hundred fifty rupees and fifty paise');
		expect(say('1.01', { style: 'currency' })).toBe('One rupee and one paisa');
		expect(say('0.75', { style: 'currency', currency: 'GBP' })).toBe('Seventy-five pence');
		expect(say('10.500', { style: 'currency', currency: 'USD' })).toBe('Ten dollars and fifty cents');
		expect(() => say('10.505', { style: 'currency' })).toThrow(/two decimal places/);
	});

	it('writes cheque amounts the way invoices here already do', () => {
		for (const amount of [1234567.5, 1, 0, 0.25, 100000, 98765432.1])
			expect(say(amount.toFixed(2), { style: 'cheque', letters: 'title' })).toBe(rupeesInWords(amount));
		expect(say('1250', { style: 'cheque', currency: 'USD', letters: 'upper' })).toBe('ONE THOUSAND TWO HUNDRED FIFTY DOLLARS ONLY');
		expect(say('5001.50', { style: 'cheque', language: 'hi' })).toBe('रुपये पाँच हजार एक और पचास पैसे मात्र');
		expect(() => say('-5', { style: 'cheque' })).toThrow(/negative/);
	});

	it('reads the ways amounts are typed, and questions ambiguous commas', () => {
		const read = (text: string) => {
			const { negative, whole, fraction } = readNumber(text);
			return `${negative ? '-' : ''}${whole}${fraction && '.' + fraction}`;
		};
		for (const [text, value] of [['₹ 12,34,567.50', '1234567.50'], ['Rs. 5,000/-', '5000'], ['1,234,567', '1234567'], ['−१२,३४५', '-12345'], ['12 34 567', '1234567'], ['$0.99', '0.99'], ['5.', '5'], ['1 500', '1500'], ['- 12', '-12'], ['Rs 1,250 /-', '1250']])
			expect(read(text!), text).toBe(value);
		// Two numbers on one line, as pasted from a table or a numbered list, never become one amount.
		for (const text of ['1\t1500', '1500 2500', '1. 1500', '1\t500', '12  500']) expect(() => readNumber(text), text).toThrow(/own line/);
		for (const text of ['1, 2, 3', '12,34', '1,2345', '12.3.4', 'ten', '', '-', '1e5', '0x10']) expect(() => readNumber(text), text).toThrow();
	});

	it('groups digits in both systems', () => {
		expect(['999', '1000', '100000', '1234567890'].map((n) => groupDigits(n, 'indian'))).toEqual(['999', '1,000', '1,00,000', '1,23,45,67,890']);
		expect(groupDigits('1234567890', 'international')).toBe('1,234,567,890');
	});

	it('converts a list line by line, keeping good lines when one is wrong', () => {
		const lines = numberLines('1,00,000\r\n\nabc\n−2.5\n', options({ letters: 'title' }));
		expect(lines).toMatchObject([
			{ input: '1,00,000', digits: '1,00,000', words: 'One Lakh' },
			{ input: 'abc', error: expect.stringContaining('digits') },
			{ digits: '−2.5', words: 'Minus Two Point Five' }
		]);
		expect(() => numberLines('1\n'.repeat(501), options())).toThrow(/500/);
	});
});
