/**
 * ONNX Runtime without its web API, for models that work for a long time (whisper.ts). That API copies all values into the
 * engine's memory for every run: for each word of a transcript, more than 100 MB. Here they stay there. And another thread
 * can stop a run in the middle (leaving.ts). The functions are those that onnxruntime-web itself uses (lib/wasm/wasm-types.ts).
 */

/** Pointers are numbers, and take four bytes. */
interface Functions {
	readonly HEAPU8: Uint8Array<SharedArrayBuffer>;
	_malloc(bytes: number): number;
	_free(at: number): void;
	stackSave(): number;
	stackRestore(to: number): void;
	stackAlloc(bytes: number): number;
	getValue(at: number, type: '*'): number;
	setValue(at: number, value: number, type: '*'): void;
	UTF8ToString(at: number): string;
	lengthBytesUTF8(text: string): number;
	stringToUTF8(text: string, at: number, most: number): void;
	_OrtInit(threads: number, logLevel: number): number;
	_OrtGetLastError(code: number, message: number): number;
	_OrtCreateSessionOptions(optimize: number, arena: boolean, pattern: boolean, parallel: number, profile: boolean, profilePrefix: number, logId: number, logLevel: number, verbosity: number, optimizedPath: number): number;
	_OrtReleaseSessionOptions(options: number): number;
	_OrtCreateSession(model: number, bytes: number, options: number): number | Promise<number>;
	_OrtReleaseSession(session: number): number;
	_OrtGetInputOutputCount(session: number, inputs: number, outputs: number): number;
	_OrtGetInputOutputMetadata(session: number, index: number, name: number, about: number): number;
	_OrtFree(at: number): number;
	_OrtCreateTensor(type: number, data: number, bytes: number, dims: number, count: number, place: number): number;
	_OrtGetTensorData(tensor: number, type: number, data: number, dims: number, count: number): number;
	_OrtReleaseTensor(tensor: number): number;
	_OrtCreateRunOptions(logLevel: number, verbosity: number, terminate: boolean, tag: number): number;
	_OrtReleaseRunOptions(options: number): number;
	_OrtRun(session: number, inputNames: number, inputs: number, inputCount: number, outputNames: number, outputCount: number, outputs: number, options: number): number | Promise<number>;
}

/** Errors only, as far as the engine writes to the console. */
const ERRORS = 3;
const ALL_OPTIMIZATIONS = 99;
const IN_MEMORY = 1;
const TYPES = { float32: 1, int64: 7, bool: 9 } as const;

/** All of its memory. That can have grown meanwhile, and then getValue() renews HEAPU8. */
function memoryOf(engine: Functions): Uint8Array<SharedArrayBuffer> {
	engine.getValue(0, '*');
	return engine.HEAPU8;
}

/** Copies bytes into its memory, and returns where they are. */
function copyIn(engine: Functions, bytes: Uint8Array): number {
	const at = engine._malloc(Math.max(1, bytes.length));
	if (!at) throw new DOMException('Out of memory', 'OperationError');
	memoryOf(engine).set(bytes, at);
	return at;
}

/** Numbers in the engine's memory. They stay there until free(). */
export class Value {
	/** `data`: the room that was taken for it here. What the engine has made itself has its own. */
	constructor(
		private readonly engine: Functions,
		readonly handle: number,
		private readonly data = 0
	) {}

	get dims(): number[] {
		return this.#look().dims;
	}

	/** A look into the engine's memory, which something else can use after the next run. */
	get floats(): Float32Array<SharedArrayBuffer> {
		const { at, dims } = this.#look();
		return new Float32Array(memoryOf(this.engine).buffer, at, dims.reduce((a, b) => a * b, 1));
	}

	#look() {
		const { engine } = this;
		const stack = engine.stackSave();
		const at = engine.stackAlloc(16);
		if (engine._OrtGetTensorData(this.handle, at, at + 4, at + 8, at + 12)) throw lastError(engine);
		const [data, list, count] = [4, 8, 12].map((offset) => engine.getValue(at + offset, '*')) as [number, number, number];
		const dims = Array.from({ length: count }, (_, i) => engine.getValue(list + i * 4, '*'));
		engine._OrtFree(list);
		engine.stackRestore(stack);
		return { at: data, dims };
	}

	free() {
		this.engine._OrtReleaseTensor(this.handle);
		if (this.data) this.engine._free(this.data);
	}
}

function lastError(engine: Functions): Error {
	const stack = engine.stackSave();
	const at = engine.stackAlloc(8);
	engine._OrtGetLastError(at, at + 4);
	const message = engine.getValue(at + 4, '*');
	const text = message ? engine.UTF8ToString(message) : '';
	engine.stackRestore(stack);
	return new Error(`ONNX Runtime: ${text}`);
}

/** A list of pointers that stays for as long as the engine does. */
function pointers(engine: Functions, values: number[]): number {
	const list = engine._malloc(values.length * 4);
	values.forEach((value, i) => engine.setValue(list + i * 4, value, '*'));
	return list;
}

export class Model {
	readonly #engine: Functions;
	readonly #session: number;
	readonly #options: number;
	readonly #stop: Uint8Array<SharedArrayBuffer> | undefined;
	readonly #names: [inputs: number, outputs: number];
	readonly #values: [inputs: number, outputs: number];

	constructor(
		engine: Functions,
		session: number,
		options: number,
		stop: Uint8Array<SharedArrayBuffer> | undefined,
		readonly inputs: string[],
		readonly outputs: string[],
		names: number[]
	) {
		this.#engine = engine;
		this.#session = session;
		this.#options = options;
		this.#stop = stop;
		const none = (list: string[]) => pointers(engine, list.map(() => 0));
		this.#names = [pointers(engine, names.slice(0, inputs.length)), pointers(engine, names.slice(inputs.length))];
		this.#values = [none(inputs), none(outputs)];
	}

	/** Nothing when another thread has stopped it. `stopped`: whether one wanted that just before. */
	async run(values: Record<string, Value>, stopped?: () => boolean): Promise<Record<string, Value> | null> {
		const engine = this.#engine;
		const [inputs, outputs] = this.#values;
		this.inputs.forEach((name, i) => engine.setValue(inputs + i * 4, values[name]!.handle, '*'));
		this.outputs.forEach((_, i) => engine.setValue(outputs + i * 4, 0, '*'));
		// In this order, as somebody can set it at any moment.
		if (this.#stop) Atomics.store(this.#stop, 0, 0);
		if (stopped?.()) return null;
		const failed = await engine._OrtRun(this.#session, this.#names[0], inputs, this.inputs.length, this.#names[1], this.outputs.length, outputs, this.#options);
		if (failed) {
			if (this.#stop && Atomics.load(this.#stop, 0)) return null;
			throw lastError(engine);
		}
		return Object.fromEntries(this.outputs.map((name, i) => [name, new Value(engine, engine.getValue(outputs + i * 4, '*'))]));
	}

	release() {
		this.#engine._OrtReleaseSession(this.#session);
	}
}

export class Engine {
	private constructor(
		private readonly engine: Functions,
		private readonly options: number,
		/** Another thread stops the run that is at work by setting this byte to 1. Not there if it couldn't be found. */
		readonly stop: Uint8Array<SharedArrayBuffer> | undefined
	) {}

	static async start(binary: Uint8Array, glue: string, threads: number): Promise<Engine> {
		const { default: start } = (await import(/* @vite-ignore */ `${glue}ort-wasm-simd-threaded.mjs`)) as { default(settings: object): Promise<Functions> };
		const engine = await start({ numThreads: threads, wasmBinary: binary, locateFile: (name: string) => name });
		if (engine._OrtInit(threads, ERRORS)) throw lastError(engine);
		// The same options once with the mark to stop and once without show where that is.
		const [options, marked] = [false, true].map((terminate) => engine._OrtCreateRunOptions(ERRORS, 0, terminate, 0)) as [number, number];
		const memory = memoryOf(engine);
		const byte = (from: number, offset: number) => memory[from + offset];
		const offset = Array.from({ length: 64 }, (_, i) => i).find((i) => byte(options, i) !== byte(marked, i));
		const found = offset !== undefined && byte(options, offset) === 0 && byte(marked, offset) === 1;
		engine._OrtReleaseRunOptions(marked);
		return new Engine(engine, options, found ? new Uint8Array(memory.buffer, options + offset, 1) : undefined);
	}

	value(type: keyof typeof TYPES, data: Float32Array | BigInt64Array | Uint8Array, dims: readonly number[]): Value {
		const { engine } = this;
		const at = copyIn(engine, new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
		const stack = engine.stackSave();
		const list = engine.stackAlloc(dims.length * 4);
		dims.forEach((size, i) => engine.setValue(list + i * 4, size, '*'));
		const handle = engine._OrtCreateTensor(TYPES[type], at, data.byteLength, list, dims.length, IN_MEMORY);
		engine.stackRestore(stack);
		if (!handle) throw lastError(engine);
		return new Value(engine, handle, at);
	}

	async open(model: Uint8Array): Promise<Model> {
		const { engine } = this;
		const at = copyIn(engine, model);
		const options = engine._OrtCreateSessionOptions(ALL_OPTIMIZATIONS, false, false, 0, false, 0, 0, ERRORS, 0, 0);
		const session = await engine._OrtCreateSession(at, model.length, options);
		engine._OrtReleaseSessionOptions(options);
		engine._free(at);
		if (!session) throw lastError(engine);
		const stack = engine.stackSave();
		const about = engine.stackAlloc(8);
		if (engine._OrtGetInputOutputCount(session, about, about + 4)) throw lastError(engine);
		const [inputs, outputs] = [engine.getValue(about, '*'), engine.getValue(about + 4, '*')];
		const names = Array.from({ length: inputs + outputs }, (_, i) => {
			if (engine._OrtGetInputOutputMetadata(session, i, about, about + 4)) throw lastError(engine);
			engine._OrtFree(engine.getValue(about + 4, '*'));
			return engine.getValue(about, '*');
		});
		engine.stackRestore(stack);
		const texts = names.map((name) => engine.UTF8ToString(name));
		return new Model(engine, session, this.options, this.stop, texts.slice(0, inputs), texts.slice(inputs), names);
	}
}
