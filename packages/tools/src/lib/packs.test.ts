import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderMessage, type RunContext } from '@tiffin/core';

// sha256("abc")
const ABC = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

vi.mock('../ai/packs.json', () => ({
	default: [
		{ id: 'big', optional: true, files: [{ path: '/models/big-v1/a.bin', bytes: 3, sha256: ABC }] },
		{ id: 'small', files: [{ path: '/models/small.onnx', bytes: 3, sha256: ABC }] },
		{
			id: 'hosted',
			onPackHost: 'models/hosted/0123abcd/',
			files: [
				{ path: '/models/org/hosted/config.json', bytes: 3, sha256: ABC },
				{ path: '/models/org/hosted/onnx/model.onnx', bytes: 3, sha256: ABC }
			]
		}
	]
}));

const { loadPackFiles, PACK_CACHE, packFile, packFileUrl } = await import('./packs');
const { ENGINE } = await import('./engine');

const assetUrl = (p: string) => `https://site.example/base${p}`;

function context(packsUrl?: string) {
	const progress = vi.fn();
	const notify: RunContext['progress'] = (fraction, message, stage) => progress(Math.round(fraction * 100) / 100, message && renderMessage(message), stage);
	const ctx = { assetUrl, packsUrl, progress: notify, log: () => {}, signal: new AbortController().signal } as unknown as RunContext;
	return { ctx, progress };
}

const bytes = (s: string) => new TextEncoder().encode(s);
const text = (files: Uint8Array[]) => files.map((file) => new TextDecoder().decode(file));

/** The cache that the service worker and Settings keep packs in. */
function kept(files: Record<string, string> = {}) {
	const cache = {
		put: async (url: string, res: Response) => void (files[url] = await res.text()),
		delete: async (url: string) => delete files[url]
	};
	vi.stubGlobal('caches', {
		open: async (name: string) => (name === PACK_CACHE ? cache : {}),
		match: async (url: string, { cacheName }: { cacheName: string }) => (cacheName === PACK_CACHE && url in files ? new Response(files[url]) : undefined)
	});
	return files;
}

/** Answers with these, one after another; an Error is a connection that fails. */
function host(...answers: (string | number | Error)[]) {
	const fetch = vi.fn(async (_url: string, _init?: RequestInit) => {
		const answer = answers.length > 1 ? answers.shift()! : answers[0]!;
		if (answer instanceof Error) throw answer;
		return typeof answer === 'number' ? new Response('', { status: answer }) : new Response(bytes(answer));
	});
	vi.stubGlobal('fetch', fetch);
	return fetch;
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('packFileUrl', () => {
	it('downloads optional packs from PACKS_URL and the rest from the site', () => {
		expect(packFileUrl({ assetUrl, packsUrl: 'https://packs.example/p/' }, '/models/big-v1/a.bin')).toBe('https://packs.example/p/big-v1/a.bin');
		expect(packFileUrl({ assetUrl, packsUrl: 'https://packs.example/p' }, '/models/big-v1/a.bin')).toBe('https://packs.example/p/big-v1/a.bin');
		expect(packFileUrl({ assetUrl }, '/models/big-v1/a.bin')).toBe('https://site.example/base/models/big-v1/a.bin');
		expect(packFileUrl({ assetUrl, packsUrl: 'https://packs.example/p/' }, '/models/small.onnx')).toBe('https://site.example/base/models/small.onnx');
		expect(packFileUrl({ assetUrl, packsUrl: 'https://packs.example/p/' }, '/vendor/x.js')).toBe('https://site.example/base/vendor/x.js');
		expect(packFile('/models/big-v1/a.bin')).toMatchObject({ pack: 'big', optional: true, bytes: 3 });
		expect(packFile('/models/nope.bin')).toBeUndefined();
	});

	it('downloads packs with an onPackHost folder from it, keeping their paths within the pack', () => {
		const packs = { assetUrl, packsUrl: 'https://packs.example/p/' };
		expect(packFileUrl(packs, '/models/org/hosted/config.json')).toBe('https://packs.example/p/models/hosted/0123abcd/config.json');
		expect(packFileUrl(packs, '/models/org/hosted/onnx/model.onnx')).toBe('https://packs.example/p/models/hosted/0123abcd/onnx/model.onnx');
		// Without a pack host, the site serves them like any other file.
		expect(packFileUrl({ assetUrl }, '/models/org/hosted/onnx/model.onnx')).toBe('https://site.example/base/models/org/hosted/onnx/model.onnx');
		expect(packFile('/models/org/hosted/onnx/model.onnx')).toMatchObject({ pack: 'hosted', optional: false, onPackHost: 'models/hosted/0123abcd/onnx/model.onnx' });
	});
});

describe('loadPackFiles', () => {
	const small = '/models/small.onnx';
	const url = `https://site.example/base${small}`;

	it('downloads what isn’t there yet, with one progress over all of it, and then the work starts at 0', async () => {
		let now = 0;
		vi.spyOn(performance, 'now').mockImplementation(() => (now += 500));
		kept({ [url]: 'abc' });
		const fetch = host('abc');
		const { ctx, progress } = context('https://packs.example/p/');
		expect(text(await loadPackFiles(ctx, 'Getting it', [small, '/models/big-v1/a.bin', ENGINE.path]))).toEqual(['abc', 'abc', 'abc']);
		expect(fetch.mock.calls.map(([asked]) => asked)).toEqual(['https://packs.example/p/big-v1/a.bin', `https://site.example/base${ENGINE.path}`]);
		expect(progress.mock.calls).toEqual([
			[expect.any(Number), 'Getting it · 1 of 4 MB', 'prepare'],
			[expect.any(Number), 'Getting it · 1 of 4 MB', 'prepare'],
			[0, undefined, undefined]
		]);
	});

	it('says nothing about a download when everything is on the device', async () => {
		kept({ [url]: 'abc' });
		const fetch = host(404);
		const { ctx, progress } = context();
		expect(text(await loadPackFiles(ctx, 'Getting it', [small]))).toEqual(['abc']);
		expect(fetch).not.toHaveBeenCalled();
		expect(progress).not.toHaveBeenCalled();
	});

	it('downloads a damaged copy again, once', async () => {
		const files = kept({ [url]: 'abd' });
		const fetch = host('abd', 'abc');
		expect(text(await loadPackFiles(context().ctx, 'Getting it', [small]))).toEqual(['abc']);
		expect(files).toEqual({});
		expect(fetch.mock.calls.map(([, init]) => init?.cache)).toEqual([undefined, 'reload']);
		host('abcd');
		await expect(loadPackFiles(context().ctx, 'Getting it', [small])).rejects.toMatchObject({ hint: expect.stringMatching(/^The download was damaged/) });
	});

	it('says in plain words what to do when a file is missing or the connection is bad', async () => {
		vi.useFakeTimers();
		host(404);
		await expect(loadPackFiles(context().ctx, 'Getting it', [small])).rejects.toMatchObject({ message: 'This tool couldn’t download what it needs.', hint: 'Please try again later.', cause: { status: 404 } });
		const fetch = host(new TypeError('Failed to fetch'));
		const result = loadPackFiles(context().ctx, 'Getting it', [small]).catch((error: unknown) => error);
		await vi.runAllTimersAsync();
		expect(await result).toMatchObject({ hint: expect.stringMatching(/^Check your connection/), cause: { message: 'Failed to fetch' } });
		expect(fetch).toHaveBeenCalledTimes(5);
		vi.stubGlobal('navigator', { onLine: false });
		await expect(loadPackFiles(context().ctx, 'Getting it', [small])).rejects.toMatchObject({ hint: expect.stringMatching(/^Connect once/) });
		vi.useRealTimers();
	});

	it('returns files that are not pinned without a check', async () => {
		host('anything');
		expect(text(await loadPackFiles(context().ctx, 'Getting it', ['/models/other.bin']))).toEqual(['anything']);
	});
});
