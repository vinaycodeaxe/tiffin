import { describe, expect, it } from 'vitest';
import {
	builtinAi,
	chunkText,
	detectLanguage,
	languageLabel,
	subtitlesToText,
	summarizeLong,
	translatablePieces,
	translateDocument,
	type LanguageDetectorApi,
	type SummarizerInstance,
	type SummarizerOptions,
	type TranslatorApi,
	type TranslatorInstance
} from '../src/lib/builtin-ai';

const upper: TranslatorInstance = { translate: async (t) => t.toUpperCase() };

const SRT = `1
00:00:01,000 --> 00:00:02,500
Hello there.
How are you?

2
00:00:03,000 --> 00:00:04,000
12 apples
`;

describe('feature detection', () => {
	it('finds nothing in browsers without built-in AI', () => {
		expect(builtinAi({})).toEqual({ translator: undefined, detector: undefined, summarizer: undefined });
		expect(builtinAi({ Translator: 42 }).translator).toBeUndefined();
	});
	it('finds the Chrome APIs when present', () => {
		const Translator: TranslatorApi = { availability: async () => 'available', create: async () => upper };
		const ai = builtinAi({ Translator, Summarizer: class { static availability() {} static create() {} } });
		expect(ai.translator).toBe(Translator);
		expect(ai.summarizer).toBeDefined();
		expect(ai.detector).toBeUndefined();
	});
	it('names languages in English and in their own script', () => {
		expect(languageLabel('hi')).toBe('Hindi · हिन्दी');
		expect(languageLabel('en')).toBe('English');
	});
});

describe('chunking', () => {
	it('splits long text at paragraph, sentence or word breaks within the limit', () => {
		const text = `${'Para one is short. '.repeat(10)}\n\n${'Second paragraph sentence. '.repeat(30)}`;
		const chunks = chunkText(text, 300);
		expect(chunks.join('')).toBe(text);
		for (const c of chunks) expect(c.length).toBeLessThanOrEqual(300);
		expect(chunks[0]!.endsWith('\n\n')).toBe(true);
		expect(chunkText('short', 100)).toEqual(['short']);
		expect(chunkText('x'.repeat(250), 100).map((c) => c.length)).toEqual([100, 100, 50]);
	});
});

describe('translation', () => {
	it('keeps the layout of plain text', async () => {
		const text = 'First line\nsame paragraph\n\n\nNew paragraph.\n';
		expect(translatablePieces(text).map((p) => p.text).join('')).toBe(text);
		const progress: number[] = [];
		const out = await translateDocument(upper, text, { onProgress: (p) => progress.push(p.done) });
		expect(out).toBe('FIRST LINE\nSAME PARAGRAPH\n\n\nNEW PARAGRAPH.\n');
		expect(progress).toEqual([0, 1, 2]);
	});

	it('translates only subtitle text, keeping numbers and timestamps', async () => {
		expect(translatablePieces(SRT).map((p) => p.text).join('')).toBe(SRT);
		const out = await translateDocument(upper, SRT);
		expect(out).toBe(SRT.replace('Hello there.\nHow are you?', 'HELLO THERE.\nHOW ARE YOU?').replace('12 apples', '12 APPLES'));
		const vtt = 'WEBVTT\n\n00:01.000 --> 00:02.000\nhola\n';
		expect(await translateDocument(upper, vtt)).toBe('WEBVTT\n\n00:01.000 --> 00:02.000\nHOLA\n');
	});

	it('splits huge paragraphs to fit the model and can be stopped', async () => {
		const calls: number[] = [];
		const counting: TranslatorInstance = { translate: async (t) => (calls.push(t.length), t) };
		const long = 'word '.repeat(1000);
		expect(await translateDocument(counting, long, { maxChars: 400 })).toBe(long);
		expect(Math.max(...calls)).toBeLessThanOrEqual(400);
		const ctrl = new AbortController();
		ctrl.abort();
		await expect(translateDocument(upper, 'a\n\nb', { signal: ctrl.signal })).rejects.toThrow();
	});

	it('detects the language only when confident', async () => {
		const make = (results: { detectedLanguage: string; confidence: number }[]): LanguageDetectorApi => ({
			availability: async () => 'available',
			create: async () => ({ detect: async () => results })
		});
		expect(await detectLanguage(make([{ detectedLanguage: 'hi', confidence: 0.97 }]), 'नमस्ते')).toEqual({ detectedLanguage: 'hi', confidence: 0.97 });
		expect(await detectLanguage(make([{ detectedLanguage: 'und', confidence: 0.9 }]), '???')).toBeNull();
		expect(await detectLanguage(make([{ detectedLanguage: 'fr', confidence: 0.2 }]), 'x')).toBeNull();
	});
});

describe('summarizing', () => {
	function fake(quota: number) {
		const created: SummarizerOptions[] = [];
		const inputs: string[] = [];
		let destroyed = 0;
		const create = async (options: SummarizerOptions): Promise<SummarizerInstance> => {
			created.push(options);
			return {
				inputQuota: quota,
				measureInputUsage: async (t) => t.length,
				summarize: async (t) => {
					inputs.push(t);
					return `[${options.type}:${t.length}]`;
				},
				destroy: () => void destroyed++
			};
		};
		return { create, created, inputs, destroyed: () => destroyed };
	}

	it('summarizes short text in one call', async () => {
		const f = fake(1000);
		expect(await summarizeLong(f.create, 'Short text.', { type: 'key-points' })).toBe('[key-points:11]');
		expect(f.inputs).toEqual(['Short text.']);
		expect(f.destroyed()).toBe(1);
	});

	it('summarizes long text in pieces, then summarizes the summaries', async () => {
		const f = fake(500);
		const text = 'This sentence is about forty characters. '.repeat(60);
		const progress: string[] = [];
		const out = await summarizeLong(f.create, text, { type: 'headline', length: 'short' }, { onProgress: (p) => progress.push(`${p.done}/${p.total}`) });
		expect(out).toMatch(/^\[headline:\d+\]$/);
		expect(f.inputs.slice(0, -1).every((t) => t.length <= 500)).toBe(true);
		expect(f.created.some((o) => o.type === 'tldr')).toBe(true);
		expect(f.created.at(-1)!.type).toBe('headline');
		expect(progress.length).toBeGreaterThan(2);
		expect(f.destroyed()).toBe(f.created.length);
	});

	it('reads subtitles as plain text', () => {
		expect(subtitlesToText(SRT)).toBe('Hello there. How are you? 12 apples');
	});
});
