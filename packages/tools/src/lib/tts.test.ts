import { describe, expect, it } from 'vitest';
import {
	encodeWav,
	joinAudio,
	MAX_TOKENS,
	normalizeText,
	phonemize,
	postProcessPhonemes,
	SAMPLE_RATE,
	splitSentences,
	splitTokens,
	STYLE_DIM,
	styleFor,
	tokenize,
	VOICES
} from './tts';

describe('normalizeText', () => {
	it('expands titles, money, years, times, decimals and ranges', () => {
		expect(normalizeText('Dr. Rao paid $5.50 for 2 pens.')).toBe('Doctor Rao paid 5 dollars and 50 cents for 2 pens.');
		expect(normalizeText('Mr. Shah was born in the 1990s and left at 10:05.')).toBe('Mister Shah was born in the 19 90s and left at 10 oh 5.');
		expect(normalizeText('Pi is 3.14')).toBe('Pi is 3 point 1 4');
		expect(normalizeText('Read pages 5-10 by 2000')).toBe('Read pages 5 to 10 by 2000');
		expect(normalizeText('It costs £1')).toBe('It costs 1 pound');
	});

	it('reads rupee amounts the Indian way, before 4-digit numbers are taken as years', () => {
		expect(normalizeText('₹1,25,000 only')).toBe('one lakh twenty-five thousand rupees only');
		expect(normalizeText('Pay Rs. 1250.5 today')).toBe('Pay one thousand two hundred fifty rupees and fifty paise today');
		expect(normalizeText('INR 1 per page, ₹500, then more')).toBe('one rupee per page, five hundred rupees, then more');
	});

	it('normalises quotes, brackets and spacing', () => {
		expect(normalizeText('  “Hi”   (there)  ')).toBe('"Hi" «there»');
		expect(normalizeText('a\u00a0b\tc')).toBe('a b c');
	});
});

describe('splitSentences', () => {
	it('splits at sentence ends and line breaks, keeping closing quotes', () => {
		expect(splitSentences('Hello there. How are you? “Fine!” she said\nNew line')).toEqual([
			'Hello there.',
			'How are you?',
			'“Fine!”',
			'she said',
			'New line'
		]);
		expect(splitSentences('नमस्ते। आप कैसे हैं?')).toEqual(['नमस्ते।', 'आप कैसे हैं?']);
	});

	it('drops punctuation-only pieces and breaks long sentences at commas, then spaces', () => {
		expect(splitSentences('... !!\n\nOk.')).toEqual(['Ok.']);
		const long = `${'word '.repeat(30).trim()}, ${'more '.repeat(30).trim()}.`;
		const parts = splitSentences(long, 200);
		expect(parts).toHaveLength(2);
		expect(parts[0]).toBe(`${'word '.repeat(30).trim()},`);
		expect(parts.every((p) => p.length <= 200)).toBe(true);
		const words = splitSentences('abc '.repeat(100), 50);
		expect(words.every((p) => p.length <= 50 && !p.startsWith(' '))).toBe(true);
		expect(words.join(' ')).toBe('abc '.repeat(100).trim());
	});
});

describe('phonemes', () => {
	it("applies Kokoro's fixes to eSpeak output", () => {
		expect(postProcessPhonemes('ɡˈʊd mˈɔːrnɪŋ', 'en-us')).toBe('ɡˈʊd mˈɔːɹnɪŋ');
		expect(postProcessPhonemes('lˈɒx', 'en')).toBe('lˈɒk');
		expect(postProcessPhonemes('nˈaɪnti', 'en-us')).toBe('nˈaɪndi');
		expect(postProcessPhonemes('nˈaɪnti', 'en')).toBe('nˈaɪnti');
		expect(postProcessPhonemes('tˈuː hˈʌndɹɪd', 'en-us')).toBe('tˈuː hˈʌndɹɪd');
		expect(postProcessPhonemes('wˈʌnhˈʌndɹɪd', 'en-us')).toBe('wˈʌn hˈʌndɹɪd');
		expect(postProcessPhonemes('kəkˈɔːɹoʊ spˈiːks', 'en-us')).toBe('kˈoʊkəɹoʊ spˈiːks');
		expect(postProcessPhonemes('kəkˈoːɹoʊ', 'en-us')).toBe('kˈoʊkəɹoʊ');
		expect(postProcessPhonemes('kəkˈɔːɹəʊ', 'en')).toBe('kˈəʊkəɹəʊ');
	});

	it('phonemises words and keeps punctuation for pauses', async () => {
		const calls: string[] = [];
		const espeak = async (text: string, lang: string) => {
			calls.push(`${lang}:${text}`);
			return [text.toUpperCase()];
		};
		expect(await phonemize('hello, world. ok', 'en', espeak)).toBe('HELLO, WORLD. OK');
		expect(calls).toEqual(['en:hello', 'en:world', 'en:ok']);
	});

	it('maps phonemes to token ids and splits long input at word boundaries', () => {
		const vocab: Record<string, number> = { a: 1, b: 2, ' ': 3 };
		expect(tokenize('ab?c a', vocab)).toEqual([1, 2, 3, 1]);
		expect(splitTokens('ab ab', vocab)).toEqual(['ab ab']);
		const long = Array.from({ length: 300 }, () => 'ab').join(' ');
		const parts = splitTokens(long, vocab);
		expect(parts.length).toBeGreaterThan(1);
		expect(parts.every((p) => tokenize(p, vocab).length <= MAX_TOKENS)).toBe(true);
		expect(parts.join(' ')).toBe(long);
		const word = 'a'.repeat(MAX_TOKENS * 2 + 5);
		expect(splitTokens(word, vocab).map((p) => p.length)).toEqual([MAX_TOKENS, MAX_TOKENS, 5]);
	});

	it('picks the style row for the utterance length', () => {
		const rows = 510;
		const voice = new Float32Array(rows * STYLE_DIM).map((_, i) => Math.floor(i / STYLE_DIM));
		expect(styleFor(voice, 12)[0]).toBe(12);
		expect(styleFor(voice, 12)).toHaveLength(STYLE_DIM);
		expect(styleFor(voice, 0)[0]).toBe(0);
		expect(styleFor(voice, 9999)[STYLE_DIM - 1]).toBe(rows - 1);
		expect(styleFor(voice, -3)[0]).toBe(0);
	});

	it('lists American and British voices with matching eSpeak languages', () => {
		expect(VOICES.filter((v) => v.accent === 'British').every((v) => v.lang === 'en' && v.id.startsWith('b'))).toBe(true);
		expect(VOICES.filter((v) => v.accent === 'American').every((v) => v.lang === 'en-us' && v.id.startsWith('a'))).toBe(true);
		expect(VOICES.find((v) => v.id === 'am_michael')?.gender).toBe('Male');
		expect(new Set(VOICES.map((v) => v.id)).size).toBe(VOICES.length);
	});
});

describe('audio', () => {
	it('joins sentences with a pause', () => {
		const a = new Float32Array([0.1, 0.2]);
		const b = new Float32Array([0.3]);
		const out = joinAudio([a, b], 0.5, 4);
		expect([...out]).toEqual([a[0], a[1], 0, 0, b[0]]);
		expect(joinAudio([])).toHaveLength(0);
	});

	it('encodes 16-bit mono WAV with clipping', () => {
		const wav = encodeWav(new Float32Array([0, 1, -1, 2, -0.5]));
		const view = new DataView(wav.buffer);
		const text = (o: number, n: number) => String.fromCharCode(...wav.slice(o, o + n));
		expect(text(0, 4)).toBe('RIFF');
		expect(text(8, 4)).toBe('WAVE');
		expect(view.getUint32(4, true)).toBe(wav.length - 8);
		expect(view.getUint16(22, true)).toBe(1);
		expect(view.getUint32(24, true)).toBe(SAMPLE_RATE);
		expect(view.getUint32(40, true)).toBe(10);
		expect([0, 1, 2, 3, 4].map((i) => view.getInt16(44 + i * 2, true))).toEqual([0, 32767, -32768, 32767, -16384]);
	});
});
