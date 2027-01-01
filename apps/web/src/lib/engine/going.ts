import { engineOf, explainError } from '@tiffin/core';
import { loadFailure } from '#lib/offline.js';

/** A page that somebody refreshes or closes can still be there for so many milliseconds. */
const GOING = 10_000;
/** iPhones don't say that a page begins to go. There, what looks like it waits so long. */
const PERHAPS = 3000;

let going = -Infinity;
globalThis.addEventListener?.('beforeunload', () => void (going = performance.now()), {
	capture: true
});

/** Something couldn't be read or loaded to the end. */
const cutOff = (error: unknown) =>
	/NotReadableError/.test(explainError(error).technical ?? '') ||
	(error as Error | undefined)?.message === loadFailure(true).message;

/**
 * Throws the error of a job once it's sure that the page doesn't just go. As soon as that begins, Safari stops all reading
 * and loading, though the page is there for a moment longer. That's no failure: after a refresh, the task goes on.
 */
export async function onceSure(error: unknown): Promise<never> {
	const perhaps = engineOf() === 'webkit' && cutOff(error) ? PERHAPS : 0;
	const wait = Math.max(going + GOING - performance.now(), perhaps);
	if (wait > 0) await new Promise((done) => setTimeout(done, wait));
	throw error;
}
