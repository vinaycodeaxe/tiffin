/**
 * A worker's long work pauses while its page goes, because somebody has refreshed or closed it (leaving.ts). Otherwise the
 * next page has to wait: the old one works on until that has arrived, and in Chrome (159) a worker that computes goes on for
 * two more seconds.
 */
export class Pause {
	/** `flag`: 1 during a pause. Without memory that threads share there's none, and so no pause. */
	constructor(private readonly flag?: Int32Array) {}

	get on(): boolean {
		return !!this.flag && Atomics.load(this.flag, 0) === 1;
	}

	/** Comes back when it's over. Meanwhile the worker can be ended at once, unlike one that blocks. */
	async over(): Promise<void> {
		while (this.on) await new Promise((done) => setTimeout(done, 50));
	}

	/** From now on, every pause sets this byte to 1, even while this worker computes. Another one does that (pause.worker.ts). */
	mark(byte: Uint8Array | undefined): void {
		if (!this.flag || !byte) return;
		const worker = new Worker(new URL('./pause.worker.ts', import.meta.url), { type: 'module' });
		// Without it, the work only takes longer to pause.
		worker.onerror = (event) => event.preventDefault();
		worker.postMessage([this.flag, byte] satisfies Marks);
	}
}

export type Marks = [flag: Int32Array, byte: Uint8Array];

/** Never comes back. Between two pauses it sleeps. */
export function markPauses(...[flag, byte]: Marks): never {
	for (;;) {
		Atomics.wait(flag, 0, 0);
		Atomics.store(byte, 0, 1);
		Atomics.wait(flag, 0, 1);
	}
}
