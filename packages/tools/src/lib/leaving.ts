/** The page's side of pause.ts: tells its workers when to pause. */

/** A page that somebody refreshes or closes is still there for a moment. After so many milliseconds, it stays. */
const STAYS = 4000;

/** For the workers. 1 from the moment when the page begins to go until it's clear that it stays. */
export const pausing = globalThis.crossOriginIsolated ? new Int32Array(new SharedArrayBuffer(4)) : undefined;

function pause(on: 0 | 1) {
	Atomics.store(pausing!, 0, on);
	Atomics.notify(pausing!, 0);
}

let waiting: ReturnType<typeof setTimeout> | undefined;
globalThis.addEventListener?.('beforeunload', () => {
	if (!pausing) return;
	pause(1);
	// The browser can ask first. Until somebody has answered, timers stand still.
	clearTimeout(waiting);
	waiting = setTimeout(() => {
		waiting = setTimeout(pause, STAYS, 0);
	});
});
