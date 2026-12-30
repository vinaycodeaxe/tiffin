import { messageDescription, renderMessage } from '@tiffin/core';
import { afterEach, expect, it, vi } from 'vitest';
import { downloadPack, MODEL_PACKS } from './packs';

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

it('says in plain words that a download couldn’t get through', async () => {
	vi.useFakeTimers();
	vi.stubGlobal('location', new URL('https://site.example/settings'));
	vi.stubGlobal('caches', { open: () => Promise.resolve({ match: () => Promise.resolve() }) });
	const fetch = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));
	vi.stubGlobal('fetch', fetch);
	const failure = downloadPack(MODEL_PACKS[0]!, () => {}).catch(messageDescription);
	await vi.runAllTimersAsync();
	expect(renderMessage((await failure)!)).toBe(
		'This tool couldn’t download what it needs. Check your connection and try again — it downloads once, then works offline.'
	);
	expect(fetch).toHaveBeenCalledTimes(5);
});
