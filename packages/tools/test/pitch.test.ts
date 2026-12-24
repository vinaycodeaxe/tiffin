import { describe, expect, it } from 'vitest';
import { centsFrom, detectPitch, noteHz, noteName, PitchSmoother, pluck, readPitch, tunings } from '../src/lib/pitch';

const RATE = 48_000;
let seed = 1;
const random = () => ((seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647) * 2 - 1;

/** Harmonics by relative strength, with optional noise and offset. About a sixth of a second, as the page reads it. */
function sound(hz: number, o: { parts?: number[]; amp?: number; noise?: number; offset?: number; rate?: number; frames?: number } = {}) {
	const { parts = [1, 0.6, 0.4, 0.25, 0.15], amp = 0.2, noise = 0, offset = 0, rate = RATE, frames = 8192 } = o;
	return Float32Array.from({ length: frames }, (_, i) => {
		const phase = (2 * Math.PI * hz * i) / rate;
		return offset + noise * random() + amp * parts.reduce((sum, p, h) => sum + p * Math.sin((h + 1) * phase + h), 0);
	});
}
const error = (x: Float32Array, hz: number, rate = RATE) => {
	const found = detectPitch(x, rate);
	return found ? Math.abs(centsFrom(found.hz, hz)) : Infinity;
};

describe('hearing a note', () => {
	it('is within a cent for every string of every instrument, in and out of tune', () => {
		for (const { value, strings } of tunings)
			for (const midi of strings)
				for (const cents of [-40, 0, 13]) {
					const hz = noteHz(midi) * 2 ** (cents / 1200);
					expect(error(sound(hz), hz), `${value} ${noteName(midi)} ${cents}`).toBeLessThan(1);
				}
	});

	it('covers a five-string bass to the top of a piccolo, at common microphone rates', () => {
		for (const rate of [16_000, 44_100, 48_000, 96_000])
			for (const midi of [23, 28, 45, 57, 69, 81, 93, 105].filter((m) => noteHz(m) < rate / 12)) {
				const x = sound(noteHz(midi), { rate, frames: rate > 24_000 ? 8192 : 4096, parts: [1, 0.5, 0.2] });
				expect(error(x, noteHz(midi), rate), `${noteName(midi)} at ${rate}`).toBeLessThan(3);
			}
	});

	it('hears quiet notes, noisy notes and a microphone with an offset', () => {
		for (const midi of [28, 40, 64]) {
			const hz = noteHz(midi);
			expect(error(sound(hz, { amp: 0.001 }), hz), 'quiet').toBeLessThan(1);
			expect(error(sound(hz, { noise: 0.1 }), hz), 'noisy').toBeLessThan(5);
			expect(error(sound(hz, { amp: 0.002, noise: 0.0007 }), hz), 'quiet and noisy').toBeLessThan(5);
			expect(error(sound(hz, { offset: 0.3 }), hz), 'offset').toBeLessThan(1);
		}
	});

	it('finds the right octave when the lowest harmonic is weak or missing', () => {
		for (const midi of [28, 33, 40])
			for (const parts of [[0, 1, 0.8, 0.6, 0.5], [0.05, 1, 0.3, 0.7], [0.1, 0.2, 1]]) {
				const hz = noteHz(midi);
				expect(error(sound(hz, { parts }), hz), `${noteName(midi)} ${parts.join()}`).toBeLessThan(1);
			}
	});

	it('is not fooled by bright, buzzy or hollow tones', () => {
		const partials = (strength: (h: number) => number) => Array.from({ length: 24 }, (_, i) => strength(i + 1));
		for (const midi of [28, 43, 55, 59, 64, 69, 76])
			for (const [name, parts] of Object.entries({
				bowed: partials((h) => 1 / h),
				buzzy: partials((h) => 1 / Math.sqrt(h)),
				hollow: partials((h) => (h % 2 ? 1 / h : 0))
			})) {
				const hz = noteHz(midi) * 2 ** (17 / 1200);
				expect(error(sound(hz, { parts, amp: 0.1, noise: 0.01 }), hz), `${name} ${noteName(midi)}`).toBeLessThan(1);
			}
	});

	it('follows a plucked string as it fades', () => {
		const string = pluck(noteHz(45) * 2 ** (-12 / 1200), 3, RATE);
		for (const at of [0.05, 0.5, 1.5, 2.5]) expect(detectPitch(string.subarray(at * RATE, at * RATE + 8192), RATE)!.hz).toBeCloseTo(109.24, 1);
	});

	it('hears no note in silence, hiss, a click or a rumble', () => {
		expect(detectPitch(new Float32Array(8192), RATE)).toBeNull();
		expect(detectPitch(new Float32Array(8192).fill(0.5), RATE)).toBeNull();
		for (let i = 0; i < 20; i++) expect(detectPitch(sound(0, { amp: 0, noise: 0.2 }), RATE)).toBeNull();
		expect(detectPitch(sound(8, { parts: [1] }), RATE)).toBeNull();
		const click = new Float32Array(8192);
		click[4000] = 1;
		expect(detectPitch(click, RATE)).toBeNull();
	});
});

describe('comparing it with a target', () => {
	it('names notes around middle C and scales with the reference', () => {
		expect([21, 40, 60, 61, 69, 108].map(noteName)).toEqual(['A0', 'E2', 'C4', 'C♯4', 'A4', 'C8']);
		expect(noteHz(69, 432)).toBe(432);
		expect(noteHz(40)).toBeCloseTo(82.407, 3);
		expect(readPitch(432, [], 432)).toMatchObject({ note: 69, verdict: 'in' });
		expect(readPitch(432, [], 440)).toMatchObject({ note: 69, verdict: 'low' });
	});

	it('says which way to go, against the nearest string or a chosen one', () => {
		const guitar = tunings.find((t) => t.value === 'guitar')!.strings;
		expect(readPitch(80, guitar, 440)).toMatchObject({ note: 40, verdict: 'low' });
		expect(readPitch(112, guitar, 440)).toMatchObject({ note: 45, verdict: 'high' });
		// A slack new string is far below, but still clearly the lowest one.
		expect(readPitch(60, guitar, 440)).toMatchObject({ note: 40, verdict: 'low' });
		expect(readPitch(110, guitar, 440, 40)).toMatchObject({ note: 40, verdict: 'high' });
		expect(readPitch(noteHz(45) * 2 ** (4.9 / 1200), guitar, 440).verdict).toBe('in');
	});

	it('stays on the shown note at the halfway point', () => {
		const between = noteHz(60) * 2 ** (52 / 1200);
		expect(readPitch(between, [], 440).note).toBe(61);
		expect(readPitch(between, [], 440, null, 60).note).toBe(60);
		expect(readPitch(noteHz(60) * 2 ** (60 / 1200), [], 440, null, 60).note).toBe(61);
	});

	it('waits for agreement, ignores a stray reading and lets go after silence', () => {
		const s = new PitchSmoother();
		const p = (hz: number) => ({ hz, clarity: 1, level: 0.1 });
		expect([110, 110.1].map((hz, i) => s.push(p(hz), i / 20))).toEqual([null, null]);
		expect(s.push(p(109.9), 0.1)).toBeCloseTo(110);
		expect(s.push(p(220), 0.15)).toBeCloseTo(110);
		expect(s.push(null, 1)).toBeCloseTo(110);
		expect(s.push(null, 2.2)).toBeNull();
		s.push(p(82), 3);
		s.push(p(82), 3.05);
		expect(s.push(p(82), 3.1)).toBeCloseTo(82);
	});
});
