/** What the numbers from a microphone, camera and speakers mean. */
import { pcmWav } from './wav';

/** The loudest sample, and where a meter from −60 to 0 dB should stand (0–100). */
export function meter(samples: Float32Array): { peak: number; level: number } {
	let peak = 0;
	let power = 0;
	for (const s of samples) {
		peak = Math.max(peak, Math.abs(s));
		power += s * s;
	}
	const db = 10 * Math.log10(power / samples.length || 1e-12);
	return { peak, level: Math.round(Math.min(1, Math.max(0, db / 60 + 1)) * 100) };
}

export type Hearing = 'waiting' | 'silent' | 'quiet' | 'good' | 'loud';

/** −60 dB: less than the hiss of any live microphone. −30 dB: a voice nobody would hear well. */
export const SILENT = 0.001;
const QUIET = 0.03;
/** Samples at the very top have been cut off. */
export const CUT = 0.985;

/** Turns a run of peaks into one steady verdict, so it doesn't flicker between words. Times in milliseconds. */
export class Listener {
	private first: number | undefined;
	private best = 0;
	private cut = -Infinity;

	hear(peak: number, now: number): Hearing {
		this.first ??= now;
		this.best = Math.max(this.best, peak);
		if (peak >= CUT) this.cut = now;
		if (now - this.cut < 2000) return 'loud';
		if (this.best >= QUIET) return 'good';
		if (now - this.first < 4000) return 'waiting';
		return this.best < SILENT ? 'silent' : 'quiet';
	}
}

export type Side = 'left' | 'right' | 'both';

/** Two soft rising notes on one side only, as a stereo WAV. The other side is silent, not just quieter. */
export function sideTone(side: Side): Uint8Array<ArrayBuffer> {
	const rate = 44_100;
	const note = 0.55 * rate;
	const sound = Float32Array.from({ length: 2 * note }, (_, i) => {
		const n = i % note;
		const t = n / rate;
		const shape = Math.min(1, t / 0.01) * Math.exp(-5 * t) * Math.min(1, (note - n) / (0.02 * rate));
		return 0.35 * shape * Math.sin(2 * Math.PI * (i < note ? 523.25 : 783.99) * t);
	});
	const silence = new Float32Array(sound.length);
	return pcmWav([side === 'right' ? silence : sound, side === 'left' ? silence : sound], rate);
}

/** Frames per second from the times frames were shown, or 0 before there are enough. */
export function frameRate(times: number[]): number {
	const span = times.length > 5 ? times.at(-1)! - times[0]! : 0;
	return span > 0 ? Math.round(((times.length - 1) * 1000) / span) : 0;
}

/** A closed lens cover or no light: not one pixel of a small RGBA copy is brighter than near black. */
export function isBlack(data: Uint8ClampedArray): boolean {
	for (let i = 0; i < data.length; i += 4) if (0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]! > 16) return false;
	return true;
}
