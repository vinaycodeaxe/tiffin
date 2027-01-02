/** Morse signals: each character with its signal, in which “.” is short and “-” is long. A gap in a signal is one between letters. */
export type Signals = readonly (readonly [character: string, signal: string])[];

const pairs = (text: string): Signals => {
	const parts = text.trim().split(/\s+/);
	return Array.from({ length: parts.length / 2 }, (_, i) => [parts[2 * i]!, parts[2 * i + 1]!] as const);
};

/** International Morse code, Recommendation ITU-R M.1677-1. */
export const LETTERS = pairs(
	'A .- B -... C -.-. D -.. E . F ..-. G --. H .... I .. J .--- K -.- L .-.. M -- N -. O --- P .--. Q --.- R .-. S ... T - U ..- V ...- W .-- X -..- Y -.-- Z --..'
);
export const DIGITS = pairs('1 .---- 2 ..--- 3 ...-- 4 ....- 5 ..... 6 -.... 7 --... 8 ---.. 9 ----. 0 -----');
export const SIGNS = pairs(`. .-.-.- , --..-- : ---... ? ..--.. ' .----. - -....- / -..-. ( -.--. ) -.--.- " .-..-. = -...- + .-.-. @ .--.-.`);
/** Signals for what people say about a message, from the same recommendation. SOS is sent without gaps, too. */
export const PROCEDURES = pairs('<KA> -.-.- <AS> .-... <SN> ...-. <HH> ........ <SK> ...-.- <SOS> ...---...');

/**
 * In use, but not in the recommendation. Of these, only É is in it. Where letters of several languages share a signal, the
 * most common one comes first, and a signal that's read becomes that one.
 */
export const MORE_SIGNS = pairs('! -.-.-- & .-... ; -.-.-. _ ..--.- $ ...-..- ¿ ..-.- ¡ --...-');
export const MARKED = pairs(
	'É ..-.. È .-..- À .--.- Ç -.-.. Ä .-.- Ö ---. Ü ..-- Ñ --.-- Å .--.- Ø ---. Æ .-.- Ð ..--. Þ .--.. Š ---- Ą .-.- Ć -.-.. Ę ..-.. Ł .-..- Ń --.-- Ó ---. Ś ...-... Ź --..-. Ż --..- Đ ..-.. Ĉ -.-.. Ĝ --.-. Ĥ ---- Ĵ .---. Ŝ ...-. Ŭ ..--'
);
export const CYRILLIC = pairs(
	'А .- Б -... В .-- Г --. Д -.. Е . Ж ...- З --.. И .. Й .--- К -.- Л .-.. М -- Н -. О --- П .--. Р .-. С ... Т - У ..- Ф ..-. Х .... Ц -.-. Ч ---. Ш ---- Щ --.- Ъ --.-- Ы -.-- Ь -..- Э ..-.. Ю ..-- Я .-.- Ё . І .. Ї .---. Є ..-.. Ґ --.'
);
export const GREEK = pairs(
	'Α .- Β -... Γ --. Δ -.. Ε . Ζ --.. Η .... Θ -.-. Ι .. Κ -.- Λ .-.. Μ -- Ν -. Ξ -..- Ο --- Π .--. Ρ .-. Σ ... Τ - Υ -.-- Φ ..-. Χ ---- Ψ --.- Ω .--'
);
export const ARABIC = pairs(
	'ا .- ب -... ت - ث -.-. ج .--- ح .... خ --- د -.. ذ --.. ر .-. ز ---. س ... ش ---- ص -..- ض ...- ط ..- ظ -.-- ع .-.- غ --. ف ..-. ق --.- ك -.- ل .-.. م -- ن -. ه ..-.. و .-- ي .. ء .'
);
export const HEBREW = pairs('א .- ב -... ג --. ד -.. ה --- ו . ז --.. ח .... ט ..- י .. כ -.- ל .-.. מ -- נ -. ס -.-. ע .--- פ .--. צ .-- ק --.- ר .-. ש ... ת -');

/**
 * The code of the Indian telegraph service for Hindi and Marathi, as Ashok R. Kelkar printed it in “Telegraph code for
 * Marathi” (1967). A sign is one Latin letter, or two after E, I or T. Its four signals for whole words are left out, as
 * nobody can tell them from two letters.
 */
const TELEGRAPH =
	'अ TA आ IA इ TD ई ID उ TU ऊ IU ए TF ऐ IF ओ TO औ IO ा A ि D ी ED ु U ू EU े F ै EF ो O ौ EO ृ Ö ं EN ँ IN ः EA ़ TÖ ' +
	'क K ख EK ग G घ EG ङ EV च C छ EC ज J झ EJ ञ EL ट Ä ठ EÄ ड Ü ढ EÜ ण EM त W थ EW द Z ध EZ न N प P फ EP ब B भ EB म M य Y र R ल L व V श ES ष EH स S ह H ळ EY ' +
	'क् TK ख् IK ग् TG घ् IG ङ् IV च् TC छ् IC ज् TJ झ् IJ ञ् IL ट् TÄ ठ् IÄ ड् TÜ ढ् IÜ ण् IM त् TW थ् IW द् TZ ध् IZ न् TN प् TP फ् IP ब् TB भ् IB म् TM य् TY र् TR ल् TL व् TV श् IS ष् IH स् TS ह् TH ळ् IY ' +
	'क्ष Q क्ष् TQ त्र EQ त्र् IQ ज्ञ X ज्ञ् TX श्र EX श्र् IX';
const latin = new Map([...LETTERS, ...MARKED]);
export const DEVANAGARI: Signals = pairs(TELEGRAPH).map(([sign, letters]) => [sign, Array.from(letters, (letter) => latin.get(letter)!).join(' ')]);

export const ALPHABETS = { latin: LETTERS, cyrillic: CYRILLIC, greek: GREEK, arabic: ARABIC, hebrew: HEBREW, devanagari: DEVANAGARI };
export type Alphabet = keyof typeof ALPHABETS;
const SCRIPTS: [Alphabet, RegExp][] = [
	['cyrillic', /\p{Script=Cyrillic}/u],
	['greek', /\p{Script=Greek}/u],
	['arabic', /\p{Script=Arabic}/u],
	['hebrew', /\p{Script=Hebrew}/u],
	['devanagari', /\p{Script=Devanagari}/u],
	['latin', /\p{Script=Latin}/u]
];
/** The alphabet of a text's first letter. */
export function alphabetOf(text: string): Alphabet | undefined {
	for (const sign of text) for (const [alphabet, test] of SCRIPTS) if (test.test(sign)) return alphabet;
}

const SPACED = /\s*[/|\n]\s*|\s{3,}/;
/** Signals as somebody wrote them, in words and letters: with ·, • or * as short, – or _ as long, and /, | or a wide gap between words. */
export const readSignals = (text: string): string[][] =>
	text
		.replace(/[·•∙⋅●*]/g, '.')
		.replace(/[‐-―−_]/g, '-')
		.trim()
		.split(SPACED)
		.map((word) => word.split(/\s+/).filter(Boolean))
		.filter((word) => word.length);

const everything = new Map<string, string>([...LETTERS, ...DIGITS, ...SIGNS, ...MORE_SIGNS, ...PROCEDURES, ...MARKED, ...CYRILLIC, ...GREEK, ...ARABIC, ...HEBREW, ...DEVANAGARI]);
/** Written in another way, but the same when it's sent. */
const SAME: Record<string, string> = { ß: 'SS', Œ: 'OE', '’': "'", '‘': "'", '“': '"', '”': '"', '„': '"', '«': '"', '»': '"', '–': '-', '—': '-', '−': '-', '…': '...', '×': 'X', '؟': '?', '،': ',', '؛': ';', '।': '.', ς: 'Σ', ך: 'כ', ם: 'מ', ן: 'נ', ף: 'פ', ץ: 'צ', ى: 'ي', ی: 'ي', ک: 'ك', ہ: 'ه' };
const LONGEST = Math.max(...Array.from(everything.keys(), (sign) => sign.length));

export interface Sent {
	/** What stands in the text. */
	text: string;
	/** Its signals: mostly one, and none for a character that has no signal. */
	signals: string[];
}
/** Ukrainian has И and І, and its И is sent as the Russian Ы. */
const ukrainian = (text: string) => /[іїєґ]/i.test(text) && !/[ыэъё]/i.test(text);
const UKRAINIAN = pairs('И -.-- І .. Є ..-..');
/** A signal that no letter has, as `decode` writes it. Up to five dots are always a letter, so “[...]” is only what somebody left out. */
const RAW = /(\[(?!\.{1,5}\])[.-]+\])/;
/** A text in words and characters, each with its signal. */
export function encode(text: string): Sent[][] {
	const own = new Map(ukrainian(text) ? UKRAINIAN : []);
	const word = (part: string): Sent[] => {
		const out: Sent[] = [];
		// Composed first, so that Ö is one sign. Then upper case, except for what would grow: ß.
		const signs = Array.from(part.normalize('NFC'), (sign) => (sign.toUpperCase().length > sign.length ? sign : sign.toUpperCase()));
		for (let at = 0; at < signs.length; ) {
			let found = false;
			for (let length = Math.min(LONGEST, signs.length - at); length && !found; length--) {
				const sign = signs.slice(at, at + length).join('');
				const signal = own.get(sign) ?? everything.get(sign);
				if (signal === undefined) continue;
				out.push({ text: sign, signals: signal.split(' ') });
				at += length;
				found = true;
			}
			if (found) continue;
			const sign = signs[at++]!;
			// Without its marks, or written differently. Vowel signs of Arabic and Hebrew have no signal and aren't needed.
			const plain = SAME[sign] ?? sign.normalize('NFD').replace(/\p{M}/gu, '');
			const parts = Array.from(plain, (letter) => everything.get(letter));
			if (plain && parts.every((signal) => signal !== undefined)) out.push({ text: sign, signals: parts as string[] });
			else if (plain || !/\p{M}/u.test(sign)) out.push({ text: sign, signals: [] });
		}
		return out;
	};
	return text
		.trim()
		.split(/\s+/)
		.filter(Boolean)
		.map((part) => part.split(RAW).flatMap((piece) => (RAW.test(piece) ? [{ text: piece, signals: [piece.slice(1, -1)] }] : word(piece))));
}
/** The signals as text: letters with a gap, words with a slash. What has no signal stays, in brackets. */
export const written = (words: Sent[][]): string =>
	words.map((word) => word.map(({ text, signals }) => (signals.length ? signals.join(' ') : `[${text}]`)).join(' ')).join(' / ');
/** Characters without a signal, each once. */
export const without = (words: Sent[][]): string[] => [...new Set(words.flat().flatMap(({ text, signals }) => (signals.length ? [] : [text])))];

const reverse = (signals: Signals) => new Map([...signals].reverse().map(([character, signal]) => [signal, character]));
const common = reverse([...DIGITS, ...SIGNS, ...MORE_SIGNS, ...PROCEDURES]);
const byAlphabet = Object.fromEntries(
	Object.entries(ALPHABETS).map(([alphabet, signals]) => [alphabet, new Map([...(alphabet === 'latin' ? reverse(MARKED) : []), ...common, ...reverse(signals)])])
) as Record<Alphabet, Map<string, string>>;

const FINAL: Record<string, string> = { כ: 'ך', מ: 'ם', נ: 'ן', פ: 'ף', צ: 'ץ' };

/**
 * Signals as a text in one alphabet, as the same signal is another letter in each. What no letter has stays, in brackets.
 * `like` is what the text was before. Otherwise, only the signal of Ї shows that it's Ukrainian.
 */
export function decode(code: string, alphabet: Alphabet = 'latin', like = ''): { text: string; unknown: string[] } {
	const unknown = new Set<string>();
	const isUkrainian = alphabet === 'cyrillic' && (ukrainian(like) || /(?:^|\s)\.---\.(?:\s|$)/.test(code));
	const signs = isUkrainian ? new Map([...byAlphabet.cyrillic, ...reverse(UKRAINIAN)]) : byAlphabet[alphabet];
	const words = readSignals(code.replace(/\[[^\]]*\]/g, (kept) => kept.replace(/\s/g, ''))).map((word) => {
		let out = '';
		for (let at = 0; at < word.length; at++) {
			const signal = word[at]!;
			const pair = alphabet === 'devanagari' && at + 1 < word.length ? signs.get(`${signal} ${word[at + 1]}`) : undefined;
			if (pair) at++;
			const sign = pair ?? signs.get(signal) ?? /^\[(.+)\]$/.exec(signal)?.[1];
			if (!sign) unknown.add(signal);
			out += sign ?? `[${signal}]`;
		}
		// Five Hebrew letters look different at the end of a word.
		return alphabet === 'hebrew' ? out.replace(/[כמנפצ](?![\p{L}])/gu, (letter) => FINAL[letter]!) : out;
	});
	return { text: words.join(' ').normalize('NFC'), unknown: [...unknown] };
}
