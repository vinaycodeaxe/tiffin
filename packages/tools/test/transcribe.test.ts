import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderMessage, type RunContext, type TFile } from '@tiffin/core';
import type { Task } from '../src/lib/whisper';
import type { Rest, Segment } from '../src/media/listener';

/** What the recording is like, and what the tool does with it. */
/** How likely each language is, by the first model and by those after it. */
let guesses: Record<string, number>[];
let hard: boolean;
let lines: Segment[][];
let failure: Error | undefined;
const loaded: string[] = [];
const wrote: [string, Task][] = [];

vi.mock('../src/lib/packs', async (original) => ({
	...(await original<typeof import('../src/lib/packs')>()),
	loadPackFiles: async (_ctx: RunContext, _what: string, paths: string[]) => {
		loaded.push(...paths.flatMap((path) => /whisper-(\w+)\/onnx\/encoder/.exec(path)?.[1] ?? []));
		return paths.map(() => new TextEncoder().encode('{}'));
	}
}));
vi.mock('../src/media/listener', () => ({
	Listener: class {
		#from = 0;
		checkRoom = async () => {};
		read = async (_file: TFile, _engine: Uint8Array, _finder: Uint8Array, rest?: Rest) => {
			this.#from = rest?.done ?? 0;
			if (failure) throw failure;
		};
		load = async () => {};
		stop() {}
		languages = async () => {
			const guess = guesses.length > 1 ? guesses.shift()! : guesses[0]!;
			return Object.entries(guess).map(([code, chance]) => ({ code, chance }));
		};
		hard = hard;
		async *write(code: string, task: Task) {
			wrote.push([code, task]);
			for (let done = this.#from; done < lines.length; ) yield { lines: lines[done]!.map((line) => ({ ...line })), rest: { done: ++done } as Rest };
		}
	}
}));
const { run } = await import('../src/media/transcribe.run');

/** A browser with a translator of its own. It can't translate what it doesn't know. */
function translator(known: Record<string, string>) {
	const make = vi.fn(async () => ({ translate: async (text: string) => known[text] ?? Promise.reject(new Error('unknown')) }));
	vi.stubGlobal('Translator', { availability: async () => 'available', create: make });
	return make;
}

beforeEach(() => {
	guesses = [{ en: 0.9 }];
	hard = false;
	failure = undefined;
	lines = [[{ start: 0, end: 2, text: ' One.' }], [{ start: 60.5, end: 62, text: ' Two.' }]];
	loaded.length = wrote.length = 0;
	vi.stubGlobal('document', { documentElement: { lang: 'en' } });
	vi.stubGlobal('navigator', { language: 'en-IN' });
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

const talk = { name: 'talk.mp3', type: 'audio/mpeg', blob: new Blob() } as TFile;
async function transcribe(params: Record<string, string | boolean> = {}, kept?: unknown) {
	const log: string[] = [];
	const states: string[] = [];
	const ctx = {
		signal: new AbortController().signal,
		progress: () => {},
		log: (message: string) => log.push(renderMessage(message)),
		kept,
		keep: (state: unknown) => states.push(JSON.stringify(state))
	} as unknown as RunContext;
	const out = await run([talk], { model: 'tiny', language: 'auto', outputs: 'txt+srt', ...params }, ctx);
	return { log, states: states.map((state) => JSON.parse(state) as unknown), files: Object.fromEntries(await Promise.all(out.map(async ({ name, blob }) => [name, await blob.text()] as const))) };
}

describe('transcribing', () => {
	it('writes text and subtitles in the language that it finds', async () => {
		const { files, log } = await transcribe();
		expect(files).toEqual({ 'talk.txt': 'One. Two.\n', 'talk.srt': '1\n00:00:00,000 --> 00:00:02,000\nOne.\n\n2\n00:01:00,500 --> 00:01:02,000\nTwo.\n' });
		expect(log).toEqual(['Spoken language: English', 'Transcribed 2 words']);
		expect([loaded, wrote]).toEqual([['tiny'], [['en', 'transcribe']]]);
	});

	it('takes a better model where the chosen one can’t do it', async () => {
		guesses = [{ hi: 0.9 }];
		await transcribe();
		expect(loaded).toEqual(['tiny', 'small']);
		loaded.length = 0;
		await transcribe({ language: 'dutch' });
		await transcribe({ language: 'english', model: 'small' });
		expect(loaded).toEqual(['base', 'small']);
	});

	it('starts with the model that the person’s own language needs', async () => {
		vi.stubGlobal('navigator', { language: 'fr-CA' });
		for (const code of ['fr', 'en', 'hi']) {
			guesses = [{ [code]: 0.9 }];
			await transcribe();
		}
		expect(loaded).toEqual(['base', 'base', 'base', 'small']);
		loaded.length = 0;
		await transcribe({ language: 'english' });
		expect(loaded).toEqual(['tiny']);
	});

	it('says so when it can’t write a language, or nobody speaks', async () => {
		// Telugu and Kannada, as the smallest model hears them, and Telugu for a better one.
		const unsure: typeof guesses = [{ bn: 0.29, te: 0.16, hi: 0.09, gu: 0.09 }, { ml: 0.39, si: 0.38, kn: 0.15, bn: 0.02 }];
		for (const guess of unsure) {
			guesses = [guess];
			await expect(transcribe()).rejects.toMatchObject({ message: 'Tiffin can’t write down this language yet.' });
		}
		guesses = [{ te: 0.96 }];
		await expect(transcribe()).rejects.toMatchObject({ message: 'This sounds like Telugu, which Tiffin can’t write down yet.' });
		expect(wrote).toEqual([]);
		guesses = [{}];
		await expect(transcribe()).rejects.toThrow('No speech detected.');
		lines = [[]];
		await expect(transcribe({ language: 'english' })).rejects.toThrow('No speech detected.');
	});

	it('believes a better model, once the language needs one, if that’s sure', async () => {
		guesses = [{ hi: 0.6 }, { te: 0.96 }];
		await expect(transcribe()).rejects.toThrow('This sounds like Telugu');
		for (const better of [{ ur: 0.8, hi: 0.2 }, { ur: 0.48, hi: 0.46 }]) {
			guesses = [{ hi: 0.6 }, better];
			await transcribe();
		}
		expect(wrote).toEqual([['ur', 'transcribe'], ['hi', 'transcribe']]);
	});

	it('takes the likeliest language that it can write when it isn’t sure', async () => {
		guesses = [{ jw: 0.2, nn: 0.1, es: 0.1 }];
		await transcribe();
		expect(wrote).toEqual([['es', 'transcribe']]);
	});

	it('leaves it to the app to say that a part of the tool can’t be loaded', async () => {
		failure = new Error('Load failed');
		await expect(transcribe()).rejects.toBe(failure);
		failure = new Error('std::bad_alloc');
		await expect(transcribe()).rejects.toMatchObject({ message: 'Transcription failed.', cause: failure });
	});

	it('warns when much of it may be wrong, and says what helps', async () => {
		hard = true;
		expect((await transcribe({ language: 'english' })).log[0]).toBe('This was hard to understand, so many words may be wrong. Choose a higher “Accuracy” to get more of them right.');
		expect((await transcribe({ language: 'english', model: 'small' })).log[0]).toBe('This was hard to understand, so many words may be wrong.');
	});
});

describe('going on with the rest', () => {
	it('gives the same text and the same remarks, without asking for the language again', async () => {
		guesses = [{ ja: 0.9 }];
		const all = await transcribe();
		expect(all.states).toHaveLength(2);
		for (const state of all.states) {
			loaded.length = wrote.length = 0;
			guesses = [{ ko: 1 }];
			const again = await transcribe({}, state);
			expect([again.files, again.log, loaded, wrote]).toEqual([all.files, all.log, ['base'], [['ja', 'transcribe']]]);
		}
	});

	it('keeps a line only once it is translated', async () => {
		translator({ 'One.': 'First.', 'Two.': 'Second.' });
		const japanese = { language: 'japanese', translate: true };
		const { states, files } = await transcribe(japanese);
		expect(states).toMatchObject([{ lines: [{ text: ' First.' }] }, { lines: [{ text: ' First.' }, { text: ' Second.' }] }]);
		expect((await transcribe(japanese, states[0])).files).toEqual(files);
		// That browser's translator is gone, so the best model does the rest.
		vi.stubGlobal('Translator', undefined);
		loaded.length = wrote.length = 0;
		expect((await transcribe(japanese, states[0])).files['talk.txt']).toBe('First. Two.\n');
		expect([loaded, wrote]).toEqual([['small'], [['ja', 'translate']]]);
	});

	it('starts again with what another version has kept', async () => {
		const { states, files } = await transcribe();
		lines[0]![0]!.text = ' 1.';
		expect((await transcribe({}, { ...(states[0] as object), version: 0 })).files).not.toEqual(files);
	});
});

describe('translating into English', () => {
	it('is up to the browser where it can', async () => {
		const make = translator({ 'One.': 'First.', 'Two.': 'Second.' });
		expect((await transcribe({ language: 'japanese', translate: true })).files['talk.txt']).toBe('First. Second.\n');
		expect(make.mock.calls).toMatchObject([[{ sourceLanguage: 'ja', targetLanguage: 'en' }]]);
		expect([loaded, wrote]).toEqual([['base'], [['ja', 'transcribe']]]);
	});

	it('keeps a line that the browser can’t translate, and says so', async () => {
		translator({ 'One.': 'First.' });
		const { files, log } = await transcribe({ language: 'japanese', translate: true });
		expect(files['talk.txt']).toBe('First. Two.\n');
		expect(log[0]).toBe("Chrome can't translate Japanese to English on this device.");
	});

	it('takes the best model where the browser can’t', async () => {
		await transcribe({ language: 'japanese', translate: true });
		guesses = [{ es: 0.9 }];
		await transcribe({ translate: true });
		expect([loaded, wrote]).toEqual([['small', 'tiny', 'small'], [['ja', 'translate'], ['es', 'translate']]]);
	});

	it('doesn’t wait for a browser that never answers', async () => {
		vi.useFakeTimers();
		// Chrome is like this when it can't download its language pack.
		vi.stubGlobal('Translator', {
			availability: async () => 'downloadable',
			create: ({ signal }: { signal: AbortSignal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
		});
		const done = transcribe({ language: 'japanese', translate: true });
		await vi.advanceTimersByTimeAsync(30_000);
		await done;
		expect(wrote).toEqual([['ja', 'translate']]);
	});

	it('has nothing to do in an English recording', async () => {
		const make = translator({});
		expect((await transcribe({ translate: true })).files['talk.txt']).toBe('One. Two.\n');
		expect(make).not.toHaveBeenCalled();
		expect([loaded, wrote]).toEqual([['tiny'], [['en', 'transcribe']]]);
	});
});
