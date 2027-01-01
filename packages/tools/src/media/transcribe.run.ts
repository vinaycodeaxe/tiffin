import { isLoadFailure, phrase, renameFile, ToolError, type RunContext, type RunFn, type TFile } from '@tiffin/core';
import { builtinAi, type TranslatorInstance } from '../lib/builtin-ai';
import { ENGINE } from '../lib/engine';
import { loadPackFiles } from '../lib/packs';
import { LANGUAGES, LEVELS, type Level, type Spoken } from '../lib/spoken';
import { wordList } from '../lib/text';
import { bool, makeFile, str, throwIfAborted } from '../lib/util';
import type { ModelFacts } from '../lib/whisper';
import { Listener, type Chance, type Rest, type Segment } from './listener';

function stamp(seconds: number, sep: ',' | '.'): string {
	const ms = Math.max(0, Math.round(seconds * 1000));
	const h = Math.floor(ms / 3600000);
	const m = Math.floor((ms % 3600000) / 60000);
	const s = Math.floor((ms % 60000) / 1000);
	const pad = (n: number, w = 2) => String(n).padStart(w, '0');
	return `${pad(h)}:${pad(m)}:${pad(s)}${sep}${pad(ms % 1000, 3)}`;
}

export function toSrt(segments: Segment[]): string {
	return segments.map((s, i) => `${i + 1}\n${stamp(s.start, ',')} --> ${stamp(s.end, ',')}\n${s.text.trim()}\n`).join('\n');
}

export function toVtt(segments: Segment[]): string {
	return 'WEBVTT\n\n' + segments.map((s) => `${stamp(s.start, '.')} --> ${stamp(s.end, '.')}\n${s.text.trim()}\n`).join('\n');
}

export const FINDER = '/models/onnx-community/silero-vad/model.onnx';

const best = (...levels: Level[]): Level => LEVELS[Math.max(...levels.map((level) => LEVELS.indexOf(level)))]!;

export const modelFiles = (level: Level) =>
	['config.json', 'generation_config.json', 'tokenizer.json', 'onnx/encoder_model_quantized.onnx', 'onnx/decoder_model_merged_quantized.onnx'].map(
		(name) => `/models/onnx-community/whisper-${level}/${name}`
	);

/** Chrome says nothing when its download hangs or can't start. */
const PATIENCE = 30_000;

/**
 * Chrome's own translator into English, which does better than the speech models. Null where there's none for the language.
 * It may have to download something first, and only right after a click, so this comes before anything that takes time.
 */
async function openTranslator({ code }: Spoken, ctx: RunContext): Promise<TranslatorInstance | null> {
	const { translator } = builtinAi();
	const pair = { sourceLanguage: code, targetLanguage: 'en' };
	const silent = new AbortController();
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		const found = await translator?.availability(pair);
		if (!translator || !found || found === 'unavailable') return null;
		const report = (fraction: number) => {
			clearTimeout(timer);
			timer = setTimeout(() => silent.abort(), PATIENCE);
			if (found !== 'available') ctx.progress(fraction, 'Getting the translator', 'prepare');
		};
		report(0);
		return await translator.create({
			...pair,
			signal: AbortSignal.any([ctx.signal, silent.signal]),
			monitor: (monitor) => monitor.addEventListener('downloadprogress', ({ loaded }) => report(loaded))
		});
	} catch {
		throwIfAborted(ctx.signal);
		return null;
	} finally {
		clearTimeout(timer);
	}
}

/** The language to write down. `before` is what a smaller model took it for. */
function findLanguage(heard: Chance[], before?: Spoken): Spoken {
	if (!heard.length) throw new ToolError('No speech detected.');
	const written = ({ code }: Chance) => LANGUAGES.find((language) => language.code === code);
	const others = heard.filter((one) => !written(one));
	// With less than this it's more often music. Then nothing gets written anyway.
	if (others.reduce((sum, { chance }) => sum + chance, 0) > 0.5) {
		const { code, chance } = others[0]!;
		const language = new Intl.DisplayNames([document.documentElement.lang || 'en'], { type: 'language' }).of(code) ?? code;
		throw new ToolError(
			chance > 0.5 ? phrase('This sounds like {language}, which Tiffin can’t write down yet.', { language }) : 'Tiffin can’t write down this language yet.',
			'If it’s another language, choose it under “Language” and try again.'
		);
	}
	const likeliest = heard.find(written)!;
	return before && likeliest.chance <= 0.5 ? before : written(likeliest)!;
}

/** What a run keeps, so that another one can go on with the rest. Raise `version` when that wouldn't give the same any more. */
interface SoFar {
	version: 1;
	/** What is spoken. `found`: nobody has chosen it. */
	code: string;
	found: boolean;
	level: Level;
	lines: Segment[];
	/** Chrome couldn't translate one of them. */
	failed: boolean;
	rest: Rest;
}

export const run: RunFn = async (files, params, ctx) => {
	const file = files[0]!;
	const kept = ctx.kept as SoFar | undefined;
	const past = kept?.version === 1 ? kept : undefined;
	const chosen = LEVELS.find((level) => level === str(params.model)) ?? 'tiny';
	let spoken = LANGUAGES.find(({ name, code }) => (past ? code === past.code : name.toLowerCase() === str(params.language)));
	const toEnglish = () => bool(params.translate) && !!spoken && spoken.code !== 'en';
	let translator = toEnglish() ? await openTranslator(spoken!, ctx) : null;
	/**
	 * The chosen model, or a better one where that can't do it. A translation makes every misheard word worse, and only the
	 * best one can translate by itself.
	 */
	const needed = () => best(past?.level ?? chosen, spoken?.level ?? 'tiny', !toEnglish() ? 'tiny' : translator ? 'base' : 'small');
	const what = phrase('Getting the speech model');
	const listener = new Listener(ctx);
	const lines: Segment[] = past?.lines.slice() ?? [];
	const show = (some: Segment[]) => ctx.show?.({ kind: 'words', lines: some.slice(-3).map(({ start, text }) => ({ at: start, text: text.trim() })) });
	try {
		if (lines.length) show(lines);
		// In a recipe, the video goes on to a step that makes a new one. Without room for that, this needn't start.
		if (bool(params.keep) && file.type.startsWith('video/')) await listener.checkRoom(file);
		// Without a chosen language, it's probably the person's own. Some of those need a better model, which can find that out as well.
		const own = [document.documentElement.lang, navigator.language].map((tag) => tag.split('-')[0]);
		const likely = !spoken && LANGUAGES.some(({ code, level }) => level === 'base' && own.includes(code));
		let level = best(needed(), likely ? 'base' : 'tiny');
		const [engine, finder, ...model] = await loadPackFiles(ctx, what, [ENGINE.path, FINDER, ...modelFiles(level)]);
		const load = ([config, generation, tokenizer, encoder, decoder]: Uint8Array[]) => {
			const read = (json: Uint8Array | undefined) => JSON.parse(new TextDecoder().decode(json));
			return listener.load(level, engine!, encoder!, decoder!, { config: read(config), generation: read(generation), tokenizer: read(tokenizer) } satisfies ModelFacts);
		};
		await Promise.all([listener.read(file, engine!, finder!, past?.rest), load(model)]);
		/** Listens for the language. If that needs a better model, that one is asked again, as it also tells languages apart better. */
		const findOut = async (before?: Spoken): Promise<Spoken> => {
			const language = findLanguage(await listener.languages(), before);
			if (language !== before) {
				spoken = language;
				translator?.destroy?.();
				translator = toEnglish() ? await openTranslator(language, ctx) : null;
			}
			const better = best(level, needed());
			if (better === level) return language;
			await load(await loadPackFiles(ctx, what, modelFiles((level = better))));
			return findOut(language);
		};
		const found = spoken ? !!past?.found : !!(await findOut());
		const { code, name } = spoken!;
		/** Chrome translates each window while the next one is written down. A line that it can't translate stays as it was. */
		let translated: Promise<unknown> = Promise.resolve();
		let failed = past?.failed ?? false;
		for await (const { lines: fresh, rest } of listener.write(code, toEnglish() && !translator ? 'translate' : 'transcribe')) {
			lines.push(...fresh);
			const count = lines.length;
			const keep = () => ctx.keep?.({ version: 1, code, found, level, lines: lines.slice(0, count), failed, rest } satisfies SoFar);
			if (!translator) {
				keep();
				continue;
			}
			translated = translated.then(async () => {
				for (const line of fresh) {
					const english = await translator!.translate(line.text.trim(), { signal: ctx.signal }).catch(() => null);
					if (english) line.text = ` ${english}`;
					else failed = true;
				}
				if (fresh.length) show(fresh);
				keep();
			});
		}
		await translated;
		throwIfAborted(ctx.signal);
		if (failed) ctx.log(phrase("Chrome can't translate {value} to {value2} on this device.", { value: phrase(name), value2: phrase('English') }));
		if (found && lines.length) ctx.log(phrase('Spoken language: {language}', { language: phrase(name) }));
		if (listener.hard) {
			const detail = phrase('This was hard to understand, so many words may be wrong.');
			ctx.log(level === 'small' ? detail : phrase('{detail} {advice}', { detail, advice: phrase('Choose a higher “Accuracy” to get more of them right.') }));
		}
	} catch (cause) {
		throwIfAborted(ctx.signal);
		const { name, message } = cause as Error;
		// The app itself explains a file or a part of the tool that isn't there any more.
		if (cause instanceof ToolError || /^Not(Readable|Found)Error$/.test(name) || isLoadFailure(message)) throw cause;
		throw new ToolError('Transcription failed.', 'Close other tabs or apps and try again, or use a computer with more memory.', { cause });
	} finally {
		listener.stop();
		translator?.destroy?.();
	}

	if (!lines.length) throw new ToolError('No speech detected.');
	const text = lines
		.map((line) => line.text)
		.join('')
		.trim();
	ctx.log(phrase('Transcribed {value} words', { value: wordList(text).length }));
	const outputs = str(params.outputs, 'txt+srt');
	const out: TFile[] = [];
	if (outputs.includes('txt')) out.push(makeFile(renameFile(file.name, { ext: 'txt' }), 'text/plain', text + '\n'));
	if (outputs.includes('srt')) out.push(makeFile(renameFile(file.name, { ext: 'srt' }), 'application/x-subrip', toSrt(lines)));
	if (outputs === 'vtt') out.push(makeFile(renameFile(file.name, { ext: 'vtt' }), 'text/vtt', toVtt(lines)));
	if (bool(params.keep)) out.unshift(file);
	return out;
};
