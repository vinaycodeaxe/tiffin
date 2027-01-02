import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Pause } from '../src/lib/pause';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.resetModules();
});

/** A page that has loaded leaving.ts. */
async function page(isolated: boolean) {
	const window = new EventTarget();
	vi.stubGlobal('crossOriginIsolated', isolated);
	vi.stubGlobal('addEventListener', window.addEventListener.bind(window));
	return { ...(await import('../src/lib/leaving')), leave: () => window.dispatchEvent(new Event('beforeunload')) };
}

it('pauses all work as soon as the page begins to go, and lets it go on if the page stays', async () => {
	const { pausing, stopOnLeave, leave } = await page(true);
	const [run, done] = [new Uint8Array(1), new Uint8Array(1)];
	stopOnLeave(run);
	stopOnLeave(done)();
	const pause = new Pause(pausing);
	await pause.over();
	leave();
	expect([pause.on, run[0], done[0]]).toEqual([true, 1, 0]);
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

it('never pauses where threads can’t share memory', async () => {
	const { pausing, stopOnLeave, leave } = await page(false);
	stopOnLeave(undefined)();
	leave();
	await new Pause(pausing).over();
});
