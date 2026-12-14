import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadRnnoise, RNN_FRAME, RNN_RATE, rnnoiseFrames, StreamDenoiser } from '../src/lib/denoise';
import { mergeSize, Resampler, toChannels } from '../src/lib/merge';

/** Push `data` through in chunks of varying size and collect what comes out. */
function stream(d: StreamDenoiser | Resampler, data: Float32Array, sizes = [7, 480, 1000, 333, 2049]): Float32Array {
	const out: number[] = [];
	for (let at = 0, k = 0; at < data.length; k++) {
		const n = Math.min(sizes[k % sizes.length]!, data.length - at);
		const [plane] = d.push([data.subarray(at, at + n)]);
		out.push(...plane!);
		at += n;
	}
	return Float32Array.from(out);
}

const rms = (a: Float32Array) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / Math.max(1, a.length));

describe('noise removal stream', () => {
	const ramp = Float32Array.from({ length: 4800 }, (_, i) => Math.sin(i / 50));

	it('removes the processor’s one-frame delay, whatever the chunk sizes', () => {
		let last: Float32Array = new Float32Array(RNN_FRAME);
		const delayed = (_c: number, frame: Float32Array) => {
			const out = last;
			last = frame;
			return out;
		};
		const out = stream(new StreamDenoiser(1, delayed), ramp);
		// Output comes in whole frames, one frame behind; what is there matches the input exactly.
		expect(out.length).toBe(ramp.length - RNN_FRAME);
		expect(Array.from(out)).toEqual(Array.from(ramp.subarray(0, out.length)));
	});

	it('blends the original back in below full strength', () => {
		const silence = () => new Float32Array(RNN_FRAME);
		const out = stream(new StreamDenoiser(1, silence, 0.25, 0), ramp);
		expect(out[100]).toBeCloseTo(ramp[100]! * 0.75, 6);
	});

	it('quietens steady noise with the real RNNoise model', async () => {
		const pkg = dirname(createRequire(import.meta.url).resolve('@jitsi/rnnoise-wasm'));
		const mod = await loadRnnoise(readFileSync(join(pkg, 'dist/rnnoise.wasm')));
		const frames = rnnoiseFrames(mod, 1);
		let seed = 1;
		const noise = Float32Array.from({ length: RNN_RATE * 2 }, () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.2);
		const out = stream(new StreamDenoiser(1, frames.process), noise);
		frames.destroy();
		// After the model settles (the first half second), the hiss is mostly gone.
		const tail = (a: Float32Array) => a.subarray(RNN_RATE / 2, out.length);
		expect(rms(tail(out))).toBeLessThan(rms(tail(noise)) * 0.3);
	});
});

describe('joining clips', () => {
	it('uses the first video’s frame, even-sized, never upscaled', () => {
		expect(mergeSize({ width: 1919, height: 1081 })).toEqual({ width: 1920, height: 1082 });
		expect(mergeSize({ width: 1920, height: 1080 }, 720)).toEqual({ width: 1280, height: 720 });
		expect(mergeSize({ width: 640, height: 360 }, 720)).toEqual({ width: 640, height: 360 });
	});

	it('makes stereo from mono and drops extra channels', () => {
		const mono = Float32Array.of(1, 2);
		expect(toChannels([mono], 2)).toEqual([mono, mono]);
		const six = Array.from({ length: 6 }, (_, i) => Float32Array.of(i));
		expect(toChannels(six, 2)).toEqual([six[0], six[1]]);
	});

	it('resamples in chunks without drifting', () => {
		const n = 44100;
		const tone = Float32Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * 441 * i) / 44100));
		const resampler = new Resampler(44100, 48000);
		const out = Float32Array.from([...stream(resampler, tone), ...resampler.flush()[0]!]);
		expect(out.length).toBe(48000);
		// Still a 441 Hz sine at the new rate, to within interpolation error.
		const err = out.reduce((m, v, i) => Math.max(m, Math.abs(v - Math.sin((2 * Math.PI * 441 * i) / 48000))), 0);
		expect(err).toBeLessThan(0.01);
		const same = new Resampler(48000, 48000);
		expect(same.push([tone])[0]).toBe(tone);
	});
});
