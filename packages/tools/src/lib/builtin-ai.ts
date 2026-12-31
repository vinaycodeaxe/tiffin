import { uiLabel } from '@tiffin/core';
/**
 * Chrome's built-in AI (Translator, LanguageDetector and Summarizer APIs, Chrome 138+).
 * Chrome downloads and runs the models itself; text never leaves the device. Everything here works on
 * injected globals, so it can be tested with fakes and degrades to "unavailable" in other browsers.
 */

export type Availability = 'unavailable' | 'downloadable' | 'downloading' | 'available';

export interface DownloadMonitor {
	addEventListener(type: 'downloadprogress', listener: (e: { loaded: number }) => void): void;
}

interface CreateOptions {
	monitor?: (m: DownloadMonitor) => void;
	signal?: AbortSignal;
}

export interface TranslatorInstance {
	translate(text: string, options?: { signal?: AbortSignal }): Promise<string>;
	readonly inputQuota?: number;
	measureInputUsage?(text: string, options?: { signal?: AbortSignal }): Promise<number>;
	destroy?(): void;
}

export interface TranslatorApi {
	availability(options: { sourceLanguage: string; targetLanguage: string }): Promise<Availability>;
	create(options: { sourceLanguage: string; targetLanguage: string } & CreateOptions): Promise<TranslatorInstance>;
}

export interface DetectedLanguage {
	detectedLanguage: string;
	confidence: number;
}

export interface LanguageDetectorApi {
	availability(options?: { expectedInputLanguages?: string[] }): Promise<Availability>;
	create(options?: CreateOptions): Promise<{ detect(text: string, options?: { signal?: AbortSignal }): Promise<DetectedLanguage[]>; destroy?(): void }>;
}

export type SummaryType = 'key-points' | 'tldr' | 'teaser' | 'headline';
export type SummaryLength = 'short' | 'medium' | 'long';

export interface SummarizerOptions {
	type?: SummaryType;
	format?: 'markdown' | 'plain-text';
	length?: SummaryLength;
	sharedContext?: string;
	expectedInputLanguages?: string[];
	outputLanguage?: string;
}

export interface SummarizerInstance {
	summarize(text: string, options?: { context?: string; signal?: AbortSignal }): Promise<string>;
	readonly inputQuota?: number;
	measureInputUsage?(text: string, options?: { signal?: AbortSignal }): Promise<number>;
	destroy?(): void;
}

export interface SummarizerApi {
	availability(options?: SummarizerOptions): Promise<Availability>;
	create(options?: SummarizerOptions & CreateOptions): Promise<SummarizerInstance>;
}

export interface BuiltinAi {
	translator?: TranslatorApi;
	detector?: LanguageDetectorApi;
	summarizer?: SummarizerApi;
}

/** The APIs this browser exposes (none outside Chrome/Edge with built-in AI). */
export function builtinAi(g: object = globalThis): BuiltinAi {
	const scope = g as { Translator?: TranslatorApi; LanguageDetector?: LanguageDetectorApi; Summarizer?: SummarizerApi };
	const ok = (x: unknown) => typeof x === 'function' || (typeof x === 'object' && x !== null);
	return {
		translator: ok(scope.Translator) && typeof scope.Translator!.availability === 'function' ? scope.Translator : undefined,
		detector: ok(scope.LanguageDetector) && typeof scope.LanguageDetector!.availability === 'function' ? scope.LanguageDetector : undefined,
		summarizer: ok(scope.Summarizer) && typeof scope.Summarizer!.availability === 'function' ? scope.Summarizer : undefined
	};
}

/** Languages Chrome's Translator supports (BCP 47). */
export const TRANSLATOR_LANGUAGES = [
	'en', 'hi', 'bn', 'mr', 'ta', 'te', 'kn', 'ar', 'bg', 'cs', 'da', 'de', 'el', 'es', 'fi', 'fr', 'he', 'hr', 'hu', 'id', 'it',
	'ja', 'ko', 'lt', 'nl', 'no', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl', 'sv', 'th', 'tr', 'uk', 'vi', 'zh', 'zh-Hant'
];

/** "Hindi · हिन्दी" — the interface name plus the language's own name. */
export function languageLabel(code: string, locale = 'en'): string {
	try {
		const translated = new Intl.DisplayNames([locale], { type: 'language' }).of(code) ?? code;
		const own = new Intl.DisplayNames([code], { type: 'language' }).of(code);
		return own && own.toLowerCase() !== translated.toLowerCase() ? `${translated} · ${own}` : translated;
	} catch {
		return code;
	}
}

/** Split text into pieces of at most `max` characters, preferring paragraph, then sentence, then word breaks. */
export function chunkText(text: string, max: number): string[] {
	if (max < 1) throw new RangeError('max must be positive');
	if (text.length <= max) return [text];
	const out: string[] = [];
	let rest = text;
	const minCut = Math.ceil(max * 0.3);
	while (rest.length > max) {
		const window = rest.slice(0, max);
		const after = (i: number, len: number) => (i >= 0 ? i + len : -1);
		let cut = after(window.lastIndexOf('\n\n'), 2);
		if (cut < minCut) cut = Math.max(...['. ', '? ', '! ', '। ', '.\n'].map((s) => after(window.lastIndexOf(s), s.length)));
		if (cut < minCut) cut = after(window.lastIndexOf(' '), 1);
		if (cut < minCut) cut = max;
		out.push(rest.slice(0, cut));
		rest = rest.slice(cut);
	}
	if (rest) out.push(rest);
	return out;
}

export interface Progress {
	done: number;
	total: number;
}

interface Piece {
	text: string;
	translate: boolean;
}

const CUE_TIME = /^\s*(?:\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{3}\s*-->\s*(?:\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{3}/;

/**
 * Break a document into pieces that should be translated (paragraphs; for SRT/VTT subtitles, each cue's
 * text) and pieces to keep as they are (blank lines, cue numbers, timestamps, headers).
 * Joining every piece's text gives back the original document (with \n line endings).
 */
export function translatablePieces(text: string): Piece[] {
	const lines = text.replace(/\r\n?/g, '\n').split('\n');
	const subtitles = /^WEBVTT/.test(lines[0] ?? '') || lines.some((l) => CUE_TIME.test(l));
	const pieces: Piece[] = [];
	let para = '';
	const flush = () => {
		if (para) pieces.push({ text: para, translate: true });
		para = '';
	};
	lines.forEach((line, i) => {
		const withBreak = i < lines.length - 1 ? `${line}\n` : line;
		const meta =
			subtitles &&
			(CUE_TIME.test(line) ||
				/^WEBVTT/.test(line) ||
				/^(NOTE|STYLE|REGION)\b/.test(line) ||
				(/^\d+$/.test(line.trim()) && CUE_TIME.test(lines[i + 1] ?? '')));
		if (!line.trim() || meta) {
			flush();
			const last = pieces.at(-1);
			if (last && !last.translate) last.text += withBreak;
			else pieces.push({ text: withBreak, translate: false });
		} else {
			para += withBreak;
		}
	});
	flush();
	return pieces.filter((p) => p.text);
}

/**
 * Translate a document piece by piece (so huge texts fit the model's input limit), keeping blank lines,
 * and subtitle numbering and timestamps, exactly as they were.
 */
export async function translateDocument(
	translator: TranslatorInstance,
	text: string,
	opts: { signal?: AbortSignal; onProgress?: (p: Progress) => void; maxChars?: number } = {}
): Promise<string> {
	const pieces = translatablePieces(text);
	const max = opts.maxChars ?? 1500;
	const work = pieces.filter((p) => p.translate);
	let done = 0;
	opts.onProgress?.({ done, total: work.length });
	const out: string[] = [];
	for (const piece of pieces) {
		if (!piece.translate) {
			out.push(piece.text);
			continue;
		}
		opts.signal?.throwIfAborted();
		const trailing = /\n*$/.exec(piece.text)![0];
		const body = piece.text.slice(0, piece.text.length - trailing.length);
		const parts: string[] = [];
		for (const chunk of chunkText(body, max)) parts.push(await translator.translate(chunk, { signal: opts.signal }));
		out.push(parts.join('') + trailing);
		opts.onProgress?.({ done: ++done, total: work.length });
	}
	return out.join('');
}

/** The most likely language of a text, or null when the detector isn't sure. */
export async function detectLanguage(api: LanguageDetectorApi, text: string, signal?: AbortSignal, minConfidence = 0.5): Promise<DetectedLanguage | null> {
	const detector = await api.create({ signal });
	try {
		const [top] = await detector.detect(text.slice(0, 2000), { signal });
		return top && top.detectedLanguage !== 'und' && top.confidence >= minConfidence ? top : null;
	} finally {
		detector.destroy?.();
	}
}

/**
 * Summarize text of any length: pieces that fit the model's input quota are summarized first, then the
 * partial summaries are summarized together in the requested style.
 */
export async function summarizeLong(
	create: (options: SummarizerOptions) => Promise<SummarizerInstance>,
	text: string,
	options: SummarizerOptions,
	opts: { context?: string; signal?: AbortSignal; onProgress?: (p: Progress) => void; depth?: number } = {}
): Promise<string> {
	const depth = opts.depth ?? 0;
	const summarizer = await create(options);
	try {
		const fits = async (t: string) => {
			const quota = summarizer.inputQuota;
			if (!quota || !Number.isFinite(quota) || !summarizer.measureInputUsage) return t.length <= 12_000;
			return (await summarizer.measureInputUsage(t, { signal: opts.signal })) <= quota;
		};
		if (await fits(text)) {
			opts.onProgress?.({ done: 0, total: 1 });
			const result = await summarizer.summarize(text, { context: opts.context, signal: opts.signal });
			opts.onProgress?.({ done: 1, total: 1 });
			return result.trim();
		}
		if (depth > 3) throw new Error('This text is too long to summarize on this device.');
		// Find a chunk size that fits, starting from a generous guess.
		let size = Math.min(text.length, 12_000);
		while (size > 500 && !(await fits(text.slice(0, size)))) size = Math.floor(size * 0.6);
		const chunks = chunkText(text, size);
		const partial: string[] = [];
		const piecewise = { ...options, type: 'tldr' as const, length: 'long' as const, format: 'plain-text' as const };
		const helper = await create(piecewise);
		try {
			for (let i = 0; i < chunks.length; i++) {
				opts.signal?.throwIfAborted();
				opts.onProgress?.({ done: i, total: chunks.length + 1 });
				partial.push((await helper.summarize(chunks[i]!, { context: opts.context, signal: opts.signal })).trim());
			}
		} finally {
			helper.destroy?.();
		}
		opts.onProgress?.({ done: chunks.length, total: chunks.length + 1 });
		const combined = partial.join('\n\n');
		return summarizeLong(create, combined, options, { ...opts, depth: depth + 1 });
	} finally {
		summarizer.destroy?.();
	}
}

/** Strip subtitle timing so a transcript reads as plain text (for summarizing .srt/.vtt files). */
export function subtitlesToText(text: string): string {
	return translatablePieces(text)
		.filter((p) => p.translate)
		.map((p) => p.text.replace(/<[^<>]+>/g, '').trim())
		.join(' ')
		.replace(/\s+/g, ' ')
		.trim();
}

/** A plain-language explanation for errors thrown by Chrome's built-in AI APIs. */
export function explainAiError(e: unknown): string {
	const name = (e as { name?: string } | null)?.name;
	if (name === 'NotAllowedError') return uiLabel('Chrome needs a click to start downloading the model — press the button again.');
	if (name === 'NotSupportedError') return uiLabel('Chrome can’t do that for this language or with these options on this device.');
	if (name === 'QuotaExceededError') return uiLabel('This text is too long for the model in one go — try a shorter part.');
	if (name === 'NetworkError') return uiLabel('Chrome couldn’t download the model. Check your connection and try again.');
	if (name === 'InvalidStateError') return uiLabel('The model isn’t ready yet. Try again in a moment.');
	const message = e instanceof Error ? e.message : String(e ?? '');
	return message || 'Something went wrong.';
}
