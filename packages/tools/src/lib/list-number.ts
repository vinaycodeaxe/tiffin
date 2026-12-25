const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const ORDINALS: Record<string, string> = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' };
const HAN = '〇一二三四五六七八九';
const ALPHABETS: Record<string, string> = {
	lowerLetter: 'abcdefghijklmnopqrstuvwxyz', upperLetter: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
	russianLower: 'абвгдежзиклмнопрстуфхцчшщыэюя', russianUpper: 'АБВГДЕЖЗИКЛМНОПРСТУФХЦЧШЩЫЭЮЯ',
	arabicAlpha: 'أبتثجحخدذرزسشصضطظعغفقكلمنهوي', arabicAbjad: 'أبجدهوزحطيكلمنسعفصقرشتثخذضظغ', hebrew2: 'אבגדהוזחטיכלמנסעפצקרשת',
	ganada: '가나다라마바사아자차카타파하', chosung: 'ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎ',
	aiueoFullWidth: 'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン', irohaFullWidth: 'イロハニホヘトチリヌルヲワカヨタレソツネナラムウヰノオクヤマケフコエテアサキユメミシヱヒモセスン',
	ideographTraditional: '甲乙丙丁戊己庚辛壬癸', ideographZodiac: '子丑寅卯辰巳午未申酉戌亥'
};
/** The digit 0 of number systems that otherwise work like ours. */
const DIGITS: Record<string, number> = { hindiNumbers: 0x966, thaiNumbers: 0xe50, decimalFullWidth: 0xff10, decimalFullWidth2: 0xff10 };
/** The 1 of numbers from 1 to 20 that are one character each. */
const ENCLOSED: Record<string, number> = { decimalEnclosedCircle: 0x2460, decimalEnclosedCircleChinese: 0x2460, decimalEnclosedParen: 0x2474, decimalEnclosedFullstop: 0x2488 };

/** After the last letter comes the first one twice: z, aa, bb. */
function letters(n: number, alphabet: string): string {
	const all = [...alphabet];
	return n > 0 && n < 5000 ? all[(n - 1) % all.length]!.repeat(Math.ceil(n / all.length)) : String(n);
}

function roman(n: number): string {
	const table: [number, string][] = [
		[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'],
		[50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']
	];
	let out = '';
	for (const [value, letter] of table)
		while (n >= value) {
			out += letter;
			n -= value;
		}
	return out;
}

/** 21 as 二十一. Chinese says "one hundred" where Japanese and Korean say "hundred". */
function han(n: number, one: boolean): string {
	if (n < 1 || n > 9999) return String(n);
	let out = '';
	for (const [value, unit] of [[1000, '千'], [100, '百'], [10, '十']] as const) {
		const digit = Math.floor(n / value) % 10;
		if (digit) out += `${digit > 1 || (one && value > 10) || (one && out) ? HAN[digit] : ''}${unit}`;
		else if (one && out && n % value && !out.endsWith('〇')) out += '〇';
	}
	return out + (n % 10 ? HAN[n % 10] : '');
}

function hebrew(n: number): string {
	if (n < 1 || n > 499) return String(n);
	const rest = n % 100;
	const small = rest === 15 ? 'טו' : rest === 16 ? 'טז' : `${' יכלמנסעפצ'[Math.floor(rest / 10)]}${' אבגדהוזחט'[rest % 10]}`;
	return `${' קרשת'[Math.floor(n / 100)]}${small}`.replace(/ /g, '');
}

function inWords(n: number): string {
	if (n < 20) return ONES[n]!;
	if (n < 100) return `${TENS[Math.floor(n / 10) - 2]}${n % 10 ? `-${ONES[n % 10]}` : ''}`;
	return n < 1000 ? `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` ${inWords(n % 100)}` : ''}` : String(n);
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** A list item's number the way Word and PowerPoint write it. Formats that aren't known here come out as digits. */
export function formatListNumber(n: number, format = 'decimal'): string {
	if (ALPHABETS[format]) return letters(n, ALPHABETS[format]);
	if (DIGITS[format]) return String(n).replace(/\d/g, (digit) => String.fromCodePoint(DIGITS[format]! + Number(digit)));
	if (ENCLOSED[format]) return n >= 1 && n <= 20 ? String.fromCodePoint(ENCLOSED[format] + n - 1) : String(n);
	switch (format) {
		case 'none':
			return '';
		case 'lowerRoman':
			return roman(n);
		case 'upperRoman':
			return roman(n).toUpperCase();
		case 'decimalZero':
			return String(n).padStart(2, '0');
		case 'numberInDash':
			return `- ${n} -`;
		case 'hebrew1':
			return hebrew(n);
		case 'ordinal':
			return `${n}${/1\d$/.test(String(n)) ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;
		case 'cardinalText':
			return capital(inWords(n));
		case 'ordinalText':
			return capital(inWords(n).replace(/[a-z]+$/, (word) => ORDINALS[word] ?? (word.endsWith('y') ? `${word.slice(0, -1)}ieth` : `${word}th`)));
		case 'chineseCounting':
		case 'chineseCountingThousand':
		case 'taiwaneseCounting':
		case 'taiwaneseCountingThousand':
			return han(n, true);
		case 'japaneseCounting':
			return han(n, false);
		case 'ideographDigital':
		case 'japaneseDigitalTenThousand':
		case 'taiwaneseDigital':
		case 'koreanDigital2':
			return String(n).replace(/\d/g, (digit) => HAN[Number(digit)]!);
		default:
			return String(n);
	}
}
