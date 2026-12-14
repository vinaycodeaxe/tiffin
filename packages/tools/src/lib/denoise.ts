/** Background-noise removal with RNNoise (WebAssembly): 48 kHz audio in 480-sample frames. */

export const RNN_RATE = 48000;
export const RNN_FRAME = 480;
/** RNNoise's output lags its input by one frame. */
export const RNN_DELAY = RNN_FRAME;

export interface RnnoiseModule {
	_rnnoise_create(model: number): number;
	_rnnoise_destroy(state: number): void;
	_rnnoise_process_frame(state: number, out: number, input: number): number;
	_malloc(bytes: number): number;
	_free(ptr: number): void;
	HEAPF32: Float32Array;
}

/** Instantiate RNNoise from its WebAssembly bytes (fetched by the caller, e.g. from /vendor/rnnoise/). */
export async function loadRnnoise(wasmBinary: ArrayBuffer | Uint8Array): Promise<RnnoiseModule> {
	// The 12 KB loader only: the package's index also pulls in a 1.9 MB build with the WebAssembly inlined.
	const { default: createRNNWasmModule } = await import('@jitsi/rnnoise-wasm/dist/rnnoise.js');
	return (await createRNNWasmModule({ wasmBinary })) as RnnoiseModule;
}

/** One RNNoise state per channel; frames are scaled to the 16-bit range RNNoise expects. */
export function rnnoiseFrames(mod: RnnoiseModule, channels: number): { process: (ch: number, frame: Float32Array) => Float32Array; destroy: () => void } {
	const states = Array.from({ length: channels }, () => mod._rnnoise_create(0));
	const input = mod._malloc(RNN_FRAME * 4);
	const output = mod._malloc(RNN_FRAME * 4);
	return {
		process(ch, frame) {
			const heap = mod.HEAPF32;
			for (let i = 0; i < RNN_FRAME; i++) heap[input / 4 + i] = frame[i]! * 32768;
			mod._rnnoise_process_frame(states[ch]!, output, input);
			const out = new Float32Array(RNN_FRAME);
			const h = mod.HEAPF32;
			for (let i = 0; i < RNN_FRAME; i++) out[i] = h[output / 4 + i]! / 32768;
			return out;
		},
		destroy() {
			for (const s of states) mod._rnnoise_destroy(s);
			mod._free(input);
			mod._free(output);
		}
	};
}

class Fifo {
	private buf = new Float32Array(4096);
	private start = 0;
	private end = 0;
	get length(): number {
		return this.end - this.start;
	}
	push(data: Float32Array): void {
		if (this.end + data.length > this.buf.length) {
			const live = this.buf.subarray(this.start, this.end);
			const next = this.buf.length >= (live.length + data.length) * 2 ? this.buf : new Float32Array((live.length + data.length) * 2);
			next.set(live, 0);
			this.buf = next;
			this.end = live.length;
			this.start = 0;
		}
		this.buf.set(data, this.end);
		this.end += data.length;
	}
	take(n: number): Float32Array {
		const out = this.buf.slice(this.start, this.start + n);
		this.start += n;
		return out;
	}
	drop(n: number): void {
		this.start += Math.min(n, this.length);
	}
}

/**
 * Streams audio of any chunk size through a frame-based processor, removing its delay so the output
 * lines up with the input sample for sample, and blending in the original by `1 - strength`.
 * Output comes out in whole frames, so `push` may return fewer samples than it was given.
 */
export class StreamDenoiser {
	private input: Fifo[];
	private dry: Fifo[];
	private wet: Fifo[];
	private skip: number;

	constructor(
		private channels: number,
		private frame: (ch: number, data: Float32Array) => Float32Array,
		private strength = 1,
		delay = RNN_DELAY
	) {
		this.input = Array.from({ length: channels }, () => new Fifo());
		this.dry = Array.from({ length: channels }, () => new Fifo());
		this.wet = Array.from({ length: channels }, () => new Fifo());
		this.skip = delay;
	}

	push(planes: Float32Array[]): Float32Array[] {
		for (let c = 0; c < this.channels; c++) {
			this.input[c]!.push(planes[c]!);
			this.dry[c]!.push(planes[c]!);
		}
		while (this.input[0]!.length >= RNN_FRAME) {
			for (let c = 0; c < this.channels; c++) this.wet[c]!.push(this.frame(c, this.input[c]!.take(RNN_FRAME)));
		}
		if (this.skip > 0) {
			const n = Math.min(this.skip, this.wet[0]!.length);
			for (const w of this.wet) w.drop(n);
			this.skip -= n;
		}
		const n = Math.min(this.wet[0]!.length, this.dry[0]!.length);
		const s = Math.min(1, Math.max(0, this.strength));
		return Array.from({ length: this.channels }, (_, c) => {
			const wet = this.wet[c]!.take(n);
			const dry = this.dry[c]!.take(n);
			if (s < 1) for (let i = 0; i < n; i++) wet[i] = wet[i]! * s + dry[i]! * (1 - s);
			return wet;
		});
	}
}
