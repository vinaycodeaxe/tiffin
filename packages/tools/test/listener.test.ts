import { afterEach, describe, expect, it, vi } from 'vitest';
import { isLoadFailure, renderMessage, type Look, type RunContext, type TFile } from '@tiffin/core';
import { Listener, type Rest } from '../src/media/listener';
import type { ModelFacts } from '../src/lib/whisper';
import type { FindSpeech, Mark, Piece } from '../src/media/speech.worker';

/** What stops the runs of those that listen, once the page goes. */
const stops = new Set<unknown>();
vi.mock('../src/lib/leaving', () => ({
	pausing: undefined,
	stopOnLeave(stop: unknown) {
		stops.add(stop);
		return () => stops.delete(stop);
	}
}));

const sound = (name: string) => ({ name }) as unknown as Blob;
const mark = (done: number): Mark => ({ done, found: done / 2, block: 0, memory: [] });
/** Three windows of ten seconds from a recording of 100. The second one has two parts, with a long pause between them. */
const pieces: Piece[] = [
	{ window: { parts: [{ start: 0, end: 10, at: 0 }], length: 10 }, sound: sound('a'), mark: mark(10) },
	{ window: { parts: [{ start: 20, end: 25, at: 0 }, { start: 60, end: 65, at: 5 }], length: 10 }, sound: sound('b'), mark: mark(65) },
	{ window: { parts: [{ start: 90, end: 100, at: 0 }], length: 10 }, sound: sound('c'), mark: mark(100) }
];

/** The three workers, on the page's own thread. `write` is what the model makes of a sound, from a second of it on. */
function pretend(o: { chances?: Record<string, Record<string, number>>; write: (name: string, from: number) => { lines: [number, number, string][]; rest?: number; unsure?: boolean } }) {
	const asked: string[] = [];
	const left = [...pieces];
	let busy = 0;
	const answer = (ask: string, what: never) => {
		const { heard, sound: heardFrom, from = 0 } = (what ?? {}) as { heard: { data: string }; sound: { name: string }; from: number };
		const [name, at] = (heard?.data ?? '').split('+');
		switch (ask) {
			case 'open': {
				const { threads, facts, from } = what as { threads?: number; facts?: ModelFacts } & Partial<FindSpeech>;
				if (threads) asked.push(`open with ${threads}`);
				if (threads && !facts) return 'stop';
				if (from) left.splice(0, left.findIndex((piece) => piece.window.parts[0]!.start >= from.done));
				return true;
			}
			case 'next':
				return left.shift() ?? null;
			case 'hear':
				asked.push(`hear ${heardFrom.name}${from ? ` from ${from}` : ''}`);
				return { data: `${heardFrom.name}+${from}`, dims: [] };
			case 'language':
				return new Map(Object.entries(o.chances![(what as { data: string }).data.split('+')[0]!]!));
			case 'write': {
				asked.push(`wrote ${name}`);
				const { lines, ...rest } = o.write(name!, Number(at));
				return { lines: lines.map(([start, end, text]) => ({ start, end, text })), ...rest };
			}
		}
	};
	class FakeWorker {
		onmessage?: (event: { data: object }) => void;
		terminate() {}
		constructor(url: URL) {
			if (String(url).includes('speech.worker')) queueMicrotask(() => this.onmessage?.({ data: { news: { read: 100, open: 0, found: 30, speech: 30, length: 100 } } }));
		}
		postMessage({ id, ask, what }: { id: number; ask: string; what: never }) {
			const writes = ask === 'write';
			if (!writes) busy++;
			const reply = () => {
				// Writing takes longer than everything else.
				if (writes && busy) return void setTimeout(reply);
				if (!writes) busy--;
				this.onmessage?.({ data: { id, result: answer(ask, what) } });
			};
			setTimeout(reply);
		}
	}
	vi.stubGlobal('Worker', FakeWorker);
	return asked;
}
afterEach(() => vi.unstubAllGlobals());

const file = { name: 'talk.mp3', type: 'audio/mpeg', blob: new Blob() } as TFile;
function start() {
	const progress: [number, string][] = [];
	const shown: Look[] = [];
	const ctx = {
		signal: new AbortController().signal,
		progress: (fraction: number, message: string) => progress.push([fraction, renderMessage(message)]),
		show: (look: Look) => shown.push(look),
		assetUrl: (path: string) => path,
		device: { threads: true }
	} as unknown as RunContext;
	return { listener: new Listener(ctx), progress, shown };
}
const read = (listener: Listener) => listener.read(file, new Uint8Array(), new Uint8Array());
async function listen(language?: string, rest?: Rest) {
	const { listener, progress, shown } = start();
	await listener.read(file, new Uint8Array(), new Uint8Array(), rest);
	const found = language ?? (await listener.languages())[0]?.code;
	const lines = [];
	const rests: Rest[] = [];
	for await (const { lines: fresh, rest } of listener.write(found!, 'transcribe')) {
		lines.push(...fresh);
		rests.push(rest);
	}
	return { rests, found, lines: lines.map(({ start, end, text }) => [start, end, text]), hard: listener.hard, progress, shown };
}

describe('listening', () => {
	const write = (name: string): { lines: [number, number, string][] } => ({ lines: [[0, 4, ` ${name}1`], [6, 9, ` ${name}2`]] });

	it('puts each line where it was said', async () => {
		pretend({ write });
		const { lines, progress, shown } = await listen('en');
		expect(lines).toEqual([[0, 4, ' a1'], [6, 9, ' a2'], [20, 24, ' b1'], [61, 64, ' b2'], [90, 94, ' c1'], [96, 99, ' c2']]);
		expect(progress.map(([fraction]) => fraction)).toEqual(progress.map(([fraction]) => fraction).toSorted((a, b) => a - b));
		expect([...new Set(progress.map(([, message]) => message))]).toEqual(['0:00', '0:20', '1:30'].map((at) => `Listening · ${at} of 1:40`));
		expect(shown.at(-1)).toEqual({ kind: 'words', lines: [{ at: 61, text: 'b2' }, { at: 90, text: 'c1' }, { at: 96, text: 'c2' }] });
	});

	it('gives each half of the model one thread in Safari, where more of them damage the text', async () => {
		const threads = async (userAgent: string) => {
			const asked = pretend({ write });
			vi.stubGlobal('navigator', { userAgent, hardwareConcurrency: 8 });
			await start().listener.load('tiny', new Uint8Array(), new Uint8Array(), new Uint8Array(), {} as ModelFacts);
			return asked;
		};
		expect(await threads('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15')).toEqual(['open with 1', 'open with 1']);
		expect(await threads('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36')).toEqual(['open with 4', 'open with 2']);
	});

	it('can be stopped in the middle of a window when the page goes', async () => {
		pretend({ write });
		const { listener } = start();
		await listener.load('tiny', new Uint8Array(), new Uint8Array(), new Uint8Array(), {} as ModelFacts);
		expect([...stops]).toEqual(['stop']);
		listener.stop();
		expect([...stops]).toEqual([]);
	});

	it('takes in the next window while it writes one down', async () => {
		const asked = pretend({ write });
		await listen('en');
		expect(asked).toEqual(['hear a', 'hear b', 'wrote a', 'hear c', 'wrote b', 'wrote c']);
	});

	it('listens on until it knows the language, and then writes down every window once', async () => {
		const asked = pretend({ write, chances: { a: { en: 0.4, hi: 0.35, ur: 0.25 }, b: { hi: 0.9, en: 0.1 }, c: { hi: 0.9, en: 0.1 } } });
		const { found, lines } = await listen();
		expect(found).toBe('hi');
		expect(lines.map(([, , text]) => text)).toEqual([' a1', ' a2', ' b1', ' b2', ' c1', ' c2']);
		expect(asked.filter((what) => what.startsWith('hear'))).toEqual(['hear a', 'hear b', 'hear c']);
	});

	it('goes on where the model broke off', async () => {
		const asked = pretend({ write: (name, from) => (name === 'a' && !from ? { lines: [[0, 4, ' first']], rest: 4 } : { lines: [[1, 3, ` ${name}`]] }) });
		const { lines } = await listen('en');
		expect(lines.slice(0, 3)).toEqual([[0, 4, ' first'], [5, 7, ' a'], [21, 23, ' b']]);
		expect(asked).toContain('hear a from 4');
	});

	it('knows when most of it was hard to understand', async () => {
		const unsureOf = async (names: string) => {
			pretend({ write: (name) => ({ ...write(name), unsure: names.includes(name) }) });
			return (await listen('en')).hard;
		};
		expect([await unsureOf('ab'), await unsureOf('b')]).toEqual([true, false]);
	});

	it('goes on with the rest after any window, and still knows how hard the first ones were', async () => {
		const unsure = (name: string) => ({ ...write(name), unsure: name === 'a' });
		pretend({ write: unsure });
		const all = await listen('en');
		for (const [i, rest] of all.rests.slice(0, 2).entries()) {
			const asked = pretend({ write: unsure });
			const again = await listen('en', JSON.parse(JSON.stringify(rest)) as Rest);
			expect(again.lines).toEqual(all.lines.slice(2 * i + 2));
			expect(asked.filter((what) => what.startsWith('wrote'))).toEqual(['wrote b', 'wrote c'].slice(i));
			expect(again.rests.at(-1)).toEqual(all.rests.at(-1));
		}
	});

	it('fails when a worker was gone before it was asked for anything', async () => {
		vi.stubGlobal('Worker', class {
			onerror?: (event: Event) => void;
			postMessage() {}
			terminate() {}
			constructor() {
				queueMicrotask(() => this.onerror!(new Event('error')));
			}
		});
		const { listener } = start();
		await new Promise((done) => setTimeout(done));
		await expect(read(listener)).rejects.toSatisfy((error: Error) => isLoadFailure(error.message));
	});
});
