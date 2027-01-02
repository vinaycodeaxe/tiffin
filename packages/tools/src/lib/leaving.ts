/** The page's side of pause.ts: tells its workers when to pause. */

/** A page that somebody refreshes or closes is still there for a moment. After so many milliseconds, it stays. */
const STAYS = 4000;

/** For the workers. 1 from the moment when the page begins to go until it's clear that it stays. */
export const pausing = globalThis.crossOriginIsolated ? new Int32Array(new SharedArrayBuffer(4)) : undefined;

/** Runs that take seconds. Each stops in the middle when its byte is 1 (ort-direct.ts). */
const runs = new Set<Uint8Array>();

/** `stop`: what a worker has said about its runs. The returned function forgets it again. */
export function stopOnLeave(stop: Uint8Array | undefined): () => void {
	if (stop) runs.add(stop);
	return () => void (stop && runs.delete(stop));
}

let waiting: ReturnType<typeof setTimeout> | undefined;
globalThis.addEventListener?.('beforeunload', () => {
	if (!pausing) return;
	Atomics.store(pausing, 0, 1);
	for (const stop of runs) Atomics.store(stop, 0, 1);
	// The browser can ask first. Until somebody has answered, timers stand still.
	clearTimeout(waiting);
	waiting = setTimeout(() => {
		waiting = setTimeout(() => Atomics.store(pausing, 0, 0), STAYS);
	});
});
