import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { alphabetOf, decode, DIGITS, encode, LETTERS, MARKED, PROCEDURES, readSignals, SIGNS, without, written, type Alphabet } from '../src/lib/morse';
import { lasts, listen, readRuns, render, timeline, type Run } from '../src/lib/morse-sound';
import { convertText } from '../src/lib/text-codes';
import { dice } from '../src/security/cipher/solve';

const code = (text: string) => written(encode(text));

describe('signals', () => {
	it('are those of the recommendation ITU-R M.1677-1', () => {
		// Copied from its PDF, where a minus stands for a long signal.
		const itu =
			'a . − i . . r . − . b − . . . j . − − − s . . . c − . − . k − . − t − d − . . l . − . . u . . − e . m − − v . . . − é . . − . . n − . w . − − f . . − . o − − − x − . . − g − − . p . − − . y − . − − h . . . . q − − . − z − − . . ' +
			'1 . − − − − 6 − . . . . 2 . . − − − 7 − − . . . 3 . . . − − 8 − − − . . 4 . . . . − 9 − − − − . 5 . . . . . 0 − − − − −';
		for (const [, sign, signal] of itu.matchAll(/([a-zé\d]) ((?:[.−] ?)+)/g))
			expect(code(sign!), sign).toBe(signal!.replace(/ /g, '').replace(/−/g, '-'));
		expect(Object.fromEntries(SIGNS)).toMatchObject({ '.': '.-.-.-', ',': '--..--', ':': '---...', '?': '..--..', "'": '.----.', '-': '-....-', '/': '-..-.', '(': '-.--.', ')': '-.--.-', '"': '.-..-.', '=': '-...-', '+': '.-.-.', '@': '.--.-.' });
		expect(new Set([...LETTERS, ...DIGITS, ...SIGNS].map(([, signal]) => signal)).size, 'no signal twice').toBe(26 + 10 + SIGNS.length);
	});

	it.each([
		['latin', 'THE TEA IS READY, 9 CUPS?', '- .... . / - . .- / .. ... / .-. . .- -.. -.-- --..-- / ----. / -.-. ..- .--. ... ..--..'],
		['cyrillic', 'ПРИВЕТ, МИР', '.--. .-. .. .-- . - --..-- / -- .. .-.'],
		['greek', 'ΚΟΣΜΕ', '-.- --- ... -- .'],
		['arabic', 'مرحبا', '-- .-. .... -... .-'],
		['hebrew', 'שלום', '... .-.. . --'],
		// K, TK and so on: one Latin letter for a sign, or two.
		['devanagari', 'नमस्ते भारत', '-. -- - ... .-- ..-. / . -... .- .-. .--']
	] as [Alphabet, string, string][])('go both ways: %s', (alphabet, text, signals) => {
		expect(alphabetOf(text)).toBe(alphabet);
		expect(code(text)).toBe(signals);
		expect(decode(signals, alphabet)).toEqual({ text, unknown: [] });
	});

	it('write every letter of Hindi and Marathi so that it can be read again', () => {
		for (const text of ['क्षमा कीजिए', 'ज्ञान और श्रम', 'त्रिकोण, मित्र', 'अँधेरा', 'दुःख', 'बढ़िया लड़का', 'मराठी माणूस', 'ऋ'.replace('ऋ', 'ऐनक'), 'विश्वविद्यालय', 'ममता', 'हिन्दी में तार'])
			expect(decode(code(text), 'devanagari').text.normalize('NFD'), text).toBe(text.normalize('NFD'));
	});

	it('send the Ukrainian И as -.--, and І as ..', () => {
		// https://uk.wikipedia.org/wiki/Абетка_Морзе
		expect(code('Київ')).toBe('-.- -.-- .---. .--');
		expect(code('Кит і кіт')).toBe('-.- -.-- - / .. / -.- .. -');
		expect(code('Кит и мышь'), 'in Russian').toBe('-.- .. - / .. / -- -.-- ---- -..-');
		expect(decode('-.- -.-- .---. .--', 'cyrillic').text).toBe('КИЇВ');
		expect(decode('-.- -.-- -', 'cyrillic', 'Кіт').text).toBe('КИТ');
		expect(decode('-- -.-- ---- -..-', 'cyrillic').text).toBe('МЫШЬ');
	});

	it('name what has no signal, and keep it', () => {
		const words = encode('Tea 茶 & ☕');
		expect(without(words)).toEqual(['茶', '☕']);
		expect(written(words)).toBe('- . .- / [茶] / .-... / [☕]');
		expect(decode(written(words)).text).toBe('TEA 茶 & ☕');
		expect(decode('... ....... -')).toEqual({ text: 'S[.......]T', unknown: ['.......'] });
		expect(code('S[.......]T'), 'the signal itself, not seven full stops').toBe('... ....... -');
		expect(without(encode('So [...] it is')), 'something left out').toEqual(['[', ']']);
		// A letter with marks that nobody has a signal for goes without them.
		expect(code('crème brûlée')).toBe('-.-. .-. .-..- -- . / -... .-. ..- .-.. ..-.. .');
		expect(code('Straße')).toBe(code('STRASSE'));
		expect(code('أهلا')).toBe(code('اهلا'));
		// From an Urdu keyboard. Letters that Arabic doesn't have stay without a signal.
		expect(code('ہیک')).toBe(code('هيك'));
		expect(without(encode('چائے'))).toEqual(['چ', 'ے']);
	});

	it('read what people type and copy', () => {
		expect(readSignals('··· −−− ··· | –• ')).toEqual([['...', '---', '...'], ['-.']]);
		for (const text of ['.... .. / - .... . .-. .', '.... ..   - .... . .-. .', '•••• ••\n– •••• • •–• •', '.... .. // - .... . .-. .']) expect(decode(text).text, text).toBe('HI THERE');
		expect(decode('').text).toBe('');
		expect(decode('...---... -.-.-').text).toBe('<SOS><KA>');
		expect(code('<SK>')).toBe('...-.-');
		expect(new Set(PROCEDURES.map(([name]) => name)).size).toBe(PROCEDURES.length);
		expect(decode('..-..').text, 'the letter that’s in the recommendation comes first').toBe('É');
		expect(MARKED[0]).toEqual(['É', '..-..']);
		// The converter for developers has the same tables, and only the signs it names.
		expect(convertText('morse', 'encode', 'Tea, 9?')).toBe('- . .- --..-- / ----. ..--..');
		expect(() => convertText('morse', 'encode', 'a&b')).toThrow();
	});
});

describe('timing', () => {
	const at = (text: string, letters: number, overall = letters) => timeline(encode(text), { letters, overall });
	it('counts PARIS and the gap after it as 50 units', () => {
		const unit = 1.2 / 20;
		expect(lasts(at('PARIS PARIS', 20)) / unit).toBeCloseTo(50 + 43, 5);
		// A word a minute is that word once a minute.
		expect((lasts(at('PARIS PARIS', 20)) - lasts(at('PARIS', 20))) * 20).toBeCloseTo(60, 5);
	});
	it('makes only the gaps longer for a slower message', () => {
		const parts = at('PARIS PARIS', 18, 6);
		expect(parts.filter(({ on }) => on).map(({ seconds }) => seconds)).toEqual(at('PARIS PARIS', 18).filter(({ on }) => on).map(({ seconds }) => seconds));
		expect((lasts(parts) - lasts(at('PARIS', 18, 6))) * 6).toBeCloseTo(60, 5);
	});
	it('flashes at most three times a second at seven words a minute', () => {
		const starts: number[] = [];
		let time = 0;
		for (const { on, seconds } of at('5555 EEEE HIS', 7)) {
			if (on) starts.push(time);
			time += seconds;
		}
		for (let i = 3; i < starts.length; i++) expect(starts[i]! - starts[i - 3]!).toBeGreaterThan(1);
	});
	it('makes a sound without hard edges', () => {
		const sound = render(at('E', 20), 600, 16_000);
		expect(Math.abs(sound[0]!)).toBe(0);
		expect(sound.reduce((most, value) => Math.max(most, Math.abs(value)), 0)).toBeCloseTo(0.5, 2);
		const jump = sound.reduce((most, value, i) => Math.max(most, Math.abs(value - (sound[i - 1] ?? 0))), 0);
		expect(jump).toBeLessThan(0.13);
	});
});

describe('listening', () => {
	const random = dice(11);
	const noise = () => Math.sqrt(-2 * Math.log(random() + 1e-12)) * Math.cos(2 * Math.PI * random());
	const TEXT = 'MEET ME AT THE OLD BRIDGE AT 9, BRING 2 CUPS';
	const hear = (sound: Float32Array, rate = 8000) => {
		const heard = listen(sound, rate);
		return heard && { text: decode(heard.code).text, speed: heard.speed, hz: heard.hz };
	};

	it('reads a file that another program made', () => {
		// pycw 1.1.0: output_wave('morse-pycw.wav', 'SOS TEA 5', wpm=30, tone=700, sample_rate=8000)
		const wav = readFileSync(new URL('./fixtures/morse-pycw.wav', import.meta.url));
		const sound = Float32Array.from({ length: (wav.length - 44) >> 1 }, (_, i) => wav.readInt16LE(44 + 2 * i) / 32768);
		const heard = hear(sound)!;
		expect(heard.text).toBe('SOS TEA 5');
		expect(heard.speed).toBeCloseTo(30, -0.5);
		expect(heard.hz).toBeCloseTo(700, -1);
	});

	it.each([
		[5, 5, 420, 0.1],
		[13, 13, 1000, 0.3],
		[20, 20, 600, 0.3],
		[35, 35, 800, 0.1],
		[18, 6, 700, 0.3]
	])('finds the speed and the pitch: %i and %i words a minute, %i Hz, noise %f', (letters, overall, hz, loud) => {
		const sound = render(timeline(encode(TEXT), { letters, overall }), hz, 8000).map((value) => value + loud * noise());
		const heard = hear(sound)!;
		expect(heard.text).toBe(TEXT);
		expect(Math.abs(heard.speed / letters - 1)).toBeLessThan(0.1);
		expect(Math.abs(heard.hz - hz)).toBeLessThan(8);
	});

	it('follows a signal that fades, and isn’t confused by a hum', () => {
		const sound = render(timeline(encode(TEXT), { letters: 15, overall: 15 }), 650, 16_000);
		const faded = sound.map((value, i) => value * (0.55 + 0.45 * Math.sin(i / 30_000)) + 0.2 * Math.sin((2 * Math.PI * 300 * i) / 16_000) + 0.02 * noise());
		expect(hear(faded, 16_000)!.text).toBe(TEXT);
	});

	it('says when there’s none', () => {
		expect(listen(new Float32Array(40_000), 8000)).toBeNull();
		expect(listen(new Float32Array(10), 8000)).toBeNull();
		expect(listen(new Float32Array(40_000).map(() => 0.3 * noise()), 8000)).toBeNull();
		expect(listen(new Float32Array(40_000).map((_, i) => 0.4 * Math.sin(i / 3)), 8000)).toBeNull();
	});

	it('takes no voice for Morse code, nor single signals', () => {
		// A voice has overtones, and its pitch goes up and down with every syllable.
		let phase = 0;
		const voice = Float32Array.from({ length: 48_000 }, (_, i) => {
			const time = i / 8000;
			phase += (2 * Math.PI * (210 + 28 * Math.sin(4.1 * time) + 14 * Math.sin(13.7 * time))) / 8000;
			const loud = Math.max(0, Math.sin(2 * Math.PI * 2.1 * time) + 0.5 * Math.sin(2 * Math.PI * 3.4 * time));
			return 0.2 * loud * (Math.sin(phase) + 0.6 * Math.sin(2 * phase) + 0.4 * Math.sin(3 * phase));
		});
		expect(listen(voice, 8000)).toBeNull();
		for (const text of ['E', 'T', 'TEE', 'ET ET']) expect(listen(render(timeline(encode(text), { letters: 15, overall: 15 }), 600, 8000), 8000), text).toBeNull();
		for (const text of ['A', 'HI', 'SOS']) expect(hear(render(timeline(encode(text), { letters: 15, overall: 15 }), 600, 8000))?.text, text).toBe(text);
	});

	it('reads what somebody taps by hand, at any pace', () => {
		const tap = (text: string, unit: number, sloppy: number): Run[] =>
			timeline(encode(text), { letters: 1.2 / unit, overall: 1.2 / unit }).map(({ on, seconds }) => ({ on, seconds: seconds * Math.exp(sloppy * (random() * 2 - 1)) }));
		for (const unit of [0.06, 0.12, 0.3])
			for (const text of ['SOS', 'TEA', 'HELLO WORLD', 'KETTLE', 'RADIO MORSE']) expect(decode(readRuns(tap(text, unit, 0.18))!.code).text, `${text} ${unit}`).toBe(text);
		expect(readRuns([])).toBeNull();
		expect(readRuns([{ on: false, seconds: 3 }])).toBeNull();
		expect(readRuns([{ on: true, seconds: 0.1 }])!.code).toBe('.');
		expect(readRuns([{ on: true, seconds: 0.7 }])!.code).toBe('-');
	});
});
