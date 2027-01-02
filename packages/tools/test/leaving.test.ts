import { Worker as Thread } from 'node:worker_threads';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { markPauses, Pause, type Marks } from '../src/lib/pause';

const threads: Thread[] = [];
beforeEach(() => void vi.useFakeTimers());
afterEach(async () => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.resetModules();
	for (const thread of threads.splice(0)) await thread.terminate();
});

/** A page that has loaded leaving.ts. */
async function page(isolated: boolean) {
	const window = new EventTarget();
	vi.stubGlobal('crossOriginIsolated', isolated);
	vi.stubGlobal('addEventListener', window.addEventListener.bind(window));
	// A real thread instead of pause.worker.ts.
	vi.stubGlobal('Worker', class {
		postMessage(marks: Marks) {
			threads.push(new Thread(`(${String(markPauses)})(...require('node:worker_threads').workerData)`, { eval: true, workerData: marks }));
		}
	});
	return { ...(await import('../src/lib/leaving')), leave: () => window.dispatchEvent(new Event('beforeunload')) };
}

it('pauses all work as soon as the page begins to go, and lets it go on if the page stays', async () => {
	const { pausing, leave } = await page(true);
	const pause = new Pause(pausing);
	await pause.over();
	leave();
	expect(pause.on).toBe(true);
	let on = true;
	void pause.over().then(() => (on = false));
	await vi.advanceTimersByTimeAsync(3000);
	// Somebody has tried again.
	leave();
	await vi.advanceTimersByTimeAsync(3000);
	expect(on).toBe(true);
	await vi.advanceTimersByTimeAsync(2000);
	expect(on).toBe(false);
});

it('tells each time when work has to stop that can’t look at it itself', async () => {
	const { pausing, leave } = await page(true);
	const byte = new Uint8Array(new SharedArrayBuffer(1));
	new Pause(pausing).mark(byte);
	const sleep = new Int32Array(new SharedArrayBuffer(4));
	for (let time = 0; time < 2; time++) {
		Atomics.store(byte, 0, 0);
		leave();
		for (let i = 0; i < 1000 && !Atomics.load(byte, 0); i++) Atomics.wait(sleep, 0, 0, 10);
		expect(Atomics.load(byte, 0)).toBe(1);
		await vi.advanceTimersByTimeAsync(5000);
	}
});

it('never pauses where threads can’t share memory', async () => {
	const { pausing, leave } = await page(false);
	const pause = new Pause(pausing);
	pause.mark(new Uint8Array(1));
	leave();
	await pause.over();
	expect(threads).toEqual([]);
});
