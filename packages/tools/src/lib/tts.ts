/**
 * Kokoro-82M text to speech: text normalisation, sentence chunking, phonemes → tokens, voices and WAV output.
 * The normalisation and phoneme post-processing follow kokoro.js (https://github.com/hexgrad/kokoro, Apache-2.0).
 */

import { wordsIndian } from './numwords';

export const SAMPLE_RATE = 24_000;
export const STYLE_DIM = 256;
/** Kokoro reads at most 512 tokens: 510 phonemes plus a start and an end pad. */
export const MAX_TOKENS = 510;

export const KOKORO_DIR = '/models/kokoro-82m-v1.0';
export const MODEL_PATH = `${KOKORO_DIR}/model_quantized.onnx`;
export const TOKENIZER_PATH = `${KOKORO_DIR}/tokenizer.json`;
export const voicePath = (id: string) => `${KOKORO_DIR}/voices/${id}.bin`;

export interface Voice {
	id: string;
	name: string;
	accent: 'American' | 'British';
	gender: 'Female' | 'Male';
	/** Kokoro's published quality grade for the voice. */
	grade: string;
	/** eSpeak NG language for phonemes. */
	lang: 'en-us' | 'en';
}

const v = (id: string, name: string, grade: string): Voice => ({
	id,
	name,
	grade,
	accent: id[0] === 'b' ? 'British' : 'American',
	gender: id[1] === 'm' ? 'Male' : 'Female',
	lang: id[0] === 'b' ? 'en' : 'en-us'
});

export const VOICES: Voice[] = [
	v('af_heart', 'Heart', 'A'),
	v('af_bella', 'Bella', 'A-'),
	v('af_nicole', 'Nicole', 'B-'),
	v('am_michael', 'Michael', 'C+'),
	v('am_fenrir', 'Fenrir', 'C+'),
	v('am_puck', 'Puck', 'C+'),
	v('bf_emma', 'Emma', 'B-'),
	v('bf_isabella', 'Isabella', 'C'),
	v('bm_george', 'George', 'C'),
	v('bm_fable', 'Fable', 'C')
];

// ── Text normalisation (numbers, money, abbreviations) ──

/** Years, clock times and decimals read the way people say them. */
function sayNumber(m: string): string {
	if (m.includes('.')) return m;
	if (m.includes(':')) {
		const [h, min] = m.split(':').map(Number) as [number, number];
		if (min === 0) return `${h} o'clock`;
		return min < 10 ? `${h} oh ${min}` : `${h} ${min}`;
	}
	const year = parseInt(m.slice(0, 4), 10);
	if (year < 1100 || year % 1000 < 10) return m;
	const left = m.slice(0, 2);
	const right = parseInt(m.slice(2, 4), 10);
	const s = m.endsWith('s') ? 's' : '';
	if (year % 1000 >= 100 && year % 1000 <= 999) {
		if (right === 0) return `${left} hundred${s}`;
		if (right < 10) return `${left} oh ${right}${s}`;
	}
	return `${left} ${right}${s}`;
}

function sayMoney(m: string): string {
	const bill = m[0] === '$' ? 'dollar' : 'pound';
	const amount = m.slice(1);
	if (Number.isNaN(Number(amount))) return `${amount} ${bill}s`;
	if (!amount.includes('.')) return `${amount} ${bill}${amount === '1' ? '' : 's'}`;
	const [b, c = ''] = amount.split('.') as [string, string];
	const d = parseInt(c.padEnd(2, '0'), 10);
	const coins = m[0] === '$' ? (d === 1 ? 'cent' : 'cents') : d === 1 ? 'penny' : 'pence';
	return `${b} ${bill}${b === '1' ? '' : 's'} and ${d} ${coins}`;
}

/** ₹1,25,000.50 / Rs. 125000.50 → "one lakh twenty-five thousand rupees and fifty paise" (said the Indian way). */
function sayRupees(m: string): string {
	const [r = '0', p] = m.replace(/^(?:₹|Rs\.?|INR)\s*/i, '').replace(/,/g, '').split('.') as [string, string | undefined];
	const whole = Number(r);
	if (!Number.isSafeInteger(whole)) return m;
	const rupees = `${wordsIndian(whole)} rupee${whole === 1 ? '' : 's'}`;
	const paise = p ? parseInt(p.padEnd(2, '0').slice(0, 2), 10) : 0;
	return paise ? `${rupees} and ${wordsIndian(paise)} paise` : rupees;
}

const sayDecimal = (m: string) => {
	const [a, b = ''] = m.split('.') as [string, string];
	return `${a} point ${b.split('').join(' ')}`;
};

/** Prepare text for phonemisation: quotes, punctuation, abbreviations, numbers and currency. */
export function normalizeText(text: string): string {
	return text
		.replace(/[‘’]/g, "'")
		.replace(/«/g, '“')
		.replace(/»/g, '”')
		.replace(/[“”]/g, '"')
		.replace(/\(/g, '«')
		.replace(/\)/g, '»')
		.replace(/、/g, ', ')
		.replace(/。/g, '. ')
		.replace(/！/g, '! ')
		.replace(/，/g, ', ')
		.replace(/：/g, ': ')
		.replace(/；/g, '; ')
		.replace(/？/g, '? ')
		.replace(/[^\S \n]/g, ' ')
		.replace(/ {2,}/g, ' ')
		.replace(/(?<=\n) +(?=\n)/g, '')
		.replace(/\bD[Rr]\.(?= [A-Z])/g, 'Doctor')
		.replace(/\b(?:Mr\.|MR\.(?= [A-Z]))/g, 'Mister')
		.replace(/\b(?:Ms\.|MS\.(?= [A-Z]))/g, 'Miss')
		.replace(/\b(?:Mrs\.|MRS\.(?= [A-Z]))/g, 'Mrs')
		.replace(/\betc\.(?! [A-Z])/gi, 'etc')
		.replace(/\b(y)eah?\b/gi, "$1e'a")
		.replace(/(?:₹|\bRs\.?|\bINR) ?\d+(?:,\d+)*(?:\.\d+)?/gi, sayRupees)
		.replace(/\d*\.\d+|\b\d{4}s?\b|(?<!:)\b(?:[1-9]|1[0-2]):[0-5]\d\b(?!:)/g, sayNumber)
		.replace(/(?<=\d),(?=\d)/g, '')
		.replace(/[$£]\d+(?:\.\d+)?(?: hundred| thousand| (?:[bm]|tr)illion)*\b|[$£]\d+\.\d\d?\b/gi, sayMoney)
		.replace(/\d*\.\d+/g, sayDecimal)
		.replace(/(?<=\d)-(?=\d)/g, ' to ')
		.replace(/(?<=\d)S/g, ' S')
		.replace(/(?<=[BCDFGHJ-NP-TV-Z])'?s\b/g, "'S")
		.replace(/(?<=X')S\b/g, 's')
		.replace(/(?:[A-Za-z]\.){2,} [a-z]/g, (m) => m.replace(/\./g, '-'))
		.replace(/(?<=[A-Z])\.(?=[A-Z])/gi, '-')
		.trim();
}

// ── Sentences ──

/**
 * Split text into sentences for speaking one at a time (so audio starts quickly and every piece fits the
 * model), keeping each under `max` characters by breaking long ones at commas, then at spaces.
 */
export function splitSentences(text: string, max = 260): string[] {
	const out: string[] = [];
	for (const para of text.split(/\n\s*\n|\n/)) {
		const sentences = para.match(/[^.!?…।]+(?:[.!?…।]+["'”’)\]]*|$)/g) ?? [];
		for (const raw of sentences) {
			let s = raw.trim();
			while (s.length > max) {
				const window = s.slice(0, max);
				let cut = Math.max(window.lastIndexOf(', '), window.lastIndexOf('; '), window.lastIndexOf(': '), window.lastIndexOf(' — '));
				if (cut < max * 0.3) cut = window.lastIndexOf(' ');
				if (cut < max * 0.3) cut = max - 1;
				out.push(s.slice(0, cut + 1).trim());
				s = s.slice(cut + 1).trim();
			}
			if (/[\p{L}\p{N}]/u.test(s)) out.push(s);
		}
	}
	return out;
}

// ── Phonemes ──

export type EspeakPhonemize = (text: string, language: string) => Promise<string[]>;

const PUNCTUATION = ';:,.!?¡¿—…"«»“”(){}[]';
const PUNCTUATION_RUN = new RegExp(`(\\s*[${PUNCTUATION.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}]+\\s*)+`, 'g');

/** Kokoro-specific fixes to eSpeak NG's IPA. */
export function postProcessPhonemes(ps: string, lang: Voice['lang']): string {
	let out = ps
		// "Kokoro" as its authors say it (eSpeak NG 1.52 writes the American vowel as ɔː, older versions oː).
		.replace(/kəkˈ[oɔ]ːɹoʊ/g, 'kˈoʊkəɹoʊ')
		.replace(/kəkˈɔːɹəʊ/g, 'kˈəʊkəɹəʊ')
		.replace(/ʲ/g, 'j')
		.replace(/r/g, 'ɹ')
		.replace(/x/g, 'k')
		.replace(/ɬ/g, 'l')
		.replace(/(?<=[a-zɹː])(?=hˈʌndɹɪd)/g, ' ')
		.replace(/ z(?=[;:,.!?¡¿—…"«»“” ]|$)/g, 'z');
	if (lang === 'en-us') out = out.replace(/(?<=nˈaɪn)ti(?!ː)/g, 'di');
	return out.trim();
}

/** Phonemise normalised text with eSpeak NG, keeping punctuation (Kokoro uses it for pauses and intonation). */
export async function phonemize(text: string, lang: Voice['lang'], espeak: EspeakPhonemize): Promise<string> {
	const parts: { text: string; punct: boolean }[] = [];
	let last = 0;
	for (const m of text.matchAll(PUNCTUATION_RUN)) {
		if (m.index > last) parts.push({ text: text.slice(last, m.index), punct: false });
		if (m[0]) parts.push({ text: m[0], punct: true });
		last = m.index + m[0].length;
	}
	if (last < text.length) parts.push({ text: text.slice(last), punct: false });
	const said = await Promise.all(parts.map(async (p) => (p.punct ? p.text : (await espeak(p.text, lang)).join(' '))));
	return postProcessPhonemes(said.join(''), lang);
}

/** Phoneme characters → Kokoro token ids (characters outside the vocabulary are dropped). */
export function tokenize(phonemes: string, vocab: Record<string, number>): number[] {
	const ids: number[] = [];
	for (const ch of phonemes) {
		const id = vocab[ch];
		if (id !== undefined) ids.push(id);
	}
	return ids;
}

/** Split a phoneme string that's too long for one pass, at word boundaries, into pieces of ≤ `max` tokens. */
export function splitTokens(phonemes: string, vocab: Record<string, number>, max = MAX_TOKENS): string[] {
	if (tokenize(phonemes, vocab).length <= max) return [phonemes];
	const out: string[] = [];
	let current = '';
	for (const word of phonemes.split(' ')) {
		const next = current ? `${current} ${word}` : word;
		if (tokenize(next, vocab).length > max && current) {
			out.push(current);
			current = word;
		} else current = next;
		while (tokenize(current, vocab).length > max) {
			out.push([...current].slice(0, max).join(''));
			current = [...current].slice(max).join('');
		}
	}
	if (current) out.push(current);
	return out;
}

/** The voice's style vector for an utterance of `tokens` phonemes (voice files hold one row per length). */
export function styleFor(voice: Float32Array, tokens: number): Float32Array {
	const rows = Math.floor(voice.length / STYLE_DIM);
	const row = Math.min(Math.max(tokens, 0), rows - 1);
	return voice.slice(row * STYLE_DIM, (row + 1) * STYLE_DIM);
}

// ── Audio ──

/** Join speech chunks with a short pause between sentences. */
export function joinAudio(chunks: Float32Array[], pauseSeconds = 0.12, sampleRate = SAMPLE_RATE): Float32Array {
	const gap = Math.round(pauseSeconds * sampleRate);
	const total = chunks.reduce((n, c) => n + c.length, 0) + gap * Math.max(0, chunks.length - 1);
	const out = new Float32Array(total);
	let o = 0;
	chunks.forEach((c, i) => {
		out.set(c, o);
		o += c.length + (i < chunks.length - 1 ? gap : 0);
	});
	return out;
}

/** 16-bit PCM mono WAV. */
export function encodeWav(samples: Float32Array, sampleRate = SAMPLE_RATE): Uint8Array {
	const bytes = new Uint8Array(44 + samples.length * 2);
	const view = new DataView(bytes.buffer);
	const text = (offset: number, s: string) => [...s].forEach((ch, i) => view.setUint8(offset + i, ch.charCodeAt(0)));
	text(0, 'RIFF');
	view.setUint32(4, 36 + samples.length * 2, true);
	text(8, 'WAVE');
	text(12, 'fmt ');
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 1, true);
	view.setUint32(24, sampleRate, true);
	view.setUint32(28, sampleRate * 2, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	text(36, 'data');
	view.setUint32(40, samples.length * 2, true);
	for (let i = 0; i < samples.length; i++) {
		const s = Math.max(-1, Math.min(1, samples[i]!));
		view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
	}
	return bytes;
}
