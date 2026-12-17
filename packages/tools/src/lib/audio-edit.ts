import { ToolError } from '@tiffin/core';
import { linearGain, selectChannels, type EditSettings, type Interval, type TrimSettings } from './sound';

/** Peak gate in 10 ms blocks. A block is quiet only if every channel is quiet. */
export function silenceCuts(planes: Float32Array[], rate: number, settings: TrimSettings): Interval[] {
	const { threshold, minimumMs, marginMs, ends } = settings;
	if (!(threshold >= -80 && threshold <= -10 && minimumMs >= 50 && minimumMs <= 2000 && marginMs >= 0 && marginMs <= 500))
		throw new ToolError('Choose a threshold, pause length and margin within the indicated ranges.');
	const frames = planes[0]!.length;
	const limit = linearGain(threshold);
	const minimum = Math.ceil(minimumMs * rate / 1000);
	const margin = Math.round(marginMs * rate / 1000);
	const cuts: Interval[] = [];
	let quiet = 0;
	function close(at: number) {
		if (quiet === 0 && at === frames)
			throw new ToolError('The entire recording is below the threshold. Lower it to keep the sound.');
		if (at - quiet < minimum || (!ends && (quiet === 0 || at === frames))) return;
		const start = quiet === 0 ? 0 : quiet + margin;
		const end = at === frames ? frames : at - margin;
		if (end > start) cuts.push({ start, end });
	}
	for (let block = 0, start = 0; start < frames; block++) {
		const end = Math.min(frames, Math.round((block + 1) * rate / 100));
		if (planes.some((p) => p.subarray(start, end).some((s) => Math.abs(s) >= limit))) {
			close(start);
			quiet = end;
		}
		start = end;
	}
	close(frames);
	return cuts;
}

export function removeCuts(planes: Float32Array[], cuts: Interval[]): Float32Array[] {
	const removed = cuts.reduce((sum, c) => sum + c.end - c.start, 0);
	return planes.map((plane) => {
		const out = new Float32Array(plane.length - removed);
		let read = 0;
		let write = 0;
		for (const { start, end } of cuts) {
			out.set(plane.subarray(read, start), write);
			write += start - read;
			read = end;
		}
		out.set(plane.subarray(read), write);
		return out;
	});
}

/** Match the overlap on both channels together so a stereo pair never drifts apart. */
function align(input: Float32Array[], output: Float32Array[], at: number, overlap: number, target: number, span: number, rate: number) {
	const search = Math.round(rate * 0.012);
	const stride = Math.max(1, Math.round(rate / 12000));
	const skip = Math.max(1, Math.floor(overlap / 96));
	const lo = Math.max(0, target - search);
	const hi = Math.min(input[0]!.length - span, target + search);
	let best = target;
	let score = 0;
	function tryOffset(offset: number) {
		let dot = 0;
		let energy = 0;
		for (let c = 0; c < input.length; c++) {
			const x = input[c]!;
			const y = output[c]!;
			for (let i = 0; i < overlap; i += skip) {
				const s = x[offset + i]!;
				dot += s * y[at + i]!;
				energy += s * s;
			}
		}
		// The other norm is constant across the search. Prefer nearby matches on periodic sounds.
		const similarity = dot / Math.sqrt(energy + 1e-12) * (1 - 0.01 * Math.abs(offset - target) / search);
		if (similarity > score) {
			best = offset;
			score = similarity;
		}
	}
	for (let offset = lo; offset <= hi; offset += stride) tryOffset(offset);
	const coarse = best;
	if (stride > 1) {
		for (let offset = Math.max(lo, coarse - stride); offset <= Math.min(hi, coarse + stride); offset++) tryOffset(offset);
	}
	return best;
}

/** Waveform-similarity overlap-add (WSOLA). Keep both ends fixed; don't accumulate rounding error. */
function stretch(planes: Float32Array[], rate: number, frames: number): Float32Array[] {
	const length = planes[0]!.length;
	if (length === frames) return planes;
	if (Math.min(length, frames) < rate * 0.08)
		throw new ToolError('This is too short to change tempo or pitch independently. Try a longer recording or change speed alone.');
	const span = Math.round(rate * 0.04);
	const steps = Math.ceil((frames - span) / (span / 2));
	const result = planes.map(() => new Float32Array(frames));
	let written = 0;
	for (let i = 0; i <= steps; i++) {
		const at = Math.round(i * (frames - span) / steps);
		const target = Math.round(i * (length - span) / steps);
		const overlap = written - at;
		const start = i === 0 || i === steps ? target : align(planes, result, at, overlap, target, span, rate);
		for (let c = 0; c < planes.length; c++) {
			const x = planes[c]!;
			const y = result[c]!;
			for (let j = 0; j < overlap; j++) {
				const mix = (j + 1) / (overlap + 1);
				y[at + j] = y[at + j]! * (1 - mix) + x[start + j]! * mix;
			}
			y.set(x.subarray(start + overlap, start + span), at + overlap);
		}
		written = at + span;
	}
	return result;
}

/** Windowed-sinc resampling; lower the cutoff when speeding up to suppress fold-back. */
function resample(input: Float32Array, frames: number): Float32Array {
	if (frames === input.length) return input;
	const step = input.length / frames;
	const cutoff = 1 / Math.max(1, step);
	const radius = Math.ceil(12 / cutoff);
	const phases = 256;
	const kernels = Array.from({ length: phases }, (_, phase) => {
		const taps = new Float64Array(2 * radius);
		let sum = 0;
		for (let k = 0; k < taps.length; k++) {
			const distance = k - radius + 1 - phase / phases;
			const x = Math.PI * cutoff * distance;
			const weight = (x === 0 ? 1 : Math.sin(x) / x) * (1 + Math.cos(Math.PI * distance / radius));
			taps[k] = weight;
			sum += weight;
		}
		return taps.map((v) => v / sum);
	});
	const result = new Float32Array(frames);
	for (let i = 0; i < frames; i++) {
		const position = i * step;
		const base = Math.floor(position);
		const weights = kernels[Math.floor((position - base) * phases)]!;
		let value = 0;
		for (let k = 0; k < weights.length; k++) {
			const index = Math.max(0, Math.min(input.length - 1, base - radius + 1 + k));
			value += weights[k]! * input[index]!;
		}
		result[i] = value;
	}
	return result;
}

/** The worker owns the input arrays. Speed changes pitch and time together; the other controls are independent. */
export function editAudio(input: Float32Array[], rate: number, settings: EditSettings, maxSamples: number) {
	const { speed, tempo, pitch, reverse, gain, channels } = settings;
	if (!(speed >= 0.5 && speed <= 2 && tempo >= 0.5 && tempo <= 2 && pitch >= -12 && pitch <= 12 && gain >= -24 && gain <= 12))
		throw new ToolError('Choose speed, tempo, pitch and gain within the indicated ranges.');
	const length = input[0]!.length;
	const stretched = Math.round(length * 2 ** (pitch / 12) / tempo);
	const frames = Math.round(length / (speed * tempo));
	const count = channels === 'keep' || channels === 'swap' ? input.length : 1;
	if (!frames || !stretched || Math.max(stretched, frames) * count > maxSamples)
		throw new ToolError('This edit needs more space than the working limit. Try a shorter clip, a faster tempo or a smaller pitch change.');
	const planes = stretch(selectChannels(input, channels), rate, stretched).map((p) => resample(p, frames));
	const factor = linearGain(gain);
	let clipped = 0;
	for (const p of planes) {
		if (reverse) p.reverse();
		for (let i = 0; i < p.length; i++) {
			const value = p[i]! * factor;
			if (Math.abs(value) > 1) clipped++;
			p[i] = Math.max(-1, Math.min(1, value));
		}
	}
	return { planes, clipped };
}
