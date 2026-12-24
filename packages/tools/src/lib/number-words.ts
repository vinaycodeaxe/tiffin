/** Numbers in English or Hindi words from their digits, so long numbers and decimals stay exact. */
import { phrase, ToolError, type UiMessage } from '@tiffin/core';
import { title, wordsIndian, wordsInternational } from './numwords';

export type WordLanguage = 'en' | 'hi';
export type Grouping = 'indian' | 'international';
export type WordStyle = 'number' | 'currency' | 'cheque';
export type LetterCase = 'title' | 'sentence' | 'upper';

export interface WordOptions {
	language: WordLanguage;
	grouping: Grouping;
	style: WordStyle;
	currency: keyof typeof MONEY;
	/** English only: Devanagari has no capitals. */
	letters: LetterCase;
}

export const MAX_WHOLE = 18;
export const MAX_DECIMALS = 12;
export const MAX_NUMBERS = 500;

/**
 * Hindi has its own word for each number to 99. These are the spellings the Central Hindi Directorate sets in
 * देवनागरी लिपि एवं हिंदी वर्तनी का मानकीकरण, section 4.1 (chd.education.gov.in).
 */
const HINDI =
	'शून्य एक दो तीन चार पाँच छह सात आठ नौ दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस ' +
	'बीस इक्कीस बाईस तेईस चौबीस पच्चीस छब्बीस सत्ताईस अट्ठाईस उनतीस तीस इकतीस बत्तीस तैंतीस चौंतीस पैंतीस छत्तीस सैंतीस अड़तीस उनतालीस ' +
	'चालीस इकतालीस बयालीस तैंतालीस चौवालीस पैंतालीस छियालीस सैंतालीस अड़तालीस उनचास पचास इक्यावन बावन तिरपन चौवन पचपन छप्पन सत्तावन अट्ठावन उनसठ ' +
	'साठ इकसठ बासठ तिरसठ चौंसठ पैंसठ छियासठ सड़सठ अड़सठ उनहत्तर सत्तर इकहत्तर बहत्तर तिहत्तर चौहत्तर पचहत्तर छिहत्तर सतहत्तर अठहत्तर उनासी ' +
	'अस्सी इक्यासी बयासी तिरासी चौरासी पचासी छियासी सतासी अठासी नवासी नब्बे इक्यानवे बानवे तिरानवे चौरानवे पचानवे छियानवे सत्तानवे अट्ठानवे निन्यानवे';
const HINDI_NUMBERS = HINDI.split(' ');

/** Places of the Hindi system above a thousand, each worth 100 of the one below it. */
const HINDI_PLACES: [number, string][] = [
	[17, 'शंख'], [15, 'पद्म'], [13, 'नील'], [11, 'खरब'], [9, 'अरब'], [7, 'करोड़'], [5, 'लाख'], [3, 'हजार']
];
const ENGLISH_SCALES = ['', 'thousand', 'million', 'billion', 'trillion', 'quadrillion'];
const HINDI_SCALES = ['', 'हजार', 'मिलियन', 'बिलियन', 'ट्रिलियन', 'क्वाड्रिलियन'];

type Unit = [one: string, many: string, minorOne: string, minorMany: string];
export const MONEY = {
	INR: { label: '₹ INR', en: ['rupee', 'rupees', 'paisa', 'paise'], hi: ['रुपया', 'रुपये', 'पैसा', 'पैसे'] },
	USD: { label: '$ USD', en: ['dollar', 'dollars', 'cent', 'cents'], hi: ['डॉलर', 'डॉलर', 'सेंट', 'सेंट'] },
	EUR: { label: '€ EUR', en: ['euro', 'euros', 'cent', 'cents'], hi: ['यूरो', 'यूरो', 'सेंट', 'सेंट'] },
	GBP: { label: '£ GBP', en: ['pound', 'pounds', 'penny', 'pence'], hi: ['पाउंड', 'पाउंड', 'पेनी', 'पेंस'] },
	AED: { label: 'AED', en: ['dirham', 'dirhams', 'fils', 'fils'], hi: ['दिरहम', 'दिरहम', 'फ़िल्स', 'फ़िल्स'] }
} satisfies Record<string, { label: string; en: Unit; hi: Unit }>;

export interface PlainNumber {
	negative: boolean;
	/** Digits without leading zeros. */
	whole: string;
	/** Digits after the point, exactly as written. */
	fraction: string;
}

const INDIAN_COMMAS = /^\d{1,2}(?:,\d{2})*,\d{3}$/;
const WESTERN_COMMAS = /^\d{1,3}(?:,\d{3})+$/;

/** Reads "12,34,567.50", "₹ 5,000/-", "Rs. 900", "−12" and Devanagari digits. */
export function readNumber(text: string): PlainNumber {
	if (text.length > 80) throw new ToolError('This line is too long for one number.');
	const s = text
		.replace(/[\u0966-\u096f]/g, (d) => String(d.charCodeAt(0) - 0x966))
		.trim()
		.replace(/^([-−–+]?)\s*(?:₹|rs\.?|inr|\$|usd|€|eur|£|gbp|aed)?\s*/i, '$1')
		.replace(/\s*\/[-−–=]*$/, '')
		// A space between digits can only stand for a comma: "1 1500" is two numbers, not 11,500.
		.replace(/(\d)[ \u00a0\u2009\u202f](?=\d)/g, '$1,');
	const m = /^([-−–+]?)([\d,]*)(?:\.(\d*))?$/.exec(s);
	const digits = m?.[2] ?? '';
	const fraction = m?.[3] ?? '';
	const grouped = !digits.includes(',') || INDIAN_COMMAS.test(digits) || WESTERN_COMMAS.test(digits);
	if (!grouped || /\d\.?\s+\d/.test(s)) throw new ToolError('Check the commas, or put each number on its own line.');
	if (!m || (!digits && !fraction)) throw new ToolError('Enter digits, e.g. 1,25,000 or 1250.75.');
	const whole = digits.replace(/,/g, '').replace(/^0+(?=\d)/, '') || '0';
	if (whole.length > MAX_WHOLE) throw new ToolError(phrase('Use up to {count} digits before the decimal point.', { count: MAX_WHOLE }));
	if (fraction.length > MAX_DECIMALS) throw new ToolError(phrase('Use up to {count} digits after the decimal point.', { count: MAX_DECIMALS }));
	const zero = !/[1-9]/.test(whole + fraction);
	return { negative: !!m[1] && m[1] !== '+' && !zero, whole, fraction };
}

/** 1234567 → "12,34,567" or "1,234,567". */
export function groupDigits(whole: string, grouping: Grouping): string {
	const tail = whole.slice(-3);
	const head = whole.slice(0, -3);
	if (!head) return tail;
	return `${head.replace(grouping === 'indian' ? /\B(?=(?:\d{2})+$)/g : /\B(?=(?:\d{3})+$)/g, ',')},${tail}`;
}

function english(n: bigint, grouping: Grouping): string {
	if (grouping === 'indian') {
		// Above 99 lakh the count of crores is itself spelt out: 1,00,000 crore is "one lakh crore".
		const crore = n / 10_000_000n;
		const rest = Number(n % 10_000_000n);
		if (!crore) return wordsIndian(rest);
		return `${english(crore, grouping)} crore${rest ? ` ${wordsIndian(rest)}` : ''}`;
	}
	return thousands(n, ENGLISH_SCALES, wordsInternational);
}

function thousands(n: bigint, scales: string[], say: (n: number) => string): string {
	if (!n) return say(0);
	const parts: string[] = [];
	for (let i = 0; n; i++, n /= 1000n) {
		const group = Number(n % 1000n);
		if (group) parts.unshift(`${say(group)}${scales[i] ? ` ${scales[i]}` : ''}`);
	}
	return parts.join(' ');
}

function hindiBelow1000(n: number): string {
	const hundreds = Math.floor(n / 100);
	const rest = n % 100;
	return [hundreds ? `${HINDI_NUMBERS[hundreds]} सौ` : '', rest || !hundreds ? HINDI_NUMBERS[rest]! : ''].filter(Boolean).join(' ');
}

function hindi(n: bigint, grouping: Grouping): string {
	if (grouping === 'international') return thousands(n, HINDI_SCALES, hindiBelow1000);
	const parts: string[] = [];
	for (const [zeros, place] of HINDI_PLACES) {
		const size = 10n ** BigInt(zeros);
		const count = Number(n / size);
		n %= size;
		if (count) parts.push(`${HINDI_NUMBERS[count]} ${place}`);
	}
	if (n || !parts.length) parts.push(hindiBelow1000(Number(n)));
	return parts.join(' ');
}

function dressed(text: string, { language, letters }: WordOptions): string {
	if (language === 'hi') return text;
	if (letters === 'upper') return text.toUpperCase();
	return letters === 'title' ? title(text).replace(' And ', ' and ') : text.charAt(0).toUpperCase() + text.slice(1);
}

export function numberWords(number: PlainNumber, options: WordOptions): string {
	const { language, grouping, style } = options;
	const hi = language === 'hi';
	const say = (n: bigint) => (hi ? hindi(n, grouping) : english(n, grouping));
	const whole = BigInt(number.whole);
	const minus = number.negative ? (hi ? 'ऋण ' : 'minus ') : '';
	if (style === 'number') {
		const digits = [...number.fraction].map((d) => say(BigInt(d))).join(' ');
		return dressed(`${minus}${say(whole)}${digits ? ` ${hi ? 'दशमलव' : 'point'} ${digits}` : ''}`, options);
	}

	// Never round someone's money: an amount with more decimals isn't an amount in this currency.
	if (/[1-9]/.test(number.fraction.slice(2))) throw new ToolError('Use at most two decimal places for money.');
	if (style === 'cheque' && number.negative) throw new ToolError('A cheque amount cannot be negative.');
	const cents = BigInt(number.fraction.slice(0, 2).padEnd(2, '0'));
	const [one, many, minorOne, minorMany] = MONEY[options.currency][language];
	const and = hi ? 'और' : 'and';
	const part = cents ? `${say(cents)} ${cents === 1n ? minorOne : minorMany}` : '';
	const units = whole === 1n ? one : many;
	const amount = whole || !part ? `${say(whole)} ${units}` : '';
	if (style === 'currency') return dressed(`${minus}${[amount, part].filter(Boolean).join(` ${and} `)}`, options);
	// Indian cheques name rupees first; elsewhere the currency follows the amount.
	const lead = options.currency === 'INR' && amount ? `${many} ${say(whole)}` : amount;
	return dressed(`${[lead, part].filter(Boolean).join(` ${and} `)} ${hi ? 'मात्र' : 'only'}`, options);
}

export type NumberLine = { input: string; digits: string; words: string; error?: undefined } | { input: string; error: UiMessage };

/** One number per line; blank lines are skipped and a bad line doesn't stop the others. */
export function numberLines(text: string, options: WordOptions): NumberLine[] {
	const lines = text.split(/\r\n|\r|\n/).map((line) => line.trim()).filter(Boolean);
	if (lines.length > MAX_NUMBERS) throw new ToolError(phrase('Use up to {count} numbers at once.', { count: MAX_NUMBERS }));
	return lines.map((input) => {
		try {
			const number = readNumber(input);
			const digits = groupDigits(number.whole, options.grouping) + (number.fraction ? `.${number.fraction}` : '');
			return { input, digits: number.negative ? `−${digits}` : digits, words: numberWords(number, options) };
		} catch (e) {
			if (e instanceof ToolError) return { input, error: e.detail };
			throw e;
		}
	});
}
