import { describe, expect, it } from 'vitest';
import * as M from 'mediabunny';
import { Limiter, soundtrack, SoundReader, SoundWriter, stereo, type MixSource } from '../src/lib/music-mix';
import { audibleMusic, checkMusic, MUSIC_DEFAULTS, type MusicSettings } from '../src/lib/music-settings';
import { SincResampler } from '../src/lib/resample';
import { pcmWav } from '../src/lib/wav';
import { sampleTune } from '../src/media/sample-clip';

const { signal } = new AbortController();
const sine = (hz: number, seconds: number, rate: number, amp = 0.5) =>
	Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / rate));
const level = (seconds: number, rate: number, value: number) => new Float32Array(Math.round(seconds * rate)).fill(value);

async function source(planes: Float32Array[], rate: number): Promise<MixSource> {
	const input = new M.Input({ source: new M.BufferSource(pcmWav(planes, rate)), formats: M.ALL_FORMATS });
	const track = (await input.getPrimaryAudioTrack())!;
	return { track, start: 0, seconds: await track.computeDuration() };
}

async function mix(o: { original?: MixSource; music: MixSource; settings: Partial<MusicSettings>; duration: number; rate?: number }) {
	const parts: Float32Array[][] = [];
	const settings: MusicSettings = { ...MUSIC_DEFAULTS, fadeIn: 0, fadeOut: 0, music: 100, ...o.settings };
	for await (const planes of soundtrack(M, { ...o, settings, rate: o.rate ?? 8000, signal })) parts.push(planes);
	return [0, 1].map((c) => Float32Array.from(parts.flatMap((p) => [...p[c]!])));
}

/** Amplitude of one frequency, from the start of `plane`. */
function amplitude(plane: Float32Array, hz: number, rate: number) {
	let re = 0;
	let im = 0;
	plane.forEach((v, i) => {
		re += v * Math.cos((2 * Math.PI * hz * i) / rate);
		im += v * Math.sin((2 * Math.PI * hz * i) / rate);
	});
	return (2 * Math.hypot(re, im)) / plane.length;
}

describe('resampling music', () => {
	function stream(from: number, to: number, input: Float32Array, sizes: number[]) {
		const r = new SincResampler(from, to);
		const out: number[] = [];
		for (let at = 0, k = 0; at < input.length; k++) {
			const n = sizes[k % sizes.length]!;
			out.push(...r.push([input.subarray(at, at + n)])[0]!);
			at += n;
		}
		return Float32Array.from([...out, ...(r.flush()[0] ?? [])]);
	}

	it('keeps length and a bright tone exact from 44.1 to 48 kHz, whatever the chunk sizes', () => {
		const tone = sine(15_000, 1, 44_100);
		const out = stream(44_100, 48_000, tone, [1, 997, 4096, 13]);
		expect(out.length).toBe(48_000);
		const middle = out.subarray(2400, 45_600);
		const expected = sine(15_000, 1, 48_000).subarray(2400, 45_600);
		expect(middle.reduce((m, v, i) => Math.max(m, Math.abs(v - expected[i]!)), 0)).toBeLessThan(0.002);
		expect(stream(44_100, 48_000, tone, [44_100])).toEqual(out);
	});

	it('filters out what a lower rate cannot hold instead of folding it back', () => {
		const out = stream(48_000, 8000, sine(5000, 1, 48_000), [1024]).subarray(200, 7800);
		expect(Math.max(...out.map(Math.abs))).toBeLessThan(0.02);
		expect(amplitude(stream(48_000, 8000, sine(1000, 1, 48_000), [1024]).subarray(0, 8000), 1000, 8000)).toBeCloseTo(0.5, 2);
	});
});

describe('mixing a soundtrack', () => {
	it('is exactly as long as the video, with the music looped to the end and both sides kept apart', async () => {
		const music = await source([level(0.3, 8000, 0.25), level(0.3, 8000, -0.125)], 8000);
		const [left, right] = await mix({ music, settings: { mode: 'replace', loop: true }, duration: 1.01 });
		expect(left!.length).toBe(8080);
		for (const at of [100, 1200, 2500, 5000, 8000]) {
			expect(left![at]).toBeCloseTo(0.25, 3);
			expect(right![at]).toBeCloseTo(-0.125, 3);
		}
		// Each seam dips to nothing for a moment instead of clicking.
		for (const seam of [2400, 4800, 7200]) expect(Math.abs(left![seam]!)).toBeLessThan(0.01);
	});

	it('leaves silence after a short track that does not loop, and before a late start', async () => {
		const music = await source([level(0.5, 8000, 0.2)], 8000);
		const [plane] = await mix({ music, settings: { mode: 'replace', loop: false, at: 0.25 }, duration: 1.5 });
		expect(plane![1990]).toBe(0);
		expect(plane![2010]).toBeCloseTo(0.2, 3);
		expect(plane![5990]).toBeCloseTo(0.2, 3);
		expect(plane![6010]).toBe(0);
		expect(plane!.length).toBe(12_000);
	});

	it('starts part-way into the track and fades at both ends of what is heard', async () => {
		const ramp = Float32Array.from({ length: 16_000 }, (_, i) => (i < 8000 ? 0 : 0.4));
		const music = await source([ramp], 8000);
		const [plane] = await mix({ music, settings: { mode: 'replace', loop: false, from: 1, fadeIn: 0.2, fadeOut: 0.4 }, duration: 0.9 });
		expect(plane![0]).toBe(0);
		expect(plane![800]).toBeCloseTo(0.2, 2);
		expect(plane![3000]).toBeCloseTo(0.4, 2);
		expect(plane![7200 - 1600]).toBeCloseTo(0.2, 2);
		expect(plane![7199]).toBeLessThan(0.001);
	});

	it('mixes under the original at each volume and matches different sample rates', async () => {
		const original = await source([sine(440, 1, 44_100, 0.4)], 44_100);
		const music = await source([sine(1000, 2, 22_050, 0.4)], 22_050);
		const [plane] = await mix({ original, music, settings: { mode: 'mix', music: 25, original: 50 }, duration: 1, rate: 48_000 });
		expect(amplitude(plane!, 440, 48_000)).toBeCloseTo(0.2, 2);
		expect(amplitude(plane!, 1000, 48_000)).toBeCloseTo(0.1, 2);
		const [replaced] = await mix({ original, music, settings: { mode: 'replace' }, duration: 1, rate: 48_000 });
		expect(amplitude(replaced!, 440, 48_000)).toBeLessThan(0.001);
	});

	it('keeps the original when it outlasts the music, and works for a video without sound', async () => {
		const original = await source([level(1, 8000, 0.3)], 8000);
		const music = await source([level(0.25, 8000, 0.1)], 8000);
		const [both] = await mix({ original, music, settings: { mode: 'mix', loop: false }, duration: 1 });
		expect(both![1000]).toBeCloseTo(0.4, 3);
		expect(both![4000]).toBeCloseTo(0.3, 3);
		const [silent] = await mix({ music, settings: { mode: 'mix', loop: false }, duration: 0.5 });
		expect(silent![1000]).toBeCloseTo(0.1, 3);
		expect(silent![3000]).toBe(0);
	});

	it('handles clips far shorter than the fades without going silent throughout or past full level', async () => {
		const music = await source([level(3, 8000, 0.5)], 8000);
		const [plane] = await mix({ music, settings: { mode: 'replace', fadeIn: 2, fadeOut: 2 }, duration: 0.12 });
		expect(plane!.length).toBe(960);
		expect(Math.max(...plane!)).toBeGreaterThan(0);
		expect(Math.max(...plane!)).toBeLessThan(0.5);
	});

	it('never clips when loud sound meets loud music, and leaves quieter passages untouched', async () => {
		const loud = Float32Array.from({ length: 16_000 }, (_, i) => (i >= 6000 && i < 9000 ? 0.9 : 0.2) * Math.sin(i / 3));
		const original = await source([loud], 8000);
		const music = await source([loud], 8000);
		const [plane] = await mix({ original, music, settings: { mode: 'mix', music: 200 }, duration: 2 });
		expect(plane!.every((v) => Math.abs(v) <= 0.9701)).toBe(true);
		expect(Math.max(...plane!.subarray(6000, 9000))).toBeGreaterThan(0.9);
		expect(plane![2001]).toBeCloseTo(loud[2001]! * 3, 3);
		expect(plane![15_001]).toBeCloseTo(loud[15_001]! * 3, 3);
	});
});

describe('reading and writing sound', () => {
	it('fills real gaps with silence but not millisecond rounding, and drops encoder preroll', async () => {
		const at = (timestamp: number, value: number) =>
			new M.AudioSample({ data: new Float32Array(800).fill(value), format: 'f32', numberOfChannels: 1, sampleRate: 8000, timestamp });
		// 0.1 s blocks: one before zero, two joined with a rounding error, then a 0.1 s gap.
		const samples = [at(-0.05, 0.1), at(0.051, 0.2), at(0.25, 0.3)];
		class Sink {
			async *samples() {
				yield* samples;
			}
		}
		const fake = { ...M, AudioSampleSink: Sink } as unknown as typeof M;
		const reader = new SoundReader(fake, {} as M.InputAudioTrack, 0, 8000, signal);
		const [plane] = await reader.read(5000);
		expect(plane![0]).toBeCloseTo(0.1);
		expect(plane![399]).toBeCloseTo(0.1);
		expect(plane![400]).toBeCloseTo(0.2);
		expect(plane![1199]).toBeCloseTo(0.2);
		expect(plane![1300]).toBe(0);
		expect(plane![2000]).toBeCloseTo(0.3);
		expect(plane!.length).toBe(2800);
	});

	it('keeps the centre channel of surround sound', () => {
		const channel = (v: number) => Float32Array.of(v);
		const [l, r] = stereo([0.1, 0.2, 0.3, 0.9, 0.05, 0].map(channel));
		expect(l[0]).toBeCloseTo(0.1 + Math.SQRT1_2 * 0.35);
		expect(r[0]).toBeCloseTo(0.2 + Math.SQRT1_2 * 0.3);
		expect(stereo([channel(0.4)]).map((p) => p[0]!.toFixed(1))).toEqual(['0.4', '0.4']);
	});

	it('feeds an encoder whole blocks on one continuous clock, whatever arrives', async () => {
		const sent: [number, number][] = [];
		const target = {
			add: (s: M.AudioSample) => Promise.resolve(void sent.push([Math.round(s.timestamp * 8000), s.numberOfFrames])),
			close: () => sent.push([-1, 0])
		};
		const writer = new SoundWriter(M, target, 8000, (first) => (first ? 300 : 500));
		for (const n of [10, 700, 0, 655]) await writer.write([new Float32Array(n), new Float32Array(n)]);
		await writer.finish();
		expect(sent).toEqual([[0, 300], [300, 500], [800, 500], [1300, 65], [-1, 0]]);
	});

	it('turns loud moments down before they arrive, then recovers gradually', () => {
		const limiter = new Limiter(8000, 0.5);
		const input = Float32Array.from({ length: 4000 }, (_, i) => (i >= 1000 && i < 1010 ? 1 : 0.4));
		const out = [...limiter.push([input]), ...limiter.flush()].flatMap((p) => [...p[0]!]);
		expect(out.length).toBe(4000);
		expect(Math.max(...out)).toBeLessThanOrEqual(0.5);
		expect(out[500]).toBeCloseTo(0.4, 6);
		expect(out[1100]).toBeLessThan(0.3);
		expect(out[3900]).toBeCloseTo(0.4, 6);
	});
});

describe('music settings', () => {
	const video = { seconds: 10 };
	const music = { seconds: 4 };

	it('rejects values outside the clip, the track or the limits', () => {
		expect(checkMusic(MUSIC_DEFAULTS, video, music)).toBe(MUSIC_DEFAULTS);
		for (const bad of [
			{ mode: 'loud' }, { music: 201 }, { original: -1 }, { music: NaN }, { fadeIn: 16 }, { from: 4 }, { from: -1 }, { at: 10 }, { at: Infinity }, { loop: 1 }
		]) expect(() => checkMusic({ ...MUSIC_DEFAULTS, ...bad }, video, music), JSON.stringify(bad)).toThrow();
	});

	it('knows how long the music is heard', () => {
		const s = { ...MUSIC_DEFAULTS, from: 1, at: 2 };
		expect(audibleMusic({ ...s, loop: true }, 10, 4)).toBe(8);
		expect(audibleMusic({ ...s, loop: false }, 10, 4)).toBe(3);
		expect(audibleMusic({ ...s, loop: false }, 4, 60)).toBe(2);
	});

	it('comes with an original tune that starts and ends quietly and never clips', async () => {
		const tune = new M.Input({ source: new M.BufferSource(await sampleTune().blob.arrayBuffer()), formats: M.ALL_FORMATS });
		const reader = new SoundReader(M, (await tune.getPrimaryAudioTrack())!, 0, 44_100, signal);
		const planes = await reader.read(1e7);
		expect(planes[0]!.length).toBe(8 * 44_100);
		const peak = Math.max(...planes.map((p) => p.reduce((m, v) => Math.max(m, Math.abs(v)), 0)));
		expect(peak).toBeGreaterThan(0.1);
		expect(peak).toBeLessThan(0.7);
	});
});
