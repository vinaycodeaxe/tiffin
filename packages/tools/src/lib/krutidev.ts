/**
 * Hindi typed in Kruti Dev 010, a font that draws Devanagari on the codes of Latin letters, and back again.
 *
 * What each code draws was read off the font itself, in all four cuts, and compared with SIL's KrutiDev010.map (MIT,
 * github.com/silnrsi/wsresources). DevLys 010 has the same layout. test/krutidev.test.ts holds the whole table.
 */
import { graphemes } from './wrap';

/** What the result is in. */
export type Direction = 'unicode' | 'krutidev';
export const KRUTI_DEV = 'Kruti Dev 010';
/** Fonts for Unicode Hindi. Every Windows since 8 has the first, and the last is free. */
export const HINDI_FONTS = ['Nirmala UI', 'Mangal', 'Noto Sans Devanagari'] as const;

const HALANT = '\u094d';
const NUKTA = '\u093c';
const LOW_R = `${HALANT}र`;
const REPH = `र${HALANT}`;
const ZWNJ = '\u200c';
const ZWJ = '\u200d';

/** A bit of the result, and which characters of the source it comes from. */
export interface Piece {
	from: number;
	to: number;
	text: string;
}

export interface Converted {
	pieces: Piece[];
	/** Characters the other side has no equivalent for, kept as they are, with how often they occur. */
	unknown: Map<string, number>;
	/** Words where a curly quote was read as श or ष from the letters around it. */
	guesses: string[];
	/** Which of the words to keep there really were. */
	kept: string[];
}

export const textOf = ({ pieces }: Pick<Converted, 'pieces'>): string => pieces.map((p) => p.text).join('');

// ── What the font draws ────────────────────────────────────────────────────

/** Glyphs that draw what simpler keys draw together, or that the font has twice. The rest only sees the simple keys. */
const SAME: Record<string, string> = {
	'#': 'jq', ':': 'jw', ')': 'n~/k', '=': 'rz', J: "'kz", K: 'T¥', '{': 'D"', '|': 'n~;', '}': 'n~o',
	'‚': 'kW', '–': 'n`', '—': 'd`', '˜': 'n~Hk', '™': 'UU', '›': 'SZa', Ÿ: 'RR', '¢': 's', '£': '[kz', '§': '¤', '¨': 'ks', '©': 'kS', ª: 'z', '«': 'rz~',
	'®': 'ks', '±': 'Za', '´': '¥', Á: 'iz', Ã: 'bZ', Ä: '?k', Æ: 'fZ', Ç: 'fa', È: 'ha', É: 'fZa', Ê: 'hZ', Ë: '/', Ì: 'n~n', Í: 'V~V', Î: 'V~B', Ï: 'M~M',
	Ñ: 'd`', Ò: 'Hk', Ó: '~;', Ô: 'M~<', Ø: 'dz', Ù: 'RR', Ü: "'", Ý: 'Qz', à: 'ºu', á: 'º;', â: 'g`', ã: 'ºe', ä: 'Dr', æ: 'nz', ç: 'iz', è: '/',
	é: 'Uu', ê: 'V~V', ë: 'V~B', ì: 'M~M', í: 'n~n', î: '~;', ï: 'M~<', ð: 'B~B', ó: 'Lrz', ô: 'Dd', õ: 'SZa', ö: 'n~Hk', '÷': 'Ö', ù: 'n~e',
	// Not in Windows’ character set, so only files from elsewhere have it.
	'\x90': 'Hk'
};

const WHOLE: Record<string, string> = {
	d: 'क', x: 'ग', '³': 'ङ', p: 'च', N: 'छ', t: 'ज', '>': 'झ', '¥': 'ञ', V: 'ट', B: 'ठ', M: 'ड', '<': 'ढ', r: 'त', n: 'द', u: 'न', i: 'प', Q: 'फ', c: 'ब',
	e: 'म', ';': 'य', j: 'र', y: 'ल', G: 'ळ', o: 'व', l: 'स', g: 'ह'
};
/** Drawn without the bar that ends them. They join the next letter, and a bar (k) makes them whole. */
const HALF: Record<string, string> = {
	D: 'क', '[': 'ख', X: 'ग', '?': 'घ', P: 'च', T: 'ज', Ö: 'झ', '.': 'ण', R: 'त', F: 'थ', '/': 'ध', U: 'न', I: 'प', '¶': 'फ', C: 'ब', H: 'भ', E: 'म', '¸': 'य',
	Ú: 'र', Y: 'ल', O: 'व', "'": 'श', '"': 'ष', L: 'स', º: 'ह'
};
const VOWELS: Record<string, string> = { v: 'अ', b: 'इ', m: 'उ', Å: 'ऊ', _: 'ऋ', ',': 'ए' };
/** Keys that turn a vowel into another one. */
const GROWS: Record<string, Record<string, string>> = {
	अ: { k: 'आ', W: 'ॲ' }, आ: { k: 'आ', s: 'ओ', S: 'औ', W: 'ऑ' }, इ: { Z: 'ई' }, ई: { Z: 'ई' }, ए: { s: 'ऐ', S: 'ऐ', W: 'ऍ' }, ऐ: { s: 'ऐ', S: 'ऐ' }
};
const SIGNS: Record<string, string> = { k: 'ा', h: 'ी', q: 'ु', w: 'ू', '`': 'ृ', '¤': 'ॄ', s: 'े', S: 'ै', W: 'ॅ' };
/** The bar and a stroke above it are one sign, in whichever order they were typed. */
const JOINED: Record<string, Record<string, string>> = { 'ा': { s: 'ो', S: 'ौ', W: 'ॉ' }, 'े': { k: 'ो' }, 'ै': { k: 'ौ' }, 'ॅ': { k: 'ॉ' } };
const NASALS: Record<string, string> = { a: 'ं', '¡': 'ँ' };

const PUNCTUATION: Record<string, string> = {
	'!': '!', $: '+', '&': '-', '(': ';', '-': '.', '\u2010': '.', '@': '/', A: '।', '\\': '?', ']': ',', '·': 'ऽ', '\u2219': 'ऽ', '»': '÷', '¼': '(', '½': ')', '¾': '=',
	'¿': '{', À: '}', ø: '{', Û: '•', ñ: '॰',
	ƒ: '१', '„': '२', '…': '३', '†': '४', '‡': '५', ˆ: '६', '‰': '७', Š: '८', '‹': '९', Œ: '०', å: '०'
};
/** Straight marks that look the same on both sides of a word in most texts: which side they're on decides. */
const QUOTES: Record<string, [open: string, close: string]> = { '^': ['‘', '’'], '*': ['‘', '’'], Þ: ['“', '”'], ß: ['“', '”'] };
const CURLY = '‘’“”';
const LETTERS = new Set(Object.keys({ ...WHOLE, ...HALF, ...VOWELS, ...SIGNS, ...NASALS, f: 0, z: 0, Z: 0, '+': 0, '~': 0 }));
const JOINS = new Set(Object.keys({ ...WHOLE, ...HALF, k: 0 }));

/** Files made by older software can have Windows’ characters as control codes, or at the place for symbol fonts. */
const WINDOWS = '€\x81‚ƒ„…†‡ˆ‰Š‹Œ\x8dŽ\x8f\x90‘’“”•–—˜™š›œ\x9džŸ';
export function fontCharacter(c: string): string {
	let code = c.charCodeAt(0);
	if (code >= 0xf020 && code <= 0xf0ff) code -= 0xf000;
	return code >= 0x80 && code < 0xa0 ? WINDOWS[code - 0x80]! : c.charCodeAt(0) === code ? c : String.fromCharCode(code);
}

/**
 * Word turns ' into ’ while someone types, and releases of the font disagree on what that draws: श in some, ष in
 * others, and the same for the double ones. So the word decides. Before the bar is what comes before the quote.
 */
const SSA = new RegExp(
	[
		// ष्ट, ष्ठ, ष्ण, षण. Nothing else has श there.
		'\\|(?:[VB.]|k\\.k)',
		// ष्प, ष्फ, ष्क, ष्म, but मुश्किल, इश्क, खुश्क, कश्मीर, रश्मि, चश्मा and दुश्मन.
		'\\|[iIQ¶]', '(?<!eqf?|^b|\\[kq)\\|[dD]', '(?<!^d|jf?|p|nq)\\|[eE]',
		// मनुष्य, भविष्य, शिष्य, पुष्य, कृष्य, ईर्ष्या.
		"(?:uq|fo|f['\"‘’“”]k|iq|d`|bZ)\\|;",
		// वर्ष, वार्षिक, संघर्ष, हर्ष, महर्षि, आकर्षण, शीर्ष, पार्षद. Others are दर्शन, परामर्श, स्पर्श.
		"(?:ok?|\\?k|g|d|['\"‘’“”]kh|ik)f?\\|k[khqwsS]*Z",
		// भाषा, शेष, शोषित, दोष, घोष, पोषक, संतोष, पुरुष, कृषि, ऋषि, तृषा, वृषभ, मनीष, औषधि, प्रेषित, दूषित, भूषित, मंजूषा, ज्योतिष, आयुष.
		"(?:Hkk|['\"‘’“”]kk?s|nks|\\?kks|iks|rks|iqjq|d`|(?:^|[^a-zA-Z])_|r`|o`|g`|euh|vkS|i(?:zs|sz)|nw|Hkw|t[qw]|T;ksfr|k;q|^m|rq)f?\\|k",
		// रोष but रोशनी, कोषाध्यक्ष but कोशिका, विषय and विष but विशाल and विशेष, परिषद, अभिषेक, निषेध, आषाढ़, पाषाण, षष्ठ, षट्.
		'jks\\|k(?!u)', 'dks\\|kk', 'jktdks\\|k', 'fo\\|k(?:[;e/Sqj]|kn|k\\.|$)', 'ifj\\|kn', 'vfHk\\|ks', 'fu\\|ks', '^vk\\|kk<', 'ik\\|kk\\.', "^\\|k(?:['\"‘’“”]B|[VM])"
	].join('|')
);

/**
 * The font draws a visarga and a colon the same way, and ग्राम:रामपुर is typed without a space as often as दुःख is. So only
 * these are read as a visarga: words that end in one (अतः, मुख्यतः, पुनः, क्रमशः, निः…) and those that have one inside.
 */
const START_OF_WORD = '(?:^|[^\\p{L}\\p{M}])';
const VISARGA = new RegExp(
	`${START_OF_WORD}(?:(?:अ|त|स्व|प्रा|अन्|अं|अन्त|अंत|फल|वस्तु|मूल|अन्य|पूर्ण|अंश|आंशिक|अधिकांश|उदाहरण|मुख्य|प्रमुख|विशेष|सामान्य|साधारण|सम्भव|संभव|सर्व|स्पष्ट|स्वभाव|प्रथम|कार्य|परिणाम|निश्चय|अनिवार्य|तत्व|तत्त्व|विधि|जन्म|अर्थ|शब्द|वंश)त|पुन|प्राय|क्रमश|अक्षरश|शब्दश|शतश|कोटिश|शनै|नि|दु|छ|नम|चतु|बहि|आवि|भूर्भुव|स्व|अ)$`,
	'u'
);
/** दुःख, निःशुल्क, अन्तःकरण, प्रातःकाल, मनःस्थिति, पुनःस्थापना, पुरःस्थापित, पयःपान, स्वान्तःसुखाय… */
const VISARGA_INSIDE = new RegExp(`${START_OF_WORD}(?:(?:सु|सुख|पर|सम|दीन|स)?दु|दौ|(?:वि)?नि|अन्त|अंत|स्वान्त|स्वांत|प्रात|स्वत|मन|यश|तप|रज|वय|पय|शिर|उर|अध|वक्ष|चतु|चक्षु|ज्योति|बहि|पुन|पौन|(?:यथा)?पुर|छ|स्व)$`, 'u');

// ── Kruti Dev to Unicode ───────────────────────────────────────────────────

/** What draws a letter, or a part of one. */
const isKey = (c: string | undefined) => c !== undefined && (LETTERS.has(c) || SAME[c] !== undefined);
/** A letter or digit in this font or another. Many of Kruti Dev's letters are punctuation elsewhere, which ends a word. */
const isLetter = (c: string | undefined) => c !== undefined && (/\w/.test(c) || (c > '\x7f' && !/[–—]/.test(c) && isKey(c)));
/** Does a word go on here? A danda is typed as A, so PDFA can be “PDF।”. */
function goesOn(source: string, at: number): boolean {
	let next = at;
	while (next < at + 2 && source[next] === 'A') next++;
	return isLetter(source[next]);
}

const PATH = String.raw`[\w.~:/?#@!$&()+,;=%-]*`;
const either = (endings: string) => `(?:${endings}|${endings.toUpperCase()})`.replaceAll('.', String.raw`\.`);
/**
 * Web and email addresses can't be typed in Kruti Dev: its dot is another key. They only start where a word does, or
 * looking for them would take forever in a long text without spaces.
 */
const ADDRESS = new RegExp(
	[
		String.raw`(?<!\w)(?:https?:\/\/|HTTPS?:\/\/|www\.|WWW\.)\w${PATH}`,
		String.raw`(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.${either('in|com|org|net|edu|gov|co|info|nic')}(?=A{0,2}(?!\w))`,
		String.raw`(?<![\w.-])[\w-]+(?:\.[\w-]+)*\.${either('gov.in|nic.in|co.in|org.in|ac.in|com')}(?=A{0,2}(?!\w))(?:\/${PATH})?`
	].join('|'),
	'g'
);
export function findAddresses(text: string): string[] {
	const found = new Set<string>();
	for (const [all] of text.matchAll(ADDRESS)) {
		let end = all.length;
		const trim = () => {
			while ('.,;:!?()&%-'.includes(all[end - 1]!)) end--;
		};
		trim();
		// The last part of a link can be a code, which can end in A itself: youtu.be/kJQP7kiw5FA.
		const name = /^(?:[^/]*\/\/)?[^/]*\/(.*)$/.exec(all.slice(0, end))?.[1]?.replace(/^.*\//, '').replace(/A{1,2}$/, '') ?? '';
		if (!/[A-Z0-9]/.test(name.slice(1)) || /^\d+$|\.\w{2,4}$/.test(name)) {
			for (let n = 0; n < 2 && all[end - 1] === 'A'; n++) end--;
			trim();
		}
		found.add(all.slice(0, end));
	}
	return [...found];
}

/**
 * Signs that were typed in another font. In Kruti Dev, 12,500.00 would draw 12ए500ण्00 and (1) would draw ;1द्ध. No Hindi
 * word has ण् or द्ध right after a digit, or ण् three times. But ch0,0 is बी0ए0.
 */
const TYPED_ELSEWHERE = /(?<=\d)[.)]|(?<=\d)[/+](?=\d)|(?<=\d)\/-(?![\w-])|(?<=\d),(?=\d{2,3}(?!\d))|(?<=(?<!\d)\d{1,2}):(?=\d{2}(?!\d))|\((?=\d[\d.,/:-]{0,20}\))|\.{3,}/g;

/**
 * Pairs of letters that tell English from Hindi typed in Kruti Dev: how much more often each is in the one than in the
 * other, from 3 for English to -3. Counted in Tiffin's own texts in both languages. ^ and $ are where a word starts and ends.
 */
const PAIRS = new Map(
	(
		[
			[3, 'Co Pa ^C ^E ^G ^P ^R ^S ^T ^U ^W ^a ^h ^s ^w ab ag ak am as av ay ce ci co di ea ec ee el em en ep er ev ff gi gn ic ie im in io it iv m$ mb me mo mp na nd ne ng ni nt oc om on oo ov ow pa pl po pp pt ra re ri rm ro rt sh ss ta te ti tt um un ve we'],
			[2, 'Re al ar at ct de ed et ex ge hi ho il ip li ll lo lu ma mi n$ nc no ol op or ot ou pe pi pr ry si sp t$ to ul ut'],
			[1, '^A ac ad an ca ch d$ e$ es g$ he is la le ns se st th tr ts ur'],
			[-1, '^d ^e ^f ^g ^i ^l ^u ds fe gs h$ i$ iz k$ ld ls ok rk ud us x$'],
			[-2, 'M$ V$ ^V ^j ^v ^y a$ ax ek fu ik iu kd kh km ks ml sa sf sy u$ ys'],
			[-3, 'A$ Dl Fk Hk LV Ld Lr MZ Mk Ms Nk Qk Sd Sj VS VZ Vh Vj Vk Vs Z$ ^x aA aM aV bV bZ cj cn dS dZ dh dj dk dq fM fV fc fd fg fj gS gj gk gq hA hd hj iS ih ij iw j$ jd jg jh jk jr js kA kF kS kV kW kZ kb kf kj kk ko kr ku kx ky lh lj lk oh pk pq qd qy rh rj sA sD sL sM sV sd sj sr sx tk uh uk uq vk vu wj wy xk xs xz yh yk yr yu yx zk']
		] as const
	).flatMap(([points, pairs]) => pairs.split(' ').map((pair) => [pair, points] as const))
);

/** After a small letter, A at the end of an English word is a danda. */
const DANDA = /(?<=[a-z])A{1,2}$/;

/** Kruti Dev has letters on the other signs, and on these ones in the middle of a word. */
const TYPED_IN_ENGLISH = /^(?!.*[a-z],\w)[("]*(?:\w+(?:[.,/&-]+\w+)*(?:'(?:s|t|d|m|re|ll|ve))?[.,;:!?)"%/-]*)?$/i;

/** 2 for a word that is English, 0 for one in Kruti Dev, and 1 for what could be either, such as “in” (पद) or a number. */
function looksEnglish(token: string): 0 | 1 | 2 {
	const word = token.replace(DANDA, '');
	// A blood group.
	if (/^(?:[A-D]|AB|O)\+(?:ve)?$/.test(word)) return 2;
	if (!TYPED_IN_ENGLISH.test(word)) return 0;
	const parts = word.match(/[a-z]+/gi);
	if (!parts) return 1;
	// Hardly any Hindi word is typed in capitals only, and none ends in a half letter.
	if (parts.some((part) => /^[A-Z]{2,}$/.test(part) && part !== 'AA') || /[a-z]{2}\.$/i.test(word)) return 2;
	let points = 0;
	for (const part of parts) if (part.length > 1) for (let i = -1; i < part.length; i++) points += PAIRS.get(`${part[i] ?? '^'}${part[i + 1] ?? '$'}`) ?? 0;
	const longest = parts.reduce((most, part) => Math.max(most, part.length), 0);
	return points >= 4 && longest > 2 ? 2 : points >= (longest > 3 ? 2 : 0) ? 1 : 0;
}

/**
 * Which of some short texts that belong together are English, such as the choices in a form. Those that could be either,
 * such as “Yes”, go with the others. `chosen` is the one the page shows in Kruti Dev.
 */
export function areEnglish(texts: readonly string[], chosen = ''): boolean[] {
	const all = texts.map((text) => {
		if (chosen && text.trim() === chosen.trim()) return { vote: -2, counts: true, typed: false };
		const words = text.match(/\S+/g) ?? [];
		const looks = words.map(looksEnglish);
		const vote = looks.includes(0) ? -1 : looks.includes(2) ? 1 : 0;
		// “Choose an item.” is in lists of any language. No English choice ends in ; which is य in Kruti Dev.
		return { vote, counts: vote < 0 || words.length < 3, typed: !/[;,]$/.test(text.trim()) && words.every((word) => TYPED_IN_ENGLISH.test(word) || looksEnglish(word)) };
	});
	const most = all.reduce((sum, { vote, counts }) => sum + (counts ? vote : 0), 0);
	return all.map(({ vote, typed }) => vote > 0 || (most >= 0 && typed));
}

/** Phrases in a text in Kruti Dev that are probably English. Both are Latin letters, so only a person can be sure. */
export function findEnglish(source: string, keep: readonly string[] = []): string[] {
	const found = new Set<string>();
	// Brackets and punctuation at the ends stay with a word by themselves.
	const note = (phrase: string) => found.add(phrase.replace(/^[("]+/, '').replace(/[.,;:!?)"'%/-]{1,8}$/, '').replace(DANDA, ''));
	for (const part of split(source, keep)) {
		if (part.kept) continue;
		for (const line of source.slice(part.from, part.to).split(/[\r\n]+/)) {
			let from = -1;
			let to = 0;
			const add = () => {
				if (from >= 0) note(line.slice(from, to));
				from = -1;
			};
			let end = 0;
			// Kruti Dev's own comma, slash, brackets and quotes can touch an English word. They end a phrase.
			for (const { 0: word, index } of line.matchAll(/[^\s\]@\\¼½^*Þß]+/g)) {
				if (line.slice(end, index).trim()) add();
				end = index + word.length;
				const sure = word === '&' ? 1 : looksEnglish(word);
				if (!sure) add();
				if (sure !== 2) continue;
				if (from < 0) from = index;
				to = end;
			}
			add();
		}
	}
	// PDFA could be a word of its own, unless there is PDF as well.
	return [...found].filter((word) => !/..A$/.test(word) || !found.has(word.replace(/A{1,2}$/, '')));
}

interface Part {
	from: number;
	to: number;
	/** Which of the words to keep this is. */
	kept?: string;
}

/** What can touch a word in another font. In Kruti Dev these are letters that can't be there: PDF, is not “PDFए”. */
const OPENING = '("\'<“‘';
const CLOSING = ').,;:?!"\'>”’';

/** A word, or else one character. */
const START = /\w+|[^]/y;

/** The parts of a text that stay as they are: every whole occurrence of the words to keep. */
function split(source: string, keep: readonly string[]): Part[] {
	const start = (text: string, at: number) => {
		START.lastIndex = at;
		return START.exec(text)![0];
	};
	/** By how they start, longer ones first. */
	const words = new Map<string, string[]>();
	for (const word of [...new Set(keep.map((k) => k.trim()).filter(Boolean))].sort((a, b) => b.length - a.length)) {
		const list = words.get(start(word, 0));
		if (list) list.push(word);
		else words.set(start(word, 0), [word]);
	}
	const parts: Part[] = [];
	let at = 0;
	if (words.size)
		for (let i = 0; i < source.length; i++) {
			if (isLetter(source[i]) && isLetter(source[i - 1])) continue;
			let kept: string | undefined;
			// PDFA can be PDF and a danda.
			for (let begin = start(source, i), n = 0; !kept && n < 3; begin = begin.slice(0, -1), n++) {
				if (n && !source.startsWith('A', i + begin.length)) break;
				kept = words.get(begin)?.find((word) => source.startsWith(word, i) && (!isLetter(word.at(-1)) || !goesOn(source, i + word.length)));
			}
			if (!kept) continue;
			let from = i;
			while (from > at && OPENING.includes(source[from - 1]!)) from--;
			if (from && !/[\s¼&]/.test(source[from - 1]!)) from = i;
			let to = i + kept.length;
			while (to < source.length && CLOSING.includes(source[to]!)) to++;
			// Followed by more, they are Kruti Dev after all: PDF,oa is “PDFएवं”.
			if (goesOn(source, to)) to = i + kept.length;
			if (from > at) parts.push({ from: at, to: from });
			parts.push({ from, to, kept });
			at = to;
			i = to - 1;
		}
	if (at < source.length) parts.push({ from: at, to: source.length });
	return parts;
}

class Result implements Converted {
	pieces: Piece[] = [];
	unknown = new Map<string, number>();
	guesses: string[] = [];
	kept: string[] = [];

	add(from: number, to: number, text: string): void {
		this.pieces.push({ from, to, text });
	}
	missing(c: string): void {
		this.unknown.set(c, (this.unknown.get(c) ?? 0) + 1);
	}
}

/** How far around a character its word is looked at. */
const NEAR = 24;
/** Letters in one cluster. No word has more than five, but a file can. */
const LONGEST = 12;
const isSpace = (c: string | undefined) => c === undefined || /\s/.test(c);

/** Digits and punctuation from any keyboard, and signs that Kruti Dev doesn't have. */
const PLAIN = String.raw`\d!-/:-@[-\`{-~‘’“”–—…₹€°×`;
const DEVANAGARI = String.raw`\u0900-\u097f\u1cd0-\u1cff\ua8e0-\ua8ff`;
/** With joiners, which can be in either. */
const UNICODE = String.raw`${DEVANAGARI}\u200c\u200d`;
/** Starts only where such a stretch does, or a long row of dots would take forever. */
const STRETCH_IN_UNICODE = new RegExp(`(?<![${PLAIN}${UNICODE}])[${PLAIN}\u200c\u200d]*[${DEVANAGARI}][${PLAIN}${UNICODE}]*`, 'g');
const HAS_UNICODE = new RegExp(`[${DEVANAGARI}]`);
const HAS_KRUTI_DEV = new RegExp(`[^\\s${PLAIN}${UNICODE}]`);
/** Some keyboards type a danda and digits in Unicode after Kruti Dev, so only letters tell which of the two a word is in. */
const DANDA_OR_DIGIT = /[\u0964-\u096f]/;
const LETTER_OR_LINE = new RegExp(`[^\\s${PLAIN}\u0964-\u096f]|\\n`, 'g');
/** Half letters and a semicolon in Kruti Dev. No word ends in one before a danda, so there they're quotes and brackets. */
const OPENS = '"\'(./?[{‘’“”';

export function toUnicode(source: string, keep: readonly string[] = []): Converted {
	const out = new Result();
	const words = new Set<string>();
	/**
	 * Hindi that is in Unicode already stays, with the digits and punctuation that were typed with it: (गोपनीय), जयपुर - 5.
	 * What stands between two words goes by both of them.
	 */
	let before: boolean | undefined;
	let next = { at: -1, unicode: before };
	let line = { to: -1, digits: false };
	const isUnicode = (at: number, end: number) => {
		// Between Unicode digits, signs are from the same keyboard: १० : ३०.
		if (/[०-९]\s?$/.test(source.slice(Math.max(0, at - 2), at)) && /^\s?[०-९]/.test(source.slice(end, end + 2))) return true;
		// A line without any letters goes by those digits.
		if (line.to < at) {
			const to = source.indexOf('\n', at);
			line = { to: to < 0 ? source.length : to, digits: false };
			line.digits = DANDA_OR_DIGIT.test(source.slice(source.lastIndexOf('\n', at - 1) + 1, line.to));
		}
		if (next.at < at) {
			LETTER_OR_LINE.lastIndex = at;
			const found = LETTER_OR_LINE.exec(source);
			next = { at: found?.index ?? source.length, unicode: !found || found[0] === '\n' ? undefined : HINDI.test(found[0]) };
		}
		return before !== false && next.unicode !== false && (before ?? next.unicode ?? line.digits);
	};
	for (const { from, to, kept } of split(source, keep)) {
		if (kept !== undefined) {
			out.add(from, to, source.slice(from, to));
			words.add(kept);
			continue;
		}
		for (const { 0: word, index } of source.slice(from, to).matchAll(/\s+|\S+/g)) {
			const start = from + index;
			const end = start + word.length;
			if (/\s/.test(word)) {
				out.add(start, end, word);
				if (word.includes('\n')) before = undefined;
				continue;
			}
			const old = HAS_KRUTI_DEV.test(word);
			LETTER_OR_LINE.lastIndex = 0;
			const named = LETTER_OR_LINE.test(word);
			if (!old && (named || isUnicode(start, end))) {
				out.add(start, end, word);
				if (named) before = true;
				continue;
			}
			let at = start;
			for (const { 0: typed, index: i } of word.matchAll(STRETCH_IN_UNICODE)) {
				let first = 0;
				let last = typed.length;
				// Signs between Kruti Dev and a danda or digit are letters of it: pkfg,। is चाहिए। and gS।'kq: is है।शुरू.
				if (i || !old) {
					const own = typed.search(HAS_UNICODE);
					// Without Kruti Dev in the word, only before a danda: 12-05-2026। is a date with dots.
					if ((i ? DANDA_OR_DIGIT : /[।॥]/).test(typed[own]!)) for (first = own; first && OPENS.includes(typed[first - 1]!); ) first--;
				}
				if (start + i + last < end) {
					let own = last;
					while (!HAS_UNICODE.test(typed[own - 1]!)) own--;
					if (/[।॥]/.test(typed[own - 1]!)) last = own;
				}
				if (start + i + first > at) readWord(source, at, start + i + first, out);
				out.add(start + i + first, (at = start + i + last), typed.slice(first, last));
			}
			if (at < end) readWord(source, at, end, out);
			if (old) before = false;
		}
	}
	out.guesses = [...new Set(out.guesses)];
	out.kept = [...words];
	return out;
}

/** Everything between two spaces, letters and punctuation. Syllables never go past it. */
function readWord(source: string, start: number, end: number, out: Result): void {
	const literal = new Set<number>();
	for (const { 0: signs, index } of source.slice(start, end).matchAll(TYPED_ELSEWHERE)) for (let i = 0; i < signs.length; i++) literal.add(start + index + i);
	/** Only simple keys, and where each of them comes from. */
	const keys: string[] = [];
	const at: number[] = [];
	for (let i = start; i < end; i++) {
		const c = fontCharacter(source[i]!);
		// A dash on its own is a dash. In a word it's दृ or कृ, as in दृष्टि.
		if (/[–—]/.test(c) && (i === start || !isKey(source[i - 1])) && (i + 1 === end || !isKey(source[i + 1]))) literal.add(i);
		for (const key of literal.has(i) ? c : SAME[c] ?? c) {
			keys.push(key);
			at.push(i);
		}
	}
	at.push(end);
	let guessed = false;
	for (let i = 0; i < keys.length; i++) {
		if (!CURLY.includes(keys[i]!) || !JOINS.has(keys[i + 1] ?? '')) continue;
		let first = i;
		while (first > 0 && i - first < NEAR && (LETTERS.has(keys[first - 1]!) || CURLY.includes(keys[first - 1]!))) first--;
		keys[i] = SSA.test(`${keys.slice(first, i).join('')}|${keys.slice(i + 1, i + NEAR).join('')}`) ? '"' : "'";
		guessed = true;
	}

	/** The last of the word so far, in Unicode. */
	let said = '';
	const first = out.pieces.length;
	let opens = false;
	let i = 0;
	const push = (from: number, text: string) => {
		const piece = text.normalize('NFC');
		out.add(at[from]!, at[i]!, piece);
		said = (said + piece).slice(-NEAR);
	};

	while (i < keys.length) {
		const from = i;
		const c = keys[i]!;
		if (literal.has(at[i]!)) {
			i++;
			push(from, c);
		} else if (c === 'f' || WHOLE[c] || HALF[c]) push(from, readLetter());
		else if (VOWELS[c]) {
			let vowel = VOWELS[c];
			let nasal = '';
			for (i++; ; i++) {
				const key = keys[i] ?? '';
				if (isBindu(key)) nasal = 'ँ';
				else if (NASALS[key]) nasal = NASALS[key];
				else if (GROWS[vowel]?.[key]) vowel = GROWS[vowel]![key]!;
				else if (key === 'W') nasal = 'ँ';
				else break;
			}
			push(from, vowel + nasal);
		} else if (c === '%') {
			i++;
			push(from, (LETTERS.has(keys[i] ?? '') && VISARGA_INSIDE.test(said)) || (!/[\d&-]/.test(keys[i] ?? '') && VISARGA.test(said)) ? 'ः' : ':');
		} else if (QUOTES[c]) {
			i++;
			const [open, close] = QUOTES[c];
			const previous = from ? keys[from - 1] : source[start - 1];
			// Two single ones in a row are a double one.
			if (!QUOTES[previous ?? '']) opens = (isSpace(previous) || /[¼¿&@(]/.test(previous!)) && !isSpace(keys[i]);
			push(from, opens ? open : close);
		} else if (c === 'A' && keys[i + 1] === 'A') {
			i += 2;
			push(from, '॥');
		} else {
			i++;
			let sign = SIGNS[c];
			while (sign && JOINED[sign]?.[keys[i] ?? '']) sign = JOINED[sign]![keys[i++]!];
			const text = PUNCTUATION[c] ?? sign ?? NASALS[c] ?? ({ z: LOW_R, Z: REPH, '+': NUKTA, '~': HALANT } as Record<string, string>)[c];
			if (!text && !/[0-9\u0900-\u097f\u200b-\u200d\ufeff]/.test(c)) out.missing(c);
			push(from, text ?? c);
		}
	}
	if (guessed)
		out.guesses.push(
			...textOf({ pieces: out.pieces.slice(first) })
				.split(/[^\p{L}\p{M}]+/u)
				.filter((w) => /[शष]/.test(w))
		);

	/** ॅ and ं on the same letter are drawn, and typed, for ँ. */
	function isBindu(key: string): boolean {
		if ((key !== 'W' || keys[i + 1] !== 'a') && (key !== 'a' || keys[i + 1] !== 'W')) return false;
		i++;
		return true;
	}

	/** A consonant with everything that belongs to it, put in the order Unicode has. */
	function readLetter(): string {
		let reph = false;
		let nasal = '';
		// The short i is typed before the letters that are spoken before it.
		const early = keys[i] === 'f';
		if (early) for (i++; keys[i] === 'Z' || NASALS[keys[i] ?? '']; i++) {
			if (keys[i] === 'Z') reph = true;
			else nasal = NASALS[keys[i]!]!;
		}
		let cluster = '';
		/** Where a nukta goes: right after the last letter, whenever it was typed. */
		let last = 0;
		/** Still without its vowel: another letter joins it. */
		let open = false;
		const nukta = () => {
			for (; keys[i] === '+'; i++) if (last && cluster[last] !== NUKTA) cluster = cluster.slice(0, last) + NUKTA + cluster.slice(last);
		};
		const lowR = () => {
			for (; keys[i] === 'z'; i++) if (!cluster.endsWith(LOW_R)) cluster += LOW_R;
			nukta();
		};
		for (let letters = 0; letters < LONGEST; letters++) {
			const c = keys[i] ?? '';
			const letter = WHOLE[c] ?? HALF[c];
			if (!letter) break;
			i++;
			cluster += letter;
			last = cluster.length;
			nukta();
			let whole = !!WHOLE[c];
			// ह has no bar. A low r can be typed before the bar.
			if (!whole && c !== 'º' && (keys[i] === 'k' || (keys[i] === 'z' && keys[i + 1] === 'k'))) {
				if (keys[i++] === 'z') {
					cluster += LOW_R;
					i++;
				}
				whole = true;
				nukta();
			}
			if (keys[i] === 'z') whole = true;
			lowR();
			open = !whole || keys[i] === '~';
			if (!open) break;
			while (keys[i] === '~') i++;
			cluster += HALANT + (c === 'Ú' ? ZWJ : '');
		}
		if (!cluster) return `ि${nasal}`;

		const half = open && HALF[keys[i - 1] ?? ''] !== undefined;
		let vowel = early ? 'ि' : '';
		const complete = () => {
			if (open) cluster = cluster.slice(0, -1);
			open = false;
		};
		if (early) complete();
		for (; i < keys.length; i++) {
			const key = keys[i]!;
			const sign = SIGNS[key];
			if (key === 'Z') reph = true;
			else if (isBindu(key)) nasal = 'ँ';
			else if (NASALS[key]) nasal = NASALS[key];
			// The same without the dot, where a letter already has another vowel.
			else if (key === 'W' && vowel && vowel !== 'ा') nasal = 'ँ';
			else if (key === '+') {
				nukta();
				i--;
			} else if (key === 'z') {
				complete();
				lowR();
				i--;
			} else if (!sign) break;
			// The bar that a half letter still needs, after a mark that was typed too early.
			else if (key === 'k' && half && open) complete();
			else if (!vowel || vowel === sign) vowel = sign;
			else if (JOINED[vowel]?.[key]) vowel = JOINED[vowel]![key]!;
			// त्र has its bar, but some type another one after it.
			else if (!(key === 'k' && early && source[at[i - 1]!] === '=')) break;
			if (vowel) complete();
		}
		if (reph || nasal) complete();
		return `${reph ? REPH : ''}${cluster}${vowel}${nasal}`;
	}
}

// ── Unicode to Kruti Dev ───────────────────────────────────────────────────

const invert = (map: Record<string, string>) => Object.fromEntries(Object.entries(map).map(([key, letter]) => [letter, key]));

/** A half letter and its bar, for those that have no whole form of their own. */
const LETTER_KEYS: Record<string, string> = { ...Object.fromEntries(Object.entries(HALF).map(([key, letter]) => [letter, `${key}k`])), ...invert(WHOLE) };
const HALF_KEYS: Record<string, string> = { ...Object.fromEntries(Object.entries(WHOLE).map(([key, letter]) => [letter, `${key}~`])), ...invert(HALF), झ: '÷', र: 'j~' };
/** Drawn as one, as people type them. Longer ones first. */
const CONJUNCTS: [letters: string, whole: string, half: string][] = [
	['क्ष', '{k', '{'], ['त्र', '=', '«'], ['ज्ञ', 'K', 'K~'], ['श्र', 'J', 'J~'], ['द्ध', ')', ')~'], ['द्य', '|', '|~'], ['द्व', '}', '}~'], ['क्र', 'Ø', 'Ø~'], ['फ्र', 'Ý', 'Ý~'],
	['त्त', 'Ùk', 'Ù'], ['ट्ट', 'ê', 'ê~'], ['ट्ठ', 'ë', 'ë~'], ['ड्ड', 'ì', 'ì~'], ['ड्ढ', 'ï', 'ï~'], ['द्द', 'í', 'í~'], ['ह्म', 'ã', 'ã~'], ['ह्य', 'á', 'á~'], ['ह्न', 'à', 'à~']
];
/** Round letters, which take the wider forms of the r and the y below or beside them. */
const ROUND = 'छटठडढ';
const SIGN_KEYS: Record<string, string> = { ...invert(SIGNS), 'ो': 'ks', 'ौ': 'kS', 'ॉ': 'kW', 'ं': 'a', 'ँ': '¡', 'ः': '%' };
/** Signs that stand alone, where a word was cut. */
const LONE_KEYS: Record<string, string> = { ...SIGN_KEYS, [HALANT]: '~', [NUKTA]: '+', 'ि': 'f' };
const VOWEL_KEYS: Record<string, string> = { ...invert(VOWELS), आ: 'vk', ई: 'bZ', ऐ: ',s', ऍ: ',W', ऑ: 'vkW', ओ: 'vks', औ: 'vkS', ॲ: 'vW' };
const PUNCTUATION_KEYS: Record<string, string> = {
	...invert(PUNCTUATION), '.': '-', '{': '¿', '॥': 'AA', ':': '%', "'": '*', '‘': '^', '’': '*', '“': 'ß', '”': 'Þ', '–': '&', '—': '&', '−': '&', '…': '---', '\u00a0': '\u00a0'
};
/** Letters with a dot below that are one character in Unicode: क़ ख़ ग़ ज़ ड़ ढ़ फ़ य़ ऩ ऱ ऴ. */
const DOTTED: Record<string, string> = {
	'\u0958': 'क', '\u0959': 'ख', '\u095a': 'ग', '\u095b': 'ज', '\u095c': 'ड', '\u095d': 'ढ', '\u095e': 'फ', '\u095f': 'य', '\u0929': 'न', '\u0931': 'र', '\u0934': 'ळ'
};

const CONSONANT = `[\u0915-\u0939\u0958-\u095f]${NUKTA}?`;
const SYLLABLE = new RegExp(`(${CONSONANT}(?:${HALANT}[${ZWNJ}${ZWJ}]?${CONSONANT}){0,${LONGEST}})(${HALANT}[${ZWNJ}${ZWJ}]?)?([\u093e-\u094c]*)([\u0900-\u0903]*)`, 'y');

/** A र or a य that goes below or beside the letter before it. */
const LOW = new RegExp(`^${HALANT}[${ZWNJ}${ZWJ}]?([रय])(?!${NUKTA})`);

export const HINDI = /[\u0900-\u097f\u1cd0-\u1cff\ua8e0-\ua8ff]/;

/** Digits, spaces and the signs Kruti Dev has too. */
const isLoose = (c: string) => /^[\s\d"\u200c\u200d]$/.test(c) || PUNCTUATION_KEYS[c] !== undefined;
const OTHER_LETTER = /(?![\u0900-\u097f\u1cd0-\u1cff\ua8e0-\ua8ff])\p{L}/u;

/**
 * Which characters of a line go with its Hindi, and so in Kruti Dev: 1 for each that does. Digits and punctuation go
 * with the word they touch, or else with what is before them: Class 10, (दिनांक 5). Signs that Kruti Dev doesn't have need
 * another font too, and ₹500 looks best in one. So do tabs, as the dots that can lead up to one are drawn in its font.
 * `plain` is for text that has a single font, where only the ₹ itself is left out.
 */
export function markHindi(line: string, plain = false): Uint8Array {
	const marks = new Uint8Array(line.length);
	let last: number | undefined;
	/** Where the digits and punctuation in front of this character begin, if a space or nothing is before them. */
	let loose = 0;
	for (let i = 0; i < line.length; i++) {
		const c = line[i]!;
		const strong = HINDI.test(c) ? 1 : OTHER_LETTER.test(c) || (!plain && (c === '\t' || !isLoose(c))) ? 0 : undefined;
		if (strong !== undefined) {
			marks.fill(strong, last === undefined ? 0 : loose, i);
			last = strong;
		}
		marks[i] = strong ?? last ?? 0;
		if (/\s/.test(c)) loose = i + 1;
		else if (strong !== undefined) loose = line.length;
	}
	if (plain)
		for (let i = 0; i < line.length; i++) {
			const c = line[i]!;
			// The joiner in an emoji such as 👩‍🏫 stays with it.
			if (marks[i] && !HINDI.test(c) && (!isLoose(c) || (c === ZWJ && !marks[i - 1]))) marks[i] = 0;
		}
	return marks;
}

/** English stays as it is, with the punctuation that touches it: it needs another font anyway. */
export function toKrutiDev(source: string): Converted {
	const out = new Result();
	for (const { 0: line, index } of source.matchAll(/[^\n]+|\n+/g)) {
		// Without other letters, such as in a row of amounts, a line goes with the Hindi around it.
		const marks = OTHER_LETTER.test(line) ? markHindi(line, true) : new Uint8Array(line.length).fill(1);
		for (let i = 0; i < line.length; ) {
			let to = i;
			while (to < line.length && marks[to] === marks[i]) to++;
			if (marks[i]) writePart(source, index + i, index + to, out);
			else {
				const part = line.slice(i, to);
				out.add(index + i, index + to, part);
				// A sign with no English word around it, such as % or ₹, is missing.
				for (const word of part.split(/\s+/)) if (!/\p{L}/u.test(word)) for (const c of graphemes(word)) if (!isLoose(c)) out.missing(c);
			}
			i = to;
		}
	}
	return out;
}

function writePart(source: string, start: number, end: number, out: Result): void {
	for (let i = start; i < end; ) {
		SYLLABLE.lastIndex = i;
		const match = SYLLABLE.exec(source);
		if (match) {
			const to = Math.min(end, i + match[0].length);
			out.add(i, to, writeSyllable(match, out));
			i = to;
			continue;
		}
		const c = source[i]!;
		const from = i;
		const vowel = VOWEL_KEYS[c];
		if (vowel) {
			let text = vowel;
			for (i++; i < end && SIGN_KEYS[source[i]!]; i++) text += SIGN_KEYS[source[i]!];
			out.add(from, i, text);
			continue;
		}
		let text = PUNCTUATION_KEYS[c] ?? LONE_KEYS[c];
		// A straight double quote opens at the start of a word and closes after one.
		if (c === '"') text = isSpace(source[i - 1]) || /[([{]/.test(source[i - 1]!) ? 'ß' : 'Þ';
		if (text === undefined && !/[\s0-9]/.test(c) && c !== ZWNJ && c !== ZWJ) {
			// Only an emoji or a letter with accents is more than one character.
			const whole = c < '\x80' && !(source.charCodeAt(i + 1) >= 0x300) ? c : graphemes(source.slice(i, Math.min(end, i + 32)))[0] ?? c;
			out.missing(whole);
			i += whole.length;
			out.add(from, i, whole);
			continue;
		}
		i++;
		out.add(from, i, text ?? (c === ZWNJ || c === ZWJ ? '' : c));
	}
}

function writeSyllable([, letters, halant = '', vowels, marks]: RegExpExecArray, out: Result): string {
	let cluster = letters!;
	let reph = false;
	if (cluster.length > 2 && cluster.startsWith(REPH) && cluster[2] !== ZWJ) {
		reph = true;
		cluster = cluster.slice(cluster[2] === ZWNJ ? 3 : 2);
	}
	const parts: string[] = [];
	const open = halant !== '';
	while (cluster) {
		// र्‍ before य and ह, as Marathi has it.
		if (/^(?:\u0930\u094d\u200d|\u0931\u094d|\u0930\u093c\u094d)[यह]/.test(cluster)) {
			parts.push('Ú');
			cluster = cluster.slice(cluster.search(/[यह]/));
			continue;
		}
		const joined = CONJUNCTS.find(([l]) => cluster.startsWith(l) && cluster[l.length] !== NUKTA);
		let keys: [whole: string, half: string];
		if (joined) {
			keys = [joined[1], joined[2]];
			cluster = cluster.slice(joined[0].length);
		} else {
			const letter = DOTTED[cluster[0]!] ?? cluster[0]!;
			const dotted = letter !== cluster[0] || cluster[1] === NUKTA;
			keys = [LETTER_KEYS[letter]!, HALF_KEYS[letter]!];
			// The dot goes after the half letter: D+ and [+k.
			if (dotted) keys = keys.map((k) => k.replace(/^(.)/, '$1+')) as [string, string];
			cluster = cluster.slice(cluster[1] === NUKTA ? 2 : 1);
			const next = LOW.exec(cluster);
			if (next && (next[1] === 'र' || ROUND.includes(letter))) {
				const round = ROUND.includes(letter);
				const tail = next[1] === 'य' ? 'î' : round ? 'ª' : 'z';
				keys = [`${letter === 'ह' ? 'º' : keys[0]}${tail}`, `${letter === 'ह' ? 'º' : keys[0]}${tail}~`];
				cluster = cluster.slice(next[0].length);
			}
		}
		const more = cluster.startsWith(HALANT);
		if (more) {
			// With this mark between them, both letters keep their own shape.
			const apart = cluster[1] === ZWNJ;
			parts.push(apart ? `${keys[0]}~` : keys[1]);
			cluster = cluster.replace(/^\u094d[\u200c\u200d]?/, '');
		} else parts.push(open ? `${keys[0]}~` : keys[0]);
	}
	let text = parts.join('');
	let signs = '';
	for (const vowel of vowels!) {
		if (vowel === 'ि') {
			// Before the letters that share it, but after one that keeps its own shape.
			const from = text.lastIndexOf('~', text.length - 2) + 1;
			text = `${text.slice(0, from)}f${text.slice(from)}`;
		} else if (vowel === 'ु' && text === 'j') text = '#';
		else if (vowel === 'ू' && text === 'j') text = ':';
		else if (vowel === 'ृ' && text === 'g') text = 'â';
		else if (SIGN_KEYS[vowel]) signs += SIGN_KEYS[vowel];
		else {
			out.missing(vowel);
			signs += vowel;
		}
	}
	for (const mark of marks!) if (!SIGN_KEYS[mark]) out.missing(mark);
	return `${text}${signs}${reph ? 'Z' : ''}${[...marks!].map((mark) => SIGN_KEYS[mark] ?? mark).join('')}`;
}
