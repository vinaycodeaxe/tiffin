/** Phone numbers in text, for the tools that take them out and those that suggest what to cover. */

export interface TextSpan {
	start: number;
	end: number;
}

// eslint-disable-next-line no-control-regex
export const isAscii = (text: string) => /^[\x00-\x7f]*$/.test(text);

/** Any script's digits, dashes and commas as ASCII ones. The length stays the same. */
export function toAscii(text: string): string {
	if (isAscii(text)) return text;
	return text
		.replace(/\p{Nd}/gu, (ch) => {
			const code = ch.codePointAt(0)!;
			if (code < 0x80) return ch;
			// Digits of a script are ten characters in a row.
			let zero = code;
			while (code - zero < 9 && /\p{Nd}/u.test(String.fromCodePoint(zero - 1))) zero--;
			return String(code - zero).padEnd(ch.length, '\ufe0f');
		})
		.replace(/[\u00ad\u2010-\u2015\u2212\ufe58\ufe63\uff0d]/g, '-')
		.replace(/[،，]/g, ',')
		.replace(/＋/g, '+');
}

export const digitsOf = (text: string) => toAscii(text).replace(/\D/g, '');

/** What can stand between two digits of a number: not a new line, but also what makes a digit an emoji. */
const GAP = '(?:[^\\S\\r\\n]|[().\\-\\ufe0f\\u20e3]){0,3}';
const NUMBER = new RegExp(`(?<!\\d)(?:\\+\\s?)?\\(?\\+?\\d(?:${GAP}\\d){6,}[\\ufe0f\\u20e3]*`, 'g');
const YEAR = '(?:19|20)\\d\\d';
const [DAYS, MONTHS] = ['(?:0?[1-9]|[12]\\d|3[01])', '(?:0?[1-9]|1[0-2])'];
const DATED = `(?:${YEAR}([-.])${MONTHS}\\1${DAYS}|${DAYS}([-.])${MONTHS}\\2${YEAR}|${MONTHS}([-.])${DAYS}\\3${YEAR})(?:\\s\\d{1,2}(?:\\.\\d\\d)?)?`;
const DATES = new RegExp(`^${DATED}(?:\\s?-?\\s?${DATED.replace(/\\([123])/g, (_, n: string) => `\\${Number(n) + 3}`)})?$`);
const MONEY = /(?:[₹$€£¥]|\b(?:rs|inr|usd|eur|gbp|aed)\b)\.?\s?$/i;

/** Every number someone could be called on. Rather one too many: only dates, prices and the names of WhatsApp's files are left out. */
export function possiblePhones(text: string): TextSpan[] {
	const found: TextSpan[] = [];
	const plain = toAscii(text);
	for (const { 0: match, index } of plain.matchAll(NUMBER)) {
		// A bracket around the whole number stays.
		const number = match.includes(')') ? match : match.replace('(', '');
		const end = index + match.length;
		const start = end - number.length;
		const [before, after] = [plain.slice(Math.max(0, start - 6), start), plain.slice(end, end + 5)];
		// “10:30 2023-08-13” matches from the minutes on.
		if (DATES.test(/[:.]$/.test(before) ? number.replace(/^\d\d\s/, '') : number)) continue;
		if (MONEY.test(before) && /^\d{7,9}(?:\.\d{1,2})?$/.test(number)) continue;
		// IMG-20230812-WA0003.jpg
		if (/[A-Z]{3}-$/.test(before) && /^-WA\d/.test(after)) continue;
		found.push({ start, end });
	}
	return found;
}

const TIME = '(?:[01]?\\d|2[0-3])[.][0-5]\\d';
/** Runs of digits that are something else, whatever stands around them. */
const NOT_PHONES = [
	// 20231225 and 20231225 143000, 2019-2024, and 10.30-11.30
	new RegExp(`^${YEAR}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\\d|3[01])(?:[\\s-]?(?:[01]\\d|2[0-3])(?:[0-5]\\d){1,2})?$`), new RegExp(`^${YEAR}\\s?-\\s?${YEAR}$`), new RegExp(`^(?:${TIME}[\\s-]{0,3})+$`),
	// 12.9715987 on a map, but not 080.23456789. And 192.168.100.200
	/^(?:0|[1-9]\d{0,2})\.\d+$/, /^(?:(?:1?\d?\d|2[0-4]\d|25[0-5])(?:\.|$)){4}$/,
	// Cards, and Amazon's order numbers
	/^\d{4}(?:[ -]\d{4}){3,}$/, /^\d{3}-\d{7}-\d{7}$/
];
const UUID = /[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}/gi;
/** Words before a number that say it's something else. An advertisement's “For orders 98765 43210” is a phone. */
const COUNTED = /(?:\b(?:order|invoice|inv|bill|receipt|challan|ticket|item|product|part|model|serial|batch|lot|tracking|docket)[\s_-]?(?:id|no|nr|num|number|code)\b|\b(?:pnr|sku|awb|isbn|imei)(?:[\s_-]?(?:no|number|code)\b)?|#)\.?\s?[:#=-]?\s?(?:is\s)?$/i;
/** What a number is joined to in a code, as in INV-2023001234 or the start of an IBAN. */
const CODE = /(?<![A-Za-z])(?:(?!PH|NO|WA)[A-Z]{2}|INV|ORD|ORDER|TXN|SKU|REF|BILL|RCPT|LOT|DOC|CASE|TKT|REQ|JOB|IMG|DSC|VID|PXL|SCAN|ISBN|PNR|AWB)[-_/]?$/;
const INDIAN_MOBILE = /^(?:0{0,2}91|0)?[6-9]\d{9}$/;

/** Phone numbers in a text, without what is clearly something else. */
export function findPhones(text: string): TextSpan[] {
	const plain = toAscii(text);
	const ids = [...text.matchAll(UUID)].map(({ index }) => index);
	return possiblePhones(text).flatMap((span) => {
		const number = plain.slice(span.start, span.end);
		const [before, after] = [plain.slice(Math.max(0, span.start - 30), span.start), plain.slice(span.end, span.end + 8)];
		if (NOT_PHONES.some((pattern) => pattern.test(number)) || ids.some((at) => span.start < at + 36 && span.end > at)) return [];
		if (!number.startsWith('+') && (COUNTED.test(before) || (CODE.test(before) && !INDIAN_MOBILE.test(number.replace(/\D/g, ''))))) return [];
		// Letters on both sides, and more digits after them, are part of a longer code.
		if (/[A-Za-z]$/.test(before) && /^[A-Za-z]/.test(after) && (/\d[A-Za-z]+$/.test(before) || /^[A-Za-z]+\d/.test(after))) return [];
		return apart(number).flatMap(([from, to]) => {
			const one = number.slice(from, to);
			const { length } = one.replace(/\D/g, '');
			// Without an area code, only 555-0132 is likely to be one.
			return (length >= 8 && length <= 15) || /^\d{3}[\s.-]\d{4}$/.test(one) ? [{ start: span.start + from, end: span.start + to }] : [];
		});
	});
}

/** “98765 43210 98765 43211” is two numbers: no number has more than 15 digits. */
function apart(number: string): [from: number, to: number][] {
	if (number.replace(/\D/g, '').length <= 15) return [[0, number.length]];
	const parts: [number, number][] = [];
	let digits = 0;
	for (const { 0: group, index } of number.matchAll(/\(?\d+\)?[\ufe0f\u20e3]*/g)) {
		if (!parts.length || digits >= 10) {
			parts.push([parts.length ? index : 0, index]);
			digits = 0;
		}
		parts.at(-1)![1] = index + group.length;
		digits += group.replace(/\D/g, '').length;
	}
	return parts;
}
