/** Test tones, sweeps and noise at safe levels, for playing and for saving as WAV. */
import { ToolError, uiLabel } from '@tiffin/core';

export const TONE_RATE = 48_000;
/** Half of full scale (−6 dBFS) is the loudest this ever gets, wherever the slider is. */
export const MAX_PEAK = 0.5;
export const HZ_RANGE = { min: 20, max: 20_000 };
export const TONE_SECONDS = { min: 1, max: 60 };
/** Seconds each saved sound takes to come up and to die away. */
export const TONE_FADE = 0.25;

export const waves = [
	{ value: 'sine', label: uiLabel('Sine (pure)') },
	{ value: 'triangle', label: uiLabel('Triangle (soft)') },
	{ value: 'square', label: uiLabel('Square (hollow)') },
	{ value: 'sawtooth', label: uiLabel('Sawtooth (bright)') }
] as const;
export const noises = [
	{ value: 'white', label: uiLabel('White (hiss)') },
	{ value: 'pink', label: uiLabel('Pink (even)') },
	{ value: 'brown', label: uiLabel('Brown (deep)') }
] as const;
export type Wave = (typeof waves)[number]['value'];
export type NoiseColour = (typeof noises)[number]['value'];

export type ToneSound =
	| { kind: 'tone'; hz: number; wave: Wave }
	| { kind: 'sweep'; from: number; to: number; curve: 'log' | 'linear' }
	| { kind: 'noise'; colour: NoiseColour };
export type Side = 'both' | 'left' | 'right';

/** Slider percent to amplitude. Squared, so equal steps sound about equally far apart. */
export const peakOf = (percent: number) => MAX_PEAK * (Math.min(100, Math.max(0, percent)) / 100) ** 2;
export const decibels = (peak: number) => (peak > 0 ? 20 * Math.log10(peak) : -Infinity);

const heard = (hz: unknown) => typeof hz === 'number' && hz >= HZ_RANGE.min && hz <= HZ_RANGE.max;

export function checkTone(sound: ToneSound, seconds: number): void {
	const pitches = sound.kind === 'tone' ? [sound.hz] : sound.kind === 'sweep' ? [sound.from, sound.to] : [];
	if (!pitches.every(heard)) throw new ToolError('Enter frequencies from 20 to 20,000 Hz.');
	if (!(seconds >= TONE_SECONDS.min && seconds <= TONE_SECONDS.max)) throw new ToolError('Enter a length from 1 to 60 seconds.');
}

/** A slider from 0 to 1000 covers each octave with the same distance. */
export function sliderToHz(value: number): number {
	const hz = HZ_RANGE.min * (HZ_RANGE.max / HZ_RANGE.min) ** (value / 1000);
	const step = 10 ** Math.max(0, Math.floor(Math.log10(hz)) - 2);
	return Math.round(hz / step) * step;
}
export const hzToSlider = (hz: number) =>
	Math.round((1000 * Math.log(Math.min(HZ_RANGE.max, Math.max(HZ_RANGE.min, hz || HZ_RANGE.min)) / HZ_RANGE.min)) / Math.log(HZ_RANGE.max / HZ_RANGE.min));

const TABLE = 8192;

/** One cycle of a wave, built only from harmonics below half the sample rate so high notes don't alias. */
function cycle(wave: Exclude<Wave, 'sine'>, hz: number, rate: number): Float32Array {
	const sine = Float32Array.from({ length: TABLE }, (_, i) => Math.sin((2 * Math.PI * i) / TABLE));
	const out = new Float32Array(TABLE);
	for (let h = 1; h * hz < rate / 2; h++) {
		if (wave !== 'sawtooth' && h % 2 === 0) continue;
		const strength = wave === 'triangle' ? (h % 4 === 1 ? 1 : -1) / (h * h) : 1 / h;
		for (let i = 0; i < TABLE; i++) out[i] = out[i]! + strength * sine[(i * h) % TABLE]!;
	}
	const top = out.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
	return out.map((v) => v / top);
}

function tone(hz: number, wave: Wave, frames: number, rate: number): Float32Array {
	if (wave === 'sine') return Float32Array.from({ length: frames }, (_, i) => Math.sin((2 * Math.PI * hz * i) / rate));
	const table = cycle(wave, hz, rate);
	return Float32Array.from({ length: frames }, (_, i) => {
		const at = (((i * hz) / rate) % 1) * TABLE;
		const index = Math.floor(at);
		const a = table[index]!;
		return a + (table[(index + 1) % TABLE]! - a) * (at - index);
	});
}

function sweep(from: number, to: number, curve: 'log' | 'linear', frames: number, rate: number): Float32Array {
	const seconds = frames / rate;
	const ratio = Math.log(to / from);
	return Float32Array.from({ length: frames }, (_, i) => {
		const t = i / rate;
		const cycles =
			curve === 'log' && Math.abs(ratio) > 1e-9
				? ((from * seconds) / ratio) * (Math.exp((ratio * t) / seconds) - 1)
				: from * t + ((to - from) * t * t) / (2 * seconds);
		return Math.sin(2 * Math.PI * cycles);
	});
}

function noise(colour: NoiseColour, frames: number, random: () => number): Float32Array {
	const out = new Float32Array(frames);
	const [b0, b1, b2] = [0, 1, 2] as const;
	const state = [0, 0, 0];
	for (let i = 0; i < frames; i++) {
		const white = random() * 2 - 1;
		if (colour === 'white') out[i] = white;
		else if (colour === 'pink') {
			// Paul Kellet's three-pole filter: within half a decibel of −3 dB per octave above 10 Hz.
			state[b0] = 0.99765 * state[b0]! + white * 0.099046;
			state[b1] = 0.963 * state[b1]! + white * 0.2965164;
			state[b2] = 0.57 * state[b2]! + white * 1.0526913;
			out[i] = state[b0] + state[b1] + state[b2] + white * 0.1848;
		} else {
			state[b0] = 0.996 * state[b0]! + 0.02 * white;
			out[i] = state[b0];
		}
	}
	const top = out.reduce((m, v) => Math.max(m, Math.abs(v)), 1e-9);
	return out.map((v) => v / top);
}

/** The sound at full scale, without fades. */
export function rawTone(sound: ToneSound, seconds: number, rate = TONE_RATE, random: () => number = Math.random): Float32Array {
	const frames = Math.round(seconds * rate);
	if (sound.kind === 'tone') return tone(sound.hz, sound.wave, frames, rate);
	if (sound.kind === 'sweep') return sweep(sound.from, sound.to, sound.curve, frames, rate);
	return noise(sound.colour, frames, random);
}

/** Noise that repeats without a click or a dip: its end is blended into its start. */
export function loopedNoise(colour: NoiseColour, seconds: number, rate = TONE_RATE, random: () => number = Math.random): Float32Array<ArrayBuffer> {
	const overlap = Math.round(rate / 4);
	const all = noise(colour, Math.round(seconds * rate) + overlap, random);
	const out = all.slice(0, all.length - overlap) as Float32Array<ArrayBuffer>;
	for (let i = 0; i < overlap; i++) {
		const angle = (Math.PI * i) / (2 * overlap);
		out[i] = Math.max(-1, Math.min(1, out[i]! * Math.sin(angle) + all[out.length + i]! * Math.cos(angle)));
	}
	return out;
}

/** What gets saved: one channel, or two with one of them silent. */
export function renderTone(sound: ToneSound, o: { seconds: number; percent: number; side: Side; rate?: number; random?: () => number }): Float32Array[] {
	checkTone(sound, o.seconds);
	const rate = o.rate ?? TONE_RATE;
	const peak = peakOf(o.percent);
	const plane = rawTone(sound, o.seconds, rate, o.random);
	const fade = TONE_FADE * rate;
	for (let i = 0; i < plane.length; i++) plane[i] = plane[i]! * peak * Math.min(1, i / fade, (plane.length - 1 - i) / fade);
	if (o.side === 'both') return [plane];
	const silent = new Float32Array(plane.length);
	return o.side === 'left' ? [plane, silent] : [silent, plane];
}

export function toneName(sound: ToneSound): string {
	if (sound.kind === 'tone') return `tone-${sound.hz}hz-${sound.wave}.wav`;
	if (sound.kind === 'sweep') return `sweep-${sound.from}-${sound.to}hz.wav`;
	return `${sound.colour}-noise.wav`;
}
