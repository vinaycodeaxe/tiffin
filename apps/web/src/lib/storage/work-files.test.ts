import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { eraseWork } from './work-files';

vi.mock('./copies.js', () => ({ eraseCopies: () => Promise.resolve() }));

/** The private storage, with a file that a worker holds for so many milliseconds. */
function storage(held: number) {
	const until = Date.now() + held;
	let there = true;
	const removeEntry = () => {
		if (!there) return Promise.reject(new DOMException('', 'NotFoundError'));
		if (Date.now() < until)
			return Promise.reject(new DOMException('', 'NoModificationAllowedError'));
		there = false;
		return Promise.resolve();
	};
	vi.stubGlobal('navigator', { storage: { getDirectory: () => Promise.resolve({ removeEntry }) } });
	return () => there;
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

it('erases files that a stopped worker lets go of a moment later, and no others', async () => {
	const soon = storage(1000);
	const erased = eraseWork();
	await vi.advanceTimersByTimeAsync(3000);
	await erased;
	expect(soon()).toBe(false);
	// Nothing is left to erase.
	await eraseWork();

	const never = storage(Infinity);
	const failed = expect(eraseWork()).rejects.toMatchObject({ name: 'NoModificationAllowedError' });
	await vi.advanceTimersByTimeAsync(3000);
	await failed;
	expect(never()).toBe(true);
});
