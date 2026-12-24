import { describe, expect, it } from 'vitest';
import { editAudio, removeCuts, silenceCuts } from '../src/lib/audio-edit';
import { frameRate, isBlack, Listener, meter, sideTone } from '../src/lib/device-test';
import { type EditSettings, type TrimSettings } from '../src/lib/sound';
import { spectrum, type Spectrum } from '../src/lib/spectrum';
import { pcmWav } from '../src/lib/wav';
import { processSound } from '../src/media/sound';

const tone = (rate: number, hz: number, seconds = 1) =>
	Float32Array.from({ length: rate * seconds }, (_, i) => 0.5 * Math.sin(2 * Math.PI * i * hz / rate));
const wav = (planes: Float32Array[], rate: number) => new Blob([pcmWav(planes, rate)], { type: 'audio/wav' });
const column = (s: Spectrum, x: number) => s.levels.subarray(x * s.bins, (x + 1) * s.bins);

describe('source-rate analysis', () => {
	it('reads stereo above the speech band, preserves duration and measures a bin-centred sine in dBFS', async () => {
		const blob = wav([tone(48000, 750), tone(48000, 12000)], 48000);
		const opened = await processSound({ kind: 'open', blob }, false);
		if (opened.kind !== 'audio') throw new Error('Expected audio');
		const { clip } = opened;
		expect(clip).toMatchObject({ frames: 48000, rate: 48000, codec: 'pcm-s16' });
		for (const [channel, hz] of [['left', 750], ['right', 12000]] as const) {
			const result = await processSound({ kind: 'plot', clip, range: { start: 0, end: 48000, channel } }, false);
			if (result.kind !== 'plot') throw new Error('Expected spectrum');
			const s = result.plot;
			expect(s.peak!.bin * clip.rate / s.size).toBe(hz);
			expect(column(s, 512)[s.peak!.bin]! - 90).toBe(-6);
			expect(Math.min(...s.low)).toBeCloseTo(-0.5);
			expect(Math.max(...s.high)).toBeCloseTo(0.5);
		}
		const info = await processSound({ kind: 'report', blob }, false);
		expect(info).toMatchObject({ report: { seconds: 1, streams: [{ type: 'audio', channels: 2, rate: 48000 }] } });
	});

	it('does not cancel opposite phases, miss a transient between columns or invent a peak in silence', () => {
		const a = new Float32Array(2400000);
		const b = new Float32Array(a.length);
		a[1200000] = 0.75;
		b[1200000] = -0.75;
		const s = spectrum([a, b], 48000);
		expect(Math.max(...column(s, 512))).toBeGreaterThan(0);
		expect([s.low[512], s.high[512]]).toEqual([-0.75, 0.75]);
		expect(spectrum([new Float32Array(2400)], 48000).peak).toBeNull();
	});

	it('distinguishes an off-centre tone estimate from the actual FFT bin', () => {
		const s = spectrum([tone(44100, 440)], 44100);
		expect(s.peak!.estimateHz).toBeCloseTo(440, 1);
		expect(s.peak!.bin * 44100 / s.size).toBeCloseTo(430.66, 2);
	});

	it('recovers the four shapes from the practice WAV through the ordinary decoder and FFT', async () => {
		const opened = await processSound({ kind: 'practice' }, true);
		if (opened.kind !== 'audio') throw new Error('Expected audio');
		const { clip } = opened;
		const result = await processSound({ kind: 'plot', clip, range: { start: 0, end: clip.frames, channel: 'both' } }, true);
		if (result.kind !== 'plot') throw new Error('Expected plot');
		const { plot } = result;
		const rows = Array.from({ length: 7 }, (_, y) =>
			Array.from({ length: 28 }, (_, x) => {
				const bins = column(plot, Math.floor((x + 0.5) * plot.width / 28));
				const centre = Math.round((4800 - 585 * y) * plot.size / clip.rate);
				return Math.max(...bins.subarray(centre - 3, centre + 3)) > 32 ? '#' : ' ';
			}).join('').trim()
		);
		expect(rows).toEqual([
			'#####   ####  #   #   ###',
			'#      #      #   #  #   #',
			'#      #      #   #  #   #',
			'####   #      #####  #   #',
			'#      #      #   #  #   #',
			'#      #      #   #  #   #',
			'#####   ####  #   #   ###'
		]);
	});

	it('rejects unsupported sources, non-finite ranges and oversized work before processing', async () => {
		await expect(processSound({ kind: 'open', blob: wav([tone(4000, 100)], 4000) }, true)).rejects.toThrow(/source rate/);
		const clip = { rate: 48000, frames: 100, planes: [], format: 'WAV', codec: 'pcm-s16' };
		await expect(processSound({ kind: 'plot', clip, range: { start: NaN, end: 100, channel: 'both' } }, false)).rejects.toThrow(/start/);
		const blob = new Blob(Array<Blob>(25).fill(new Blob([new Uint8Array(1_000_000)])));
		await expect(processSound({ kind: 'open', blob }, true)).rejects.toThrow(/24 MB/);
	});
});

describe('silence detection', () => {
	const trim: TrimSettings = { kind: 'trim', threshold: -40, minimumMs: 250, marginMs: 50, ends: false };
	it('respects both channels, threshold and minimum pause, keeping the specified sound margins', () => {
		const rate = 44100;
		const left = new Float32Array(2 * rate);
		left.fill(0.25, rate / 4, rate / 2);
		left.fill(0.25, 1.5 * rate, 1.75 * rate);
		const right = new Float32Array(left.length);
		right.fill(0.02, 0.6 * rate, rate);
		const cuts = silenceCuts([left, right], rate, trim);
		expect(cuts).toEqual([{ start: 46305, end: 63945 }]);
		const kept = removeCuts([left, right], cuts);
		expect(kept.map((p) => p.length)).toEqual([70560, 70560]);
		expect(kept[0]![48510]).toBe(0.25);
		expect(silenceCuts([left, right], rate, { ...trim, ends: true, threshold: -30 })).toEqual([
			{ start: 0, end: 8820 }, { start: 24255, end: 63945 }, { start: 79380, end: 88200 }
		]);
		expect(silenceCuts([left, right], rate, { ...trim, marginMs: 250 })).toEqual([]);
		expect(() => silenceCuts([new Float32Array(rate)], rate, trim)).toThrow(/entire recording/);
	});
});

describe('audio edits', () => {
	const edit: EditSettings = { kind: 'edit', channels: 'keep', reverse: false, gain: 0, speed: 1, tempo: 1, pitch: 0 };
	it.each([
		{ speed: 2, tempo: 1, pitch: 0, hz: 880, frames: 24000 },
		{ speed: 1, tempo: 1.5, pitch: 0, hz: 440, frames: 32000 },
		{ speed: 1, tempo: 1, pitch: 12, hz: 880, frames: 48000 },
		{ speed: 0.5, tempo: 2, pitch: -12, hz: 110, frames: 48000 }
	])('separates speed $speed, tempo $tempo and pitch $pitch', ({ speed, tempo, pitch, hz, frames }) => {
		const { planes: [data] } = editAudio([tone(48000, 440)], 48000, { ...edit, speed, tempo, pitch }, 100000);
		expect(data!.length).toBe(frames);
		const crossings = data!.reduce((n, s, i, a) => n + Number(i > 0 && a[i - 1]! <= 0 && s > 0), 0);
		expect(Math.abs(crossings * 48000 / frames - hz)).toBeLessThan(4);
	});
	it('filters tones above the new Nyquist limit instead of folding them down', () => {
		const { planes } = editAudio([tone(48000, 18000)], 48000, { ...edit, speed: 2 }, 50000);
		expect(Math.max(...planes[0]!.subarray(100, -100))).toBeLessThan(0.005);
	});
	it('routes channels, reverses samples and reports clipped gain', () => {
		const input = [Float32Array.of(0.5, 0, -1), Float32Array.of(0, 0.25, 0.75)];
		const out = editAudio(input, 44100, { ...edit, channels: 'swap', reverse: true, gain: 6 }, 6);
		expect(out.clipped).toBe(2);
		expect(out.planes[0]![0]).toBe(1);
		expect(out.planes[1]![2]).toBeCloseTo(0.9976);
		expect(() => editAudio(input, 44100, { ...edit, tempo: 0.5 }, 6)).toThrow(/working limit/);
		expect(() => editAudio(input.slice(0, 1), 44100, { ...edit, channels: 'right' }, 6)).toThrow(/stereo/);
	});
});

describe('microphone, speaker and camera checks', () => {
	it('puts the meter on a decibel scale', () => {
		expect(meter(new Float32Array(480))).toEqual({ peak: 0, level: 0 });
		const half = meter(tone(48000, 480));
		expect(half.peak).toBeCloseTo(0.5, 3);
		// A sine peaking at −6 dB has a power of −9 dB.
		expect(half.level).toBe(Math.round((1 - 9.03 / 60) * 100));
		expect(meter(new Float32Array(480).fill(-1))).toEqual({ peak: 1, level: 100 });
	});

	it('gives a steady verdict: waits, then settles, and reports clipping while it lasts', () => {
		const verdicts = (...readings: [ms: number, peak: number][]) => {
			const listener = new Listener();
			return readings.map(([ms, peak]) => listener.hear(peak, 5000 + ms));
		};
		expect(verdicts([0, 0], [3999, 0], [4000, 0])).toEqual(['waiting', 'waiting', 'silent']);
		expect(verdicts([0, 0.01], [4500, 0.002])).toEqual(['waiting', 'quiet']);
		// A pause between words doesn't take it back.
		expect(verdicts([0, 0.2], [9000, 0.0001])).toEqual(['good', 'good']);
		expect(verdicts([0, 0.2], [100, 1], [2000, 0.2], [2200, 0.2])).toEqual(['good', 'loud', 'loud', 'good']);
	});

	it('plays on one side only', () => {
		const channel = (side: 'left' | 'right' | 'both', offset: number) => {
			const bytes = sideTone(side);
			const view = new DataView(bytes.buffer);
			let peak = 0;
			for (let at = 44 + offset; at < bytes.length; at += 4) peak = Math.max(peak, Math.abs(view.getInt16(at, true)));
			return peak / 32768;
		};
		expect(channel('left', 0)).toBeGreaterThan(0.2);
		expect(channel('left', 2)).toBe(0);
		expect(channel('right', 0)).toBe(0);
		expect(channel('right', 2)).toBeGreaterThan(0.2);
		expect(channel('both', 0)).toBe(channel('both', 2));
	});

	it('counts frames that arrived and notices a covered lens', () => {
		expect(frameRate(Array.from({ length: 31 }, (_, i) => i * (1000 / 30)))).toBe(30);
		expect(frameRate([0, 33])).toBe(0);
		expect(isBlack(new Uint8ClampedArray([3, 2, 4, 255, 9, 9, 9, 255]))).toBe(true);
		expect(isBlack(new Uint8ClampedArray([3, 2, 4, 255, 40, 40, 40, 255]))).toBe(false);
	});
});
