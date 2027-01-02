import { beforeAll, describe, expect, it } from 'vitest';
import * as code from '../src/security/cipher/bytes';
import * as classic from '../src/security/cipher/classic';
import { textBits } from '../src/security/cipher/cost';
import { find, type Finding } from '../src/security/cipher/find';
import { LANGUAGES, loadModels, type Language, type Models } from '../src/security/cipher/language';
import { asText, follow, methodFor, methods, readable, startSettings, type Settings, type Step } from '../src/security/cipher/methods';
import { dice, substitution } from '../src/security/cipher/solve';
import { foldLetters } from '../src/security/cipher/fold';
import * as signs from '../src/security/cipher/signs';
import reference from './fixtures/cipher-vectors.json';

const step = (id: string, settings: Settings = {}): Step => ({ id, settings: { ...startSettings(methodFor(id)), ...settings } });
const hide = (text: string, ...steps: Step[]) => asText(follow(text, steps, 'encode').values.at(-1)!);
const hex = (value: string | Uint8Array) => Buffer.from(value as Uint8Array).toString('hex');

describe('codes for bytes', () => {
	type Way = [to: (bytes: Uint8Array) => string, from: (text: string) => Uint8Array];
	const ways: Record<string, Way> = {
		base64: [code.toBase64, code.fromBase64],
		base64url: [(bytes) => code.toBase64(bytes, true), code.fromBase64],
		base32: [code.toBase32, code.fromBase32],
		base58: [(bytes) => code.toLarge(bytes, code.BASE58), (text) => code.fromLarge(text, code.BASE58)],
		base62: [(bytes) => code.toLarge(bytes, code.BASE62), (text) => code.fromLarge(text, code.BASE62)],
		base45: [code.toBase45, code.fromBase45],
		ascii85: [(bytes) => code.toBase85(bytes, 'Ascii85'), (text) => code.fromBase85(text, 'Ascii85')],
		z85: [(bytes) => code.toBase85(bytes, 'Z85'), (text) => code.fromBase85(text, 'Z85')],
		rfc1924: [(bytes) => code.toBase85(bytes, 'RFC 1924'), (text) => code.fromBase85(text, 'RFC 1924')],
		base91: [code.toBase91, code.fromBase91],
		quoted: [code.toQuoted, code.fromQuoted]
	};
	// Written with Python: base64, quopri, binascii and its packages base58, base45 and base91.
	it.each(Object.entries(reference.vectors as Record<string, Record<string, string>>))('agree with Python: %s', (_, expected) => {
		const bytes = Uint8Array.from(Buffer.from(expected.hex!, 'hex'));
		for (const [name, text] of Object.entries(expected)) {
			const way = ways[name];
			if (!way) continue;
			expect(way[0](bytes), name).toBe(text);
			if (name !== 'quoted' || text.includes('=')) expect(hex(way[1](text)), name).toBe(expected.hex);
		}
		if (expected.uu) {
			expect(code.toUu(bytes).split('\n').slice(1, -2).join('\n'), 'uu').toBe(expected.uu.trim());
			expect(hex(code.fromUu(expected.uu)), 'uu without its frame').toBe(expected.hex);
		}
		for (const base of [2, 8, 16] as const) {
			const text = code.toNumbers(bytes, base);
			for (const form of [text, text.replace(/ /g, ''), text.replace(/ /g, ', ')]) expect(hex(code.fromNumbers(form, base)), form.slice(0, 40)).toBe(expected.hex);
		}
	});

	it('write names of websites like Python does', () => {
		for (const [name, puny] of Object.entries(reference.punycode)) {
			expect(code.toPunycode(`www.${name}.example`)).toBe(`www.${puny}.example`);
			expect(code.fromPunycode(`www.${puny}.example`)).toBe(`www.${name}.example`);
		}
	});

	it('read what people paste: marks, dumps, gaps and missing ends', () => {
		const say = (value: string | Uint8Array) => asText(value);
		for (const text of ['48 69 21', '486921', '0x48 0x69 0x21', '\\x48\\x69\\x21', '4869 21', '48:69:21', '\\u0048\\u0069\\u0021', 'U+0048 U+0069 U+0021']) expect(say(code.fromNumbers(text, 16)), text).toBe('Hi!');
		expect(say(code.fromNumbers('1001000 1101001', 2)), 'seven digits').toBe('Hi');
		expect(say(code.fromNumbers('72,105,33', 10))).toBe('Hi!');
		expect(say(code.fromNumbers('2344 2350', 10)), 'numbers of characters').toBe('नम');
		expect(say(code.fromBase64('SGkh\nSGkh'))).toBe('Hi!Hi!');
		expect(say(code.fromBase64('SGk'))).toBe('Hi');
		expect(say(code.fromBase85('<~8TGI~>'.replace('8TGI', code.toBase85(new TextEncoder().encode('Hi!'), 'Ascii85')), 'Ascii85'))).toBe('Hi!');
		expect(say(code.fromPercent('a%20b+c%C3%A9'))).toBe('a b cé');
	});

	it('refuse what they can’t read, without hanging', () => {
		const wrong: [string, () => unknown][] = [
			['one character too few', () => code.fromBase64('SGkhS')],
			['another alphabet', () => code.fromBase64('a.b')],
			['too large a group', () => code.fromBase85('uuuuu', 'Ascii85')],
			['too large a pair', () => code.fromBase45(':::')],
			['odd digits', () => code.fromNumbers('486', 16)],
			['no digits', () => code.fromNumbers(' ', 2)],
			['a number without a character', () => code.fromNumbers('99999999', 10)],
			['no codes', () => code.fromPercent('100%')],
			['a broken code', () => code.fromQuoted('a=3D b=Z')],
			['lines that lie about their length', () => code.fromUu('M1234')],
			['punycode that overflows', () => code.fromPunycode('xn--99999999999')],
			['a very long number', () => code.fromLarge('z'.repeat(150_000), code.BASE58)],
			['an empty key', () => code.xor(new Uint8Array(3), new Uint8Array())]
		];
		for (const [name, read] of wrong) expect(read, name).toThrow(code.Unreadable);
	});
});

describe('ciphers', () => {
	it('agree with pycipher', () => {
		const text = 'ATTACKTHEEASTWALLOFTHECASTLEATDAWN';
		expect(classic.caesar(text, 3)).toBe('DWWDFNWKHHDVWZDOORIWKHFDVWOHDWGDZQ');
		expect(classic.toAffine(text, 5, 9)).toBe('JAAJTHASDDJVAPJMMBIASDTJVAMDJAYJPW');
		expect(classic.atbash(text)).toBe('ZGGZXPGSVVZHGDZOOLUGSVXZHGOVZGWZDM');
		expect(classic.toVigenere(text, 'Fortification')).toBe('FHKTKPBJEXIGGBOCEWKBJEVIGGQSRMLFEP');
		expect(classic.beaufort(text, 'FORTIFICATION')).toBe('FVYTGVPVWPIWUJOGIUAPVWRIWUUKRAFFMP');
		expect(classic.toAutokey(text, 'FORTIFICATION')).toBe('FHKTKPBJEXIGGWTELQPMOIGAKMHELERFPU');
		expect(classic.toSubstitution(text, 'PHQGIUMEAYLNOFDXJKRCVSTZWB')).toBe('PCCPQLCEIIPRCTPNNDUCEIQPRCNIPCGPTF');
		expect(classic.toRails(text, 3)).toBe('ACETLHSAWTAKHESWLOTEATETANTTAAFCLD');
		expect(classic.toRails(text, 4)).toBe('ATTFSDTKHSWOTATTATCEAALHCLAWAELEEN');
		expect(classic.toColumns(text, 'GERMAN')).toBe('CALCATHWTTAATTFSDAELEENKSOATTEAHLW');
		expect(classic.toColumns(text, '5 3 2 4 1')).toBe(classic.toColumns(text, 'ZEBRA'));
		expect(classic.toColumns(text, 'ZEBRA')).toBe('CEATSTTHTOCEWTTSLELAAEWFAANAKALHTD');
	});

	it('agree with textbooks', () => {
		// The usual example for Playfair, with an X between the two E of “tree”.
		expect(classic.toPlayfair('Hide the gold in the tree stump', 'playfair example')).toBe('BMODZBXDNABEKUDMUIXMMOUVIF');
		expect(signs.toPolybius('Hello')).toBe('23 15 31 31 34');
		expect(signs.toTaps('Water')).toBe('..... ..  . .  .... ....  . .....  .... ..');
		expect(signs.fromTaps('.. ... / .... .')).toBe('H Q');
		expect(signs.fromTaps('..-... / ....-.')).toBe('H Q');
		expect(() => signs.fromTaps('...- --. .-.'), 'Morse code').toThrow();
		expect(signs.toBacon('Steganography', '24')).toBe('BAAAB BAABA AABAA AABBA AAAAA ABBAA ABBAB AABBA BAAAA AAAAA ABBBA AABBB BABBA');
		expect(signs.toMorse('Morse code')).toBe('-- --- .-. ... . / -.-. --- -.. .');
		expect(signs.fromMorse('··· −−− ··· | •– –•')).toBe('SOS AN');
		expect(signs.toBraille('Room 12b, yes')).toBe('⠠⠗⠕⠕⠍⠀⠼⠁⠃⠰⠃⠂⠀⠽⠑⠎');
		expect(signs.fromBraille('⠠⠗⠕⠕⠍⠀⠼⠁⠃⠰⠃⠂⠀⠽⠑⠎')).toBe('Room 12b, yes');
		expect(signs.fromBraille('⠠⠠⠥⠅ ⠦⠓⠊⠴')).toBe('UK "hi"');
		expect(signs.fromA1Z26('8-5-12-12-15 23-15-18-12-4')).toBe('HELLO WORLD');
		expect(signs.fromA1Z26('8 5 12 12 15')).toBe('HELLO');
	});

	it('take each other back, with capitals, gaps and signs', () => {
		const text = 'The first guests, all 7 of them, sit near the window.';
		for (const method of methods) {
			// Some have no sign for a number or a comma, or nothing to change in this text.
			if (/^(?:playfair|morse|bacon|polybius|taps|radio|a1z26|url|quoted|punycode)$/.test(method.id)) continue;
			const settings = startSettings(method);
			const back = asText(method.decode(method.encode(text, settings), settings));
			expect(back.toLowerCase(), method.id).toBe(text.toLowerCase());
		}
		const letters = text.replace(/[^a-z ]/gi, '').replace(/ {2,}/g, ' ').toUpperCase();
		for (const id of ['morse', 'polybius', 'a1z26']) expect(hide(letters, step(id)) && asText(methodFor(id).decode(hide(letters, step(id)), startSettings(methodFor(id)))), id).toBe(letters);
		// Marks go before a letter cipher, or the letters with them would stay readable.
		expect(hide('Grüße, Élan', step('caesar'))).toBe('Juxhvvh, Hodq');
	});

	it('hides a message in the capitals of a text', () => {
		const secret = signs.toBacon('MEET', '24').replace(/\s/g, '');
		const cover = 'the weather is lovely today';
		let at = 0;
		const text = cover.replace(/[a-z]/g, (letter) => (secret[at++] === 'B' ? letter.toUpperCase() : letter));
		expect(signs.fromCases(text, '24')).toMatch(/^MEET/);
	});
});

describe('long texts', () => {
	it('become Base58 and Base62 in a moment, and come back', () => {
		// With a step for each digit, 50,000 bytes took half a minute.
		const long = Uint8Array.from({ length: 50_000 }, (_, i) => (i < 3 ? 0 : (i * 7919) % 256));
		for (const alphabet of [code.BASE58, code.BASE62]) {
			const text = code.toLarge(long, alphabet);
			expect(text.startsWith(alphabet[0]!.repeat(3))).toBe(true);
			expect(hex(code.fromLarge(text, alphabet))).toBe(hex(long));
			for (const few of [[], [0], [0, 0], [1], [0, 255], [255, 255, 255, 255, 255, 255, 255]]) expect([...code.fromLarge(code.toLarge(Uint8Array.from(few), alphabet), alphabet)]).toEqual(few);
			expect(() => code.toLarge(new Uint8Array(200_000), alphabet)).toThrow();
		}
	}, 20_000);

	it('keep every letter when columns are written', () => {
		const text = Array.from({ length: 70_000 }, (_, i) => String.fromCharCode(97 + (i % 26))).join('');
		expect(classic.fromColumns(classic.toColumns(text, 'KETTLE'), 'KETTLE')).toBe(text);
	});
});

describe('finding out what it is', () => {
	let models: Models;
	beforeAll(async () => {
		models = await loadModels();
	}, 30_000);
	const last = (text: string): Finding[] => {
		let findings: Finding[] = [];
		for (const progress of find(text, models)) ({ findings } = progress);
		return findings;
	};
	const SHORT = 'Meet me at the old bridge at nine';
	const LONG =
		'The tea house opens at seven in the morning and the first guests always sit near the window where the light is warm. Nobody knows who leaves the little blue notes under the cups, but every week there is a new one.';
	const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

	it.each([
		['ROT13', SHORT, [step('caesar', { places: 13 })]],
		['Caesar', SHORT, [step('caesar', { places: 4 })]],
		['Caesar in German', 'Morgen treffen wir uns um acht Uhr am alten Bahnhof', [step('caesar', { places: 9 })]],
		['Caesar in French', 'Demain nous partirons avant le lever du soleil', [step('caesar', { places: 21 })]],
		['Caesar in Spanish', 'Saldremos temprano para cruzar el valle', [step('caesar', { places: 2 })]],
		['ROT47', SHORT, [step('rot47')]],
		['Atbash', SHORT, [step('atbash')]],
		['Affine', SHORT, [step('affine', { a: '7', b: 3 })]],
		['Reversed', SHORT, [step('reverse')]],
		['Hexadecimal', SHORT, [step('hex')]],
		['Binary', 'Hi you', [step('binary')]],
		['Octal', SHORT, [step('octal')]],
		['Decimal', SHORT, [step('decimal')]],
		['Base32', SHORT, [step('base32')]],
		['Base45', SHORT, [step('base45')]],
		['Base58', SHORT, [step('base58')]],
		['Base62', SHORT, [step('base62')]],
		['Base64', 'कल सुबह नौ बजे मिलते हैं', [step('base64')]],
		['Ascii85', SHORT, [step('base85')]],
		['Z85', SHORT, [step('base85', { kind: 'Z85' })]],
		['Base91', SHORT, [step('base91')]],
		['URL', 'Grüße & Küsse', [step('url')]],
		['HTML', SHORT, [step('html')]],
		['Quoted-printable', 'Schöne Grüße aus Köln', [step('quoted')]],
		['UUencode', SHORT, [step('uu')]],
		['Punycode', 'bücher.example', [step('punycode')]],
		['Morse', 'SOS', [step('morse')]],
		['Braille', SHORT, [step('braille')]],
		['Bacon', 'Hide the last tea', [step('bacon')]],
		['Bacon with 26 letters', 'Just a vivid joke', [step('bacon', { table: '26' })]],
		['Polybius', 'Meet me at the old bridge', [step('polybius')]],
		['Tap code', 'Meet me at the old bridge', [step('taps')]],
		['A1Z26', SHORT, [step('a1z26')]],
		['ROT13 in Base64', SHORT, [step('caesar', { places: 13 }), step('base64')]],
		['Base64 in ROT13', SHORT, [step('base64'), step('caesar', { places: 13 })]],
		['Base64 five times', SHORT, Array.from({ length: 5 }, () => step('base64'))],
		['Morse in hexadecimal in reverse', SHORT, [step('morse'), step('hex'), step('reverse')]],
		['XOR with a byte', SHORT, [step('xor', { key: '5a', hex: true }), step('hex')]],
		['XOR with a word', LONG, [step('xor', { key: 'tea' }), step('base64')]],
		['Rail fence', LONG, [step('rails', { rails: 4 })]],
		['Columns', LONG.slice(0, 120), [step('columns')]],
		['Vigenère', LONG.slice(0, 120), [step('vigenere', { key: 'SAFFRON' })]],
		['Beaufort', LONG, [step('beaufort', { key: 'KETTLE' })]],
		['Autokey', LONG, [step('autokey', { key: 'CUP' })]],
		['Substitution', LONG, [step('substitution')]]
	] as [string, string, Step[]][])('%s', (_, text, steps) => {
		const [best] = last(hide(text, ...steps));
		expect(plain(best!.text.replace(/ue/g, 'ü'))).toBe(plain(text.replace(/ue/g, 'ü')));
		// Same steps, in the order in which they come off. A cipher that undoes itself can have another name.
		expect(best!.steps.map(({ id }) => id)).toEqual(steps.map(({ id }) => id).toReversed());
		expect(best!.evidence).toBeGreaterThan(5);
	}, 30_000);

	it('says when a text is too short, and when it isn’t hidden at all', () => {
		const [word] = last('ebiil');
		expect(word!.text).toBe('hello');
		expect(word!.evidence).toBeLessThan(10);
		const [open] = last(SHORT);
		expect(open).toMatchObject({ text: SHORT, steps: [], language: 'en' });
		expect(open!.evidence).toBeGreaterThan(20);
		// A random text has no reading that chance doesn't explain better.
		for (const noise of ['xqjzkvbwpq gfhxz', 'd41d8cd98f00b204e9800998ecf8427e', '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08'])
			expect(last(noise)[0]!.evidence, noise).toBeLessThan(3);
	}, 60_000);

	it('is as sure as each step allows', () => {
		// Pairs of digits prove the square, but not what somebody makes of its letters.
		const text = 'Meet me under the old clock tonight and bring the small silver key';
		const [square] = last(hide(text, step('polybius', { key: 'LEMON' })));
		expect(square).toMatchObject({ steps: [{ id: 'polybius' }] });
		expect(square!.language).toBeUndefined();
		expect(square!.evidence).toBeGreaterThan(10);
		const [random] = last(hide('VGRKAPYPEMQZLWTXUBNRDKFHJCOSI', step('morse')));
		expect(random).toMatchObject({ steps: [{ id: 'morse' }], text: 'VGRKAPYPEMQZLWTXUBNRDKFHJCOSI' });
		// With enough letters, it finds the other square as a substitution.
		const [solved] = last(hide(LONG, step('polybius', { key: 'LEMON' })));
		expect(solved!.steps.map(({ id }) => id)).toEqual(['polybius', 'substitution']);
		expect(solved!.text.toLowerCase()).toMatch(/^the tea house opens at seven in the morning/);
		// Two readings that are nearly as good: the last one is right.
		const [near] = last(hide('de mareo', step('reverse'), step('base58')));
		expect(near!.steps[0]!.id).toBe('base58');
		expect(near!.lead).toBeLessThan(10);
		expect(last(hide(SHORT, step('base64')))[0]!.lead).toBeGreaterThan(10);
	}, 60_000);

	it('gives the key as people write it', () => {
		const key = 'MQWNEBRVTCYXUZILOKPAJSHDGF';
		const [best] = last(hide(LONG, step('substitution', { alphabet: key })));
		const used = new Set(LONG.toUpperCase());
		expect(best!.steps[0]!.settings.alphabet).toBe([...key].map((sign, i) => (used.has(String.fromCharCode(65 + i)) ? sign : '.')).join(''));
		expect(last(hide(LONG, step('vigenere', { key: 'LANTERN' })))[0]!.steps[0]!.settings).toEqual({ key: 'LANTERN' });
	}, 60_000);

	it('goes over the whole of a long text with what it found at its start', () => {
		const book = Array.from({ length: 60 }, (_, i) => `${LONG} (${i})`).join(' ');
		const [best] = last(hide(book, step('caesar', { places: 5 }), step('base64')));
		expect(best!.text).toBe(book);
	}, 60_000);

	it('reads long texts in lines, as emails and programs write them', () => {
		const texts = {
			en: `${LONG} `.repeat(40),
			hi: 'कल शाम को हम सब मिलकर चाय पीएंगे और फिर बाज़ार जाएँगे। '.repeat(60),
			ru: 'Завтра вечером мы все вместе попьём чаю, а потом пойдём на рынок. '.repeat(60)
		};
		const lines = (text: string, width: number) => text.replace(new RegExp(`.{${width}}`, 'g'), width === 76 ? '$&\n' : '$&\r\n');
		for (const [language, text] of Object.entries(texts))
			for (const id of ['base64', 'hex', 'base32', 'url'])
				for (const width of [0, 64, 76]) {
					// Lines never end inside a pair of digits.
					const hidden = hide(text, step(id)).replace(/ /g, '');
					expect(hidden.length).toBeGreaterThan(4000);
					const [best] = last(width && id !== 'url' ? lines(hidden, width) : hidden);
					expect(best, `${language} ${id} ${width}`).toMatchObject({ steps: [{ id }], text });
				}
		const morse = last(hide(`${LONG} `.repeat(12).trim(), step('morse')));
		expect(morse[0]).toMatchObject({ steps: [{ id: 'morse' }] });
		expect(morse[0]!.text).toContain('THE LITTLE BLUE NOTES UNDER THE CUPS');
	}, 120_000);

	it('takes plain numbers for what they are', () => {
		for (const list of ['7 12 19 23 25 4', '72 65 80 91 55 60 77 83 90', '10 20 30 40 50', '1 2 3 4 5 6', '12, 15, 18, 22, 24', '2024 2025 2026']) {
			const [best] = last(list);
			expect(Math.min(best!.evidence, best!.lead), `${list} ${best!.text}`).toBeLessThan(10);
		}
		for (const [list, text] of [['8 5 12 12 15 23 15 18 12 4', 'helloworld'], ['20-8-5 20-5-1 9-19 18-5-1-4-25', 'theteaisready'], ['72 101 108 108 111', 'hello']] as const) {
			const [best] = last(list);
			expect(plain(best!.text), list).toBe(text);
			expect(Math.min(best!.evidence, best!.lead), list).toBeGreaterThan(10);
		}
	}, 60_000);

	it('copes with odd input', () => {
		for (const odd of ['', ' ', 'a', '%%%%%%', '====', '0', '😀😀😀', '\u0000\u0001', 'A'.repeat(20_000), '1'.repeat(5000), '&#;'.repeat(300), 'z'.repeat(3000), 'ab '.repeat(900)]) {
			const start = performance.now();
			for (const progress of find(odd, models)) {
				expect(progress.findings.length, odd.slice(0, 20)).toBeGreaterThan(0);
				if (performance.now() - start > 20_000) break;
			}
		}
	}, 300_000);

	it('solves a cryptogram of 90 letters and keeps to the same answer', () => {
		const letters = foldLetters(LONG).slice(0, 90);
		const key = [...'QWERTYUIOPASDFGHJKLZXCVBNM'].map((letter) => letter.charCodeAt(0) - 65);
		const hidden = letters.map((letter) => key[letter]!);
		const [solved] = substitution(hidden, models.en, 40, dice(7));
		expect(solved!.letters.filter((letter, i) => letter === letters[i]).length).toBeGreaterThan(85);
		expect(substitution(hidden, models.en, 40, dice(7))[0]!.key).toEqual(solved!.key);
	}, 60_000);

	it('knows ten languages, in the open and moved along the alphabet', () => {
		const texts: Record<Language, string> = {
			en: SHORT,
			de: 'Wir treffen uns morgen an der alten Brücke',
			fr: 'Nous nous retrouvons demain au vieux pont',
			es: 'Nos encontramos mañana en el puente viejo',
			id: 'Temui saya besok malam di jembatan yang lama',
			nl: 'We ontmoeten elkaar morgen bij de oude brug',
			pl: 'Spotkajmy się jutro wieczorem przy starym moście',
			pt: 'Vamos nos encontrar amanhã na ponte velha',
			tr: 'Yarın akşam eski köprünün yanında buluşalım',
			vi: 'Hẹn gặp bạn tối mai ở cây cầu cũ nhé'
		};
		for (const language of LANGUAGES) {
			const bits = LANGUAGES.map((other) => textBits(texts[language], models[other]));
			expect(LANGUAGES[bits.indexOf(Math.min(...bits))]).toBe(language);
			expect(Math.min(...bits), language).toBeLessThan(textBits(texts[language]) - 20);
			expect(last(texts[language])[0], language).toMatchObject({ steps: [], language });
			expect(last(hide(texts[language], step('caesar', { places: 7 })))[0], language).toMatchObject({ steps: [{ id: 'caesar', settings: { places: 7 } }], language });
		}
	}, 120_000);

	it('leaves alone what can be read as it is', () => {
		for (const open of ['https://tiffin.tools/tools/compress-pdf', 'www.example.com/shop?id=12', 'asha@example.com', '{"name":"Asha","age":31}', '{"a8":"x1","k":[true,null]}', '2027-01-02 15:13', '02.01.2027', '2027-01-02T15:13:20Z', '15:13', '192.168.1.10', '<p>Hello <b>world</b></p>', 'C:\\Users\\Asha\\notes.txt', '/usr/local/bin/python3']) {
			const [best] = last(open);
			expect(best, open).toMatchObject({ steps: [], text: open, formed: true });
			expect(best!.evidence, open).toBeGreaterThan(10);
		}
		// The signs of JSON stay when somebody moves only its letters.
		const moved = hide('{"name":"Asha","city":"Pune","likes":["tea","books"]}', step('caesar', { places: 3 }));
		expect(last(moved)[0]).toMatchObject({ steps: [{ id: 'caesar' }], text: '{"name":"Asha","city":"Pune","likes":["tea","books"]}' });
		expect(last(hide('{"role":"guest","cart":[12,7]}', step('base64')))[0]).toMatchObject({ steps: [{ id: 'base64' }], formed: true });
	}, 60_000);

	it('sees no language in one or two letters', () => {
		for (const dull of ['i'.repeat(64), 'A'.repeat(28), 'xo'.repeat(30), 'ab'.repeat(40), '0'.repeat(50)]) {
			const [best] = last(dull);
			expect(best!.evidence, `${dull.slice(0, 8)} ${best!.steps.map(({ id }) => id).join()}`).toBeLessThan(0);
		}
		expect(last('[8, 5, 12, 16]')[0]!.text.toLowerCase()).toBe('help');
	}, 60_000);

	it('unpacks gzip and zlib below other codes, and names other files', () => {
		const order = 'Two cups of tea for table nine, and a slice of lemon cake. ';
		for (const [kind, over] of [['gzip', 'base64'], ['zlib', 'base64'], ['gzip', 'hex'], ['zlib', 'hex'], ['zlib', 'base32'], ['zlib', 'base85']] as const)
			for (const text of [order.trim(), order.repeat(40).trim(), '{"cart":[{"tea":2},{"cake":1}]}'])
				expect(last(hide(text, step('packed', { kind }), step(over)))[0], `${kind} ${over}`).toMatchObject({ text, steps: [{ id: over }, { id: 'packed' }] });
		// Another cipher can be under it, and more than what's searched comes out whole.
		expect(last(hide(order, step('caesar', { places: 13 }), step('packed'), step('base64')))[0]).toMatchObject({ text: order, steps: [{ id: 'base64' }, { id: 'packed' }, { id: 'caesar' }] });
		const random = dice(8);
		const long = Array.from({ length: 900 }, () => ['tea', 'cake', 'lemon', 'guest', 'table', 'window', 'cup', 'spoon'][Math.floor(random() * 8)]).join(' ');
		expect(last(hide(long, step('packed'), step('base64')))[0]!.text).toBe(long);
		const packed = code.pack(new Uint8Array(3_000_000).fill(65), 'gzip');
		expect(() => code.unpack(packed), 'more than 1 MB').toThrow();
		expect(code.unpack(code.pack(new Uint8Array(1 << 20).fill(65), 'zlib')).length).toBe(1 << 20);
		expect(() => code.unpack(packed.subarray(0, 40)), 'cut off').toThrow();
		const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
		const [picture] = last(png);
		expect(picture).toMatchObject({ steps: [{ id: 'base64' }], binary: true });
		expect(Math.min(picture!.evidence, picture!.lead)).toBeGreaterThan(10);
	}, 120_000);

	it('reads the radio alphabet, but not from a word or two', () => {
		expect(signs.toRadio('Meet 9x!')).toBe('Mike Echo Echo Tango / Nine X-ray');
		for (const said of ['Mike Echo Echo Tango', 'mike-echo-echo-tango', 'MIKE, ECHO, ECHO, TANGO', 'Mike\u00a0Echo Echo Tango']) expect(last(said)[0], said).toMatchObject({ text: 'MEET', steps: [{ id: 'radio' }] });
		expect(signs.fromRadio('X-ray x ray Alpha Juliet Whisky niner')).toBe('XXAJW9');
		expect(last('Hotel India')[0]!.steps).toEqual([]);
		expect(last('Romeo loves the Hotel Victor')[0]!.steps).toEqual([]);
	}, 60_000);

	it('tells text from bytes', () => {
		expect(readable(Uint8Array.of(0xff, 0xfe))).toBeNull();
		expect(asText(code.fromNumbers('[72, 101, 108, 108, 111]', 10))).toBe('Hello');
	});
});
