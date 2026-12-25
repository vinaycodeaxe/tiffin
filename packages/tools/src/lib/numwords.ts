/** Numbers in words, in the Indian (lakh/crore) and international (million/billion) systems. */
import { phrase, ToolError } from '@tiffin/core';

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

function below100(n: number): string {
	if (n < 20) return ONES[n]!;
	const t = TENS[Math.floor(n / 10)]!;
	return n % 10 ? `${t}-${ONES[n % 10]}` : t;
}

function below1000(n: number): string {
	const h = Math.floor(n / 100);
	const rest = n % 100;
	return [h ? `${ONES[h]} hundred` : '', rest ? below100(rest) : ''].filter(Boolean).join(' ');
}

function integer(n: number): number {
	if (!Number.isFinite(n) || Math.abs(n) > Number.MAX_SAFE_INTEGER) throw new RangeError('Number too large to spell out.');
	return Math.trunc(Math.abs(n));
}

/** 12345678 → "one crore twenty-three lakh forty-five thousand six hundred seventy-eight" (whole part only). */
export function wordsIndian(value: number): string {
	const n = integer(value);
	if (n === 0) return 'zero';
	const crore = Math.floor(n / 1e7);
	const lakh = Math.floor((n % 1e7) / 1e5);
	const thousand = Math.floor((n % 1e5) / 1e3);
	const rest = n % 1e3;
	const parts = [
		crore ? `${wordsIndian(crore)} crore` : '',
		lakh ? `${below100(lakh)} lakh` : '',
		thousand ? `${below100(thousand)} thousand` : '',
		rest ? below1000(rest) : ''
	];
	return (value < 0 ? 'minus ' : '') + parts.filter(Boolean).join(' ');
}

const SCALES = ['', 'thousand', 'million', 'billion', 'trillion', 'quadrillion'];

/** 12345678 → "twelve million three hundred forty-five thousand six hundred seventy-eight". */
export function wordsInternational(value: number): string {
	let n = integer(value);
	if (n === 0) return 'zero';
	const parts: string[] = [];
	for (let i = 0; n > 0; i++) {
		const group = n % 1000;
		if (group) parts.unshift(SCALES[i] ? `${below1000(group)} ${SCALES[i]}` : below1000(group));
		n = Math.floor(n / 1000);
	}
	return (value < 0 ? 'minus ' : '') + parts.join(' ');
}

export const title = (s: string) => s.replace(/(^|[\s-])([a-z])/g, (_, sep: string, c: string) => sep + c.toUpperCase());

/** Cheque style: 1234567.5 → "Rupees Twelve Lakh Thirty-Four Thousand Five Hundred Sixty-Seven and Fifty Paise Only". */
export function rupeesInWords(amount: number): string {
	const paiseTotal = Math.round(Math.abs(amount) * 100);
	const rupees = Math.floor(paiseTotal / 100);
	const paise = paiseTotal % 100;
	const r = rupees ? `Rupees ${title(wordsIndian(rupees))}` : '';
	const p = paise ? `${title(below100(paise))} Paise` : '';
	const body = r && p ? `${r} and ${p}` : r || p || 'Rupees Zero';
	return `${amount < 0 ? 'Minus ' : ''}${body} Only`;
}

/** Spell out the digits after the decimal point: 3.14 → "three point one four". */
export function withDecimals(value: number, words: (n: number) => string): string {
	const s = Math.abs(value).toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 10 });
	const [whole = '0', frac = ''] = s.split('.');
	const text = words(Number(whole));
	const spoken = frac ? `${text} point ${[...frac].map((d) => ONES[Number(d)]).join(' ')}` : text;
	return value < 0 ? `minus ${spoken}` : spoken;
}

const ROMAN: [number, string][] = [
	[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'],
	[40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']
];

/** Parse plain numbers, canonical Roman numerals or English ordinals by round-tripping the spelling. */
export function numberForms(text: string) {
	if (text.length > 32) throw new ToolError('Enter a number or numeral from 1 to 3999.');
	const input = text.trim().toUpperCase();
	const digits = /^(\d{1,4})(ST|ND|RD|TH)?$/.exec(input);
	let n = 0;
	if (digits) n = Number(digits[1]);
	else {
		let tail = input;
		for (const [value, symbol] of ROMAN) {
			while (tail.startsWith(symbol)) {
				n += value;
				tail = tail.slice(symbol.length);
			}
		}
		if (tail) throw new ToolError('Use a whole number, an ordinal like 21st or a Roman numeral like XIV.');
	}
	if (!n || n > 3999) throw new ToolError('Enter a number or numeral from 1 to 3999.');
	let roman = '';
	let rest = n;
	for (const [value, symbol] of ROMAN) {
		roman += symbol.repeat(Math.floor(rest / value));
		rest %= value;
	}
	if (!digits && input !== roman) throw new ToolError('Use standard Roman numeral order, e.g. IV for 4 and IX for 9.');
	const teens = n % 100 >= 11 && n % 100 <= 13;
	const suffix = teens ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
	if (digits?.[2] && digits[2] !== suffix.toUpperCase()) throw new ToolError(phrase('Use {count}{suffix} for this ordinal.', { count: n, suffix }));
	return { number: n, roman, ordinal: `${n}${suffix}` };
}

export interface NumberScale {
	id: string;
	label: string;
	value: number;
}

/** Named quantities for converting between the Indian and international systems. */
export const SCALES_TABLE: NumberScale[] = [
	{ id: 'one', label: 'Ones', value: 1 },
	{ id: 'hundred', label: 'Hundred', value: 1e2 },
	{ id: 'thousand', label: 'Thousand', value: 1e3 },
	{ id: 'lakh', label: 'Lakh', value: 1e5 },
	{ id: 'million', label: 'Million', value: 1e6 },
	{ id: 'crore', label: 'Crore', value: 1e7 },
	{ id: 'arab', label: 'Arab (100 crore)', value: 1e9 },
	{ id: 'billion', label: 'Billion', value: 1e9 },
	{ id: 'kharab', label: 'Kharab (100 arab)', value: 1e11 },
	{ id: 'trillion', label: 'Trillion', value: 1e12 }
];

function scaleValue(id: string): number {
	const scale = SCALES_TABLE.find((s) => s.id === id);
	if (!scale) throw new Error(`Unknown number scale: ${id}`);
	return scale.value;
}

/** A count of a named quantity in ones: 2.5 crore → 25,000,000. */
export const inOnes = (value: number, scale: string): number => value * scaleValue(scale);

/** A count of one named quantity in another: 2.5 crore → 25 million. */
export const convertScale = (value: number, from: string, to: string): number => inOnes(value, from) / scaleValue(to);
