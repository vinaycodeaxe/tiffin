import { describe, expect, it } from 'vitest';
import { decibels, hzToSlider, loopedNoise, MAX_PEAK, noises, peakOf, rawTone, renderTone, sliderToHz, toneName, waves, type ToneSound } from '../src/lib/tone';
import { previousParagraph, prompterAction, PROMPTER_SPEED, scriptTime, scrollRate, stepped } from '../src/lib/prompter';

const RATE = 48_000;
let seed = 11;
const random = () => (seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647;
const peak = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

/** Amplitude of one frequency (Goertzel). */
function strength(x: Float32Array, hz: number) {
	const turn = 2 * Math.cos((2 * Math.PI * hz) / RATE);
	let a = 0;
	let b = 0;
	for (let i = 0; i < x.length; i++) {
		const next = x[i]! + turn * a - b;
		b = a;
		a = next;
	}
	return (2 * Math.sqrt(a * a + b * b - turn * a * b)) / x.length;
}

describe('tones', () => {
	it('plays the pitch asked for, with each wave its own harmonics', () => {
		const at = (wave: 'sine' | 'triangle' | 'square' | 'sawtooth') => {
			const x = rawTone({ kind: 'tone', hz: 1000, wave }, 1);
			return [1, 2, 3].map((h) => strength(x, 1000 * h) / strength(x, 1000));
		};
		for (const [wave, second, third] of [['sine', 0, 0], ['triangle', 0, 1 / 9], ['square', 0, 1 / 3], ['sawtooth', 1 / 2, 1 / 3]] as const) {
			const [, two, three] = at(wave);
			expect(two, wave).toBeCloseTo(second, 2);
			expect(three, wave).toBeCloseTo(third, 2);
		}
	});

	it('leaves out harmonics that would fold back as wrong notes', () => {
		// A naive 7 kHz sawtooth puts its fourth harmonic at 20 kHz (48 − 28).
		expect(strength(rawTone({ kind: 'tone', hz: 7000, wave: 'sawtooth' }, 1), 20_000)).toBeLessThan(0.001);
	});

	it('sweeps from one pitch to the other, by octaves or by hertz, up or down', () => {
		const pitchAt = (sound: ToneSound, second: number) => {
			const x = rawTone(sound, 10).subarray(second * RATE - 2400, second * RATE + 2400);
			let crossings = 0;
			for (let i = 1; i < x.length; i++) if (x[i - 1]! < 0 && x[i]! >= 0) crossings++;
			return crossings * 10;
		};
		expect(pitchAt({ kind: 'sweep', from: 100, to: 10_000, curve: 'log' }, 5)).toBeCloseTo(1000, -2);
		expect(pitchAt({ kind: 'sweep', from: 100, to: 10_000, curve: 'linear' }, 5)).toBeCloseTo(5050, -2);
		expect(pitchAt({ kind: 'sweep', from: 10_000, to: 100, curve: 'log' }, 5)).toBeCloseTo(1000, -2);
		expect(pitchAt({ kind: 'sweep', from: 500, to: 500, curve: 'log' }, 5)).toBeCloseTo(500, -1);
	});

	it('tilts pink and brown noise towards the low end', () => {
		const tilt = (colour: 'white' | 'pink' | 'brown') => {
			const x = rawTone({ kind: 'noise', colour }, 2, RATE, random);
			const band = (hz: number) => Math.hypot(...Array.from({ length: 40 }, (_, i) => strength(x, hz + i)));
			return decibels(band(400) / band(6400));
		};
		expect(Math.abs(tilt('white'))).toBeLessThan(3);
		// Four octaves apart: 3 dB each for pink, 6 for brown.
		expect(Math.abs(tilt('pink') - 12)).toBeLessThan(3);
		expect(Math.abs(tilt('brown') - 24)).toBeLessThan(4);
	});

	it('never passes half of full scale, starts and ends in silence, and starts quietly by default', () => {
		const sounds: ToneSound[] = [
			...waves.map((w) => ({ kind: 'tone', hz: 220, wave: w.value }) as const),
			...noises.map((n) => ({ kind: 'noise', colour: n.value }) as const),
			{ kind: 'sweep', from: 20, to: 20_000, curve: 'log' }
		];
		for (const sound of sounds) {
			const [x] = renderTone(sound, { seconds: 1, percent: 500, side: 'both', random });
			expect(peak(x!), toneName(sound)).toBeLessThanOrEqual(MAX_PEAK + 1e-6);
			expect(peak(x!), toneName(sound)).toBeGreaterThan(MAX_PEAK * 0.8);
			expect(Math.abs(x![0]!) + Math.abs(x!.at(-1)!)).toBe(0);
			expect(peak(x!.subarray(0, RATE / 100))).toBeLessThan(MAX_PEAK * 0.05);
		}
		expect(decibels(peakOf(20))).toBeCloseTo(-34, 0);
		expect(peakOf(0)).toBe(0);
	});

	it('keeps one side silent when asked and names files by what is in them', () => {
		const [left, right] = renderTone({ kind: 'tone', hz: 440, wave: 'sine' }, { seconds: 1, percent: 50, side: 'right' });
		expect(peak(left!)).toBe(0);
		expect(peak(right!)).toBeGreaterThan(0.1);
		expect(toneName({ kind: 'tone', hz: 440, wave: 'sine' })).toBe('tone-440hz-sine.wav');
		expect(toneName({ kind: 'noise', colour: 'pink' })).toBe('pink-noise.wav');
	});

	it('repeats noise without a step where it joins', () => {
		const loop = loopedNoise('brown', 2, RATE, random);
		const jumps = Array.from({ length: 2000 }, (_, i) => Math.abs(loop[i + 1]! - loop[i]!));
		expect(Math.abs(loop[0]! - loop.at(-1)!)).toBeLessThan(Math.max(...jumps) * 1.5);
		expect(loop.length).toBe(2 * RATE);
	});

	it('refuses pitches and lengths outside its limits', () => {
		const make = (sound: ToneSound, seconds = 1) => () => renderTone(sound, { seconds, percent: 10, side: 'both' });
		expect(make({ kind: 'tone', hz: 19, wave: 'sine' })).toThrow(/20 to 20,000/);
		expect(make({ kind: 'sweep', from: 20, to: NaN, curve: 'log' })).toThrow(/20 to 20,000/);
		expect(make({ kind: 'noise', colour: 'white' }, 61)).toThrow(/1 to 60/);
	});

	it('spaces the frequency slider by octaves', () => {
		expect([0, 500, 1000].map(sliderToHz)).toEqual([20, 632, 20_000]);
		for (const hz of [20, 100, 440, 1000, 12_300]) expect(Math.abs(sliderToHz(hzToSlider(hz)) / hz - 1)).toBeLessThan(0.02);
		expect(hzToSlider(NaN)).toBe(0);
	});
});

describe('teleprompter', () => {
	it('paces a script by its words in any language', () => {
		expect(scriptTime('One two three four five.', 150)).toEqual({ words: 5, seconds: 2 });
		expect(scriptTime('नमस्ते, आप कैसे हैं?', 120).words).toBe(4);
		expect(scriptTime('今天天气很好', 120).words).toBeGreaterThan(1);
		expect(scriptTime('  \n ', 130)).toEqual({ words: 0, seconds: 0 });
		expect(scrollRate(6000, 60)).toBe(100);
		expect(scrollRate(6000, 0)).toBe(0);
	});

	it('answers a keyboard and a presentation remote, but not browser shortcuts', () => {
		const press = (key: string, extra = {}) => prompterAction({ key, ctrlKey: false, metaKey: false, altKey: false, ...extra });
		expect(['PageDown', 'PageUp', 'F5', '.', 'Escape'].map((k) => press(k))).toEqual(['toggle', 'back', 'toggle', 'toggle', 'exit']);
		expect([' ', 'ArrowUp', 'ArrowDown', 'M', '='].map((k) => press(k))).toEqual(['toggle', 'faster', 'slower', 'mirror', 'larger']);
		expect(press('x')).toBeNull();
		expect(press('=', { metaKey: true })).toBeNull();
		expect(press('constructor')).toBeNull();
	});

	it('goes back a paragraph at a time and keeps settings in range', () => {
		const starts = [0, 300, 900];
		expect(previousParagraph(starts, 1200, 60)).toBe(900);
		expect(previousParagraph(starts, 930, 60)).toBe(300);
		expect(previousParagraph(starts, 20, 60)).toBe(0);
		expect(stepped(PROMPTER_SPEED.max, 1, PROMPTER_SPEED)).toBe(PROMPTER_SPEED.max);
		expect(stepped(130, -1, PROMPTER_SPEED)).toBe(120);
	});
});
