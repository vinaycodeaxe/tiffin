import { readFileSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { beforeAll, expect, it } from 'vitest';
import { Engine, type Value } from '../src/lib/ort-direct';

// A model in ONNX's own format, which is a protocol buffer: each part has a number, and is a number or has a length.
const varint = (value: number): number[] => (value < 128 ? [value] : [(value & 127) | 128, ...varint(value >>> 7)]);
const number = (part: number, value: number) => [...varint(part << 3), ...varint(value)];
const bytes = (part: number, content: number[]) => [...varint((part << 3) | 2), ...varint(content.length), ...content];
const text = (part: number, value: string) => bytes(part, [...new TextEncoder().encode(value)]);
const node = (type: string, inputs: string[], output: string) => bytes(1, [...inputs.flatMap((name) => text(1, name)), ...text(2, output), ...text(4, type)]);
const matrix = (part: number, name: string) => bytes(part, [...text(1, name), ...bytes(2, bytes(1, [...number(1, 1), ...bytes(2, ['n', 'n'].flatMap((size) => bytes(1, text(2, size))))]))]);
/** Multiplies a matrix by another one, so many times over. */
function powers(times: number): Uint8Array {
	const steps = Array.from({ length: times }, (_, i) => node('MatMul', [i ? `step${i}` : 'x', 'y'], i < times - 1 ? `step${i + 1}` : 'z'));
	const graph = [...steps.flat(), ...text(2, 'powers'), ...matrix(11, 'x'), ...matrix(11, 'y'), ...matrix(12, 'z')];
	return Uint8Array.from([...number(1, 8), ...bytes(7, graph), ...bytes(8, number(2, 17))]);
}

const dist = new URL('../node_modules/onnxruntime-web/dist/', import.meta.url);
let engine: Engine;
beforeAll(async () => {
	engine = await Engine.start(readFileSync(new URL('ort-wasm-simd-threaded.wasm', dist)), dist.href, 1);
});
const numbers = (value: Value | undefined) => [...value!.floats];

it('runs a model, and what it makes can go into the next run as it is', async () => {
	const model = await engine.open(powers(1));
	expect([model.inputs, model.outputs]).toEqual([['x', 'y'], ['z']]);
	const x = engine.value('float32', Float32Array.of(1, 2, 3, 4), [2, 2]);
	const y = engine.value('float32', Float32Array.of(0, 1, 1, 0), [2, 2]);
	const once = (await model.run({ x, y }))!;
	expect([once.z!.dims, numbers(once.z)]).toEqual([[2, 2], [2, 1, 4, 3]]);
	const twice = (await model.run({ x: once.z!, y }))!;
	expect(numbers(twice.z)).toEqual([1, 2, 3, 4]);
	for (const value of [x, y, once.z!, twice.z!]) value.free();
	const row = engine.value('float32', new Float32Array(3), [1, 3]);
	await expect(model.run({ x: row, y: row })).rejects.toThrow(/ONNX Runtime: .*MatMul/);
	model.release();
	await expect(engine.open(Uint8Array.of(1, 2, 3))).rejects.toThrow('ONNX Runtime:');
});

it('stops in the middle when another thread says so, and works as before after that', async () => {
	const model = await engine.open(powers(400));
	const size = 600;
	const unit = Float32Array.from({ length: size * size }, (_, i) => (i % (size + 1) ? 0 : 1));
	const [x, y] = [engine.value('float32', unit.map((value) => value * 7), [size, size]), engine.value('float32', unit, [size, size])];
	expect(await model.run({ x, y }, () => true)).toBeNull();
	// It waits until the run has begun, and marks it a moment later.
	const begun = new Int32Array(new SharedArrayBuffer(4));
	const other = new Worker(
		`const { parentPort, workerData: [begun, stop] } = require('node:worker_threads');
		parentPort.postMessage('');
		Atomics.wait(begun, 0, 0);
		setTimeout(() => Atomics.store(stop, 0, 1), 20);`,
		{ eval: true, workerData: [begun, engine.stop] }
	);
	await new Promise((ready) => other.once('message', ready));
	const run = model.run({ x, y }, () => {
		Atomics.store(begun, 0, 1);
		Atomics.notify(begun, 0);
		return false;
	});
	expect(await run).toBeNull();
	await other.terminate();
	const { z } = (await (await engine.open(powers(2))).run({ x, y }))!;
	expect([z!.floats[0], z!.floats[1], z!.floats.at(-1)]).toEqual([7, 0, 7]);
}, 30_000);
