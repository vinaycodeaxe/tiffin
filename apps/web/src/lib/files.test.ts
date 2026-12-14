import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/engine/executor.js', () => ({ executor: {} }));
vi.mock('#lib/catalogue.js', () => ({ catalogue: () => Promise.resolve([]) }));
vi.mock('#lib/stores/toasts.svelte.js', () => ({ toasts: {} }));

const { RELEASE_DELAY, releaseMedia } = await import('./files');

describe('releasing media', () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it('empties the element at once and revokes its URL once WebKit has stopped reading it', () => {
		vi.useFakeTimers();
		const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
		const calls: string[] = [];
		const el = {
			pause: () => calls.push('pause'),
			removeAttribute: (name: string) => calls.push(`remove ${name}`),
			load: () => calls.push('load')
		} as unknown as HTMLMediaElement;
		releaseMedia(el, 'blob:clip');
		expect(calls).toEqual(['pause', 'remove src', 'load']);
		expect(revoke).not.toHaveBeenCalled();
		vi.advanceTimersByTime(RELEASE_DELAY);
		expect(revoke).toHaveBeenCalledWith('blob:clip');
	});

	it('still revokes when the element is already gone', () => {
		vi.useFakeTimers();
		const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
		releaseMedia(null, 'blob:clip');
		vi.advanceTimersByTime(RELEASE_DELAY);
		expect(revoke).toHaveBeenCalledOnce();
	});
});
