import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Mark, Piece } from '../src/media/speech.worker';
import { makeFile } from '../src/lib/util';

/** Stands in for the speech finder: hears how loud a frame is, and less well when it was quiet for the last seconds. */
const ort = {
	Tensor: class {
		constructor(
			_: string,
			readonly data: Float32Array
		) {}
	},
	InferenceSession: {
		create: async () => ({
			run: async ({ input, state }: Record<'input' | 'state', { data: Float32Array }>) => {
				const loud = Math.max(...input.data) * 2;
				const next = Float32Array.from(state.data, (value, i) => value + (loud - value) * (i < 128 ? 0.7 : 0.004));
				return { output: { data: [Math.min(1, next[0]! * (0.4 + next[255]!))] }, stateN: { data: next } };
			}
		})
	}
};
vi.mock('../src/lib/ort', () => ({ startOrt: async () => ort }));
afterEach(() => vi.unstubAllGlobals());
beforeEach(() => void vi.resetModules());

const SECONDS = 290;
/** Somebody speaks for a while with pauses, for a minute and a half without any, and then now and then. */
const speech: [number, number][] = [[1, 9], [10, 31], [33, 60], [66, 71], [90, 180], [185.3, 186], [202, 215], [216, 228], [250, 251], [282, 290]];
function sound(rate: number): Float32Array {
	return Float32Array.from({ length: SECONDS * rate }, (_, i) => {
		const at = i / rate;
		const speaks = speech.some(([from, to]) => at >= from && at < to);
		// The voice goes up and down, so there are better and worse places to cut. One is just after a block starts. There, and
		// for a while after it, the voice is so soft that it only counts because somebody was speaking before.
		const loud = at > 130.9 && at < 138 ? 0.078 + (at - 130.9) * 0.0105 : 0.3 + 0.15 * Math.sin(at / 1.7) + 0.05 * Math.sin(at * 3.1);
		return speaks ? Math.sin(at * 900) * loud : 0;
	});
}
function wav(samples: Float32Array, rate: number) {
	const data = new DataView(new ArrayBuffer(44 + samples.length * 2));
	const text = (at: number, letters: string) => [...letters].forEach((letter, i) => data.setUint8(at + i, letter.charCodeAt(0)));
	text(0, 'RIFF');
	data.setUint32(4, 36 + samples.length * 2, true);
	text(8, 'WAVEfmt ');
	for (const [at, value] of [[16, 16], [24, rate], [28, rate * 2], [40, samples.length * 2]] as const) data.setUint32(at, value, true);
	for (const [at, value] of [[20, 1], [22, 1], [32, 2], [34, 16]] as const) data.setUint16(at, value, true);
	text(36, 'data');
	samples.forEach((value, i) => data.setInt16(44 + i * 2, value * 32767, true));
	return makeFile('talk.wav', 'audio/wav', new Blob([data]));
}

/** All windows that a reader finds, from a mark on. */
async function readAll(what: object, from?: Mark) {
	const replies = new Map<number, (result: unknown) => void>();
	const scope: { onmessage?: (e: object) => void; postMessage: (reply: { id?: number; result?: unknown }) => void } = {
		postMessage: ({ id, result }) => id !== undefined && replies.get(id)?.(result)
	};
	vi.stubGlobal('self', scope);
	vi.resetModules();
	await import('../src/media/speech.worker');
	let id = 0;
	const ask = (ask: string, what?: object) => new Promise((done) => (replies.set(++id, done), scope.onmessage!({ data: { id, ask, what } })));
	expect(await ask('open', { ...what, from })).toBe(true);
	const pieces: Piece[] = [];
	for (let piece; (piece = (await ask('next')) as Piece | null); ) pieces.push(piece);
	return Promise.all(pieces.map(async ({ window, mark, sound }) => ({ window, mark, sound: Buffer.from(await sound.arrayBuffer()).toString('base64') })));
}

it.each([['a file', 11_025], ['what the page has decoded', 0]])(
	'%s gives the same windows from any of them on',
	async (_, rate) => {
		const what = rate ? { file: wav(sound(rate), rate) } : { file: wav(new Float32Array(100), 16_000), sound: sound(16_000) };
		const all = await readAll(what);
		expect(all.length).toBeGreaterThan(8);
		const spoken = speech.reduce((sum, [from, to]) => sum + to - from, 0);
		expect(Math.abs(all.at(-1)!.mark.found - spoken)).toBeLessThan(12);
		// They start again in a pause, or in the middle of what somebody says without one.
		const blocks = all.map(({ mark }) => mark.block);
		expect(new Set(blocks).size).toBeGreaterThan(3);
		for (const [i, { mark }] of all.entries()) {
			if (blocks.indexOf(mark.block) < i) continue;
			expect(mark.done - mark.block * 65.536).toBeLessThan(65.6);
			const rest = await readAll(what, JSON.parse(JSON.stringify(mark)) as Mark);
			expect(rest.length, `after window ${i}`).toBe(all.length - i - 1);
			for (const [k, piece] of rest.entries()) {
				expect(piece.window, `window ${i + 1 + k} after ${i}`).toEqual(all[i + 1 + k]!.window);
				expect(piece.sound === all[i + 1 + k]!.sound, `sound of ${i + 1 + k} after ${i}`).toBe(true);
				// Nor does it matter whether it goes on for the second time.
				const { done, found, block, memory, sample } = all[i + 1 + k]!.mark;
				expect(piece.mark).toMatchObject({ done, block, memory });
				expect(piece.mark.found).toBeCloseTo(found, 6);
				expect(!!piece.mark.sample, `mark ${i + 1 + k} after ${i}`).toBe(!!sample);
			}
		}
	},
	60_000
);
