export interface Spectrum {
	width: number;
	bins: number;
	size: number;
	/** Column-major, DC first. 0 is the -90 dBFS floor, 90 is full scale. */
	levels: Uint8Array;
	low: Float32Array;
	high: Float32Array;
	peak: { column: number; bin: number; estimateHz?: number } | null;
}

/**
 * Reuse the Hann window, bit reversal, twiddles and scratch space for every frame. Each power goes into `powers` if it's
 * larger than what's there.
 */
export function analyser(size: number) {
	const half = size / 2;
	const real = new Float64Array(size);
	const imag = new Float64Array(size);
	const reversed = new Uint16Array(size);
	const cos = new Float64Array(size);
	const sin = new Float64Array(size);
	const window = new Float64Array(size);
	for (let i = 0; i < size; i++) {
		reversed[i] = (reversed[i >> 1]! >> 1) | ((i & 1) * half);
		const phase = 2 * Math.PI * i / size;
		cos[i] = Math.cos(phase);
		sin[i] = -Math.sin(phase);
		window[i] = 0.5 - 0.5 * cos[i]!;
	}
	return (plane: Float32Array, centre: number, powers: Float64Array) => {
		imag.fill(0);
		for (let i = 0; i < size; i++) real[reversed[i]!] = (plane[centre - half + i] ?? 0) * window[i]!;
		for (let span = 2; span <= size; span *= 2) {
			const step = size / span;
			for (let start = 0; start < size; start += span) {
				for (let a = start, b = a + span / 2, k = 0; b < start + span; a++, b++, k += step) {
					const x = real[b]! * cos[k]! - imag[b]! * sin[k]!;
					const y = real[b]! * sin[k]! + imag[b]! * cos[k]!;
					real[b] = real[a]! - x;
					imag[b] = imag[a]! - y;
					real[a] = real[a]! + x;
					imag[a] = imag[a]! + y;
				}
			}
		}
		// Hann's coherent gain is 1/2. Only the non-DC, non-Nyquist bins have a negative-frequency twin.
		for (let k = 0; k <= half; k++) {
			const scale = (k === 0 || k === half ? 2 : 4) / size;
			const power = (real[k]! ** 2 + imag[k]! ** 2) * scale * scale;
			if (power > powers[k]!) powers[k] = power;
		}
	};
}

/** Full-range peak hold: even long clips have overlapping windows and no skipped samples. */
export function spectrum(planes: Float32Array[], rate: number): Spectrum {
	const length = planes[0]!.length;
	const size = rate > 32000 ? 2048 : 1024;
	const width = Math.min(1024, length);
	const bins = size / 2 + 1;
	const levels = new Uint8Array(bins * width);
	const low = new Float32Array(width);
	const high = new Float32Array(width);
	const analyse = analyser(size);
	const powers = new Float64Array(bins);
	const windows = Math.ceil(length / width / (size / 2));
	let strongest = 1e-9;
	let peak: Spectrum['peak'] = null;
	for (let x = 0; x < width; x++) {
		const from = Math.floor(x * length / width);
		const to = Math.floor((x + 1) * length / width);
		let min = Infinity;
		let max = -Infinity;
		powers.fill(0);
		for (const plane of planes) {
			for (let i = from; i < to; i++) {
				min = Math.min(min, plane[i]!);
				max = Math.max(max, plane[i]!);
			}
			for (let j = 0; j < windows; j++) {
				const centre = Math.floor((x + (j + 0.5) / windows) * length / width);
				analyse(plane, centre, powers);
			}
		}
		low[x] = min;
		high[x] = max;
		let bin = -1;
		for (let k = 0; k < bins; k++) {
			const power = powers[k]!;
			if (power > strongest) {
				strongest = power;
				bin = k;
			}
			levels[x * bins + k] = power <= 1e-9 ? 0 : power >= 1 ? 90 : Math.max(1, Math.min(89, Math.round(90 + 10 * Math.log10(power))));
		}
		if (bin >= 0) {
			peak = { column: x, bin };
			// Three-bin Hann interpolation estimates an isolated tone between FFT centres.
			// Skip short clips and neighbours of the differently scaled DC / Nyquist bins.
			if (length >= size && bin > 1 && bin < bins - 2) {
				const left = Math.sqrt(powers[bin - 1]!);
				const right = Math.sqrt(powers[bin + 1]!);
				const offset = 2 * (right - left) / (left + 2 * Math.sqrt(strongest) + right);
				peak.estimateHz = (bin + Math.max(-0.5, Math.min(0.5, offset))) * rate / size;
			}
		}
	}
	return { width, bins, size, levels, low, high, peak };
}
