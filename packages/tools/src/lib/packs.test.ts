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

const { loadPackFile, PACK_CACHE, packFile, packFileUrl } = await import('./packs');

const assetUrl = (p: string) => `https://site.example/base${p}`;

function context(packsUrl?: string) {
	const progress = vi.fn();
	const notify: RunContext['progress'] = (fraction, message) =>
		progress(fraction, message && renderMessage(message));
	const ctx = { assetUrl, packsUrl, progress: notify, log: () => {}, signal: new AbortController().signal } as unknown as RunContext;
	return { ctx, progress };
}

function cachesStub() {
	const deleted: string[] = [];
	vi.stubGlobal('caches', {
		open: async (name: string) => ({
			delete: async (url: string) => {
				deleted.push(`${name} ${url}`);
				return true;
			}
		})
	});
	return deleted;
}

const bytes = (s: string) => new TextEncoder().encode(s);
const reply = (s: string) => new Response(bytes(s), { headers: { 'content-length': String(s.length) } });

afterEach(() => vi.unstubAllGlobals());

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

describe('loadPackFile', () => {
	it('downloads with progress and checks the pinned SHA-256', async () => {
		const fetch = vi.fn(async () => reply('abc'));
		vi.stubGlobal('fetch', fetch);
		const { ctx, progress } = context('https://packs.example/p/');
		expect(new TextDecoder().decode(await loadPackFile(ctx, '/models/big-v1/a.bin', 'Test', [0, 0.5]))).toBe('abc');
		expect(fetch).toHaveBeenCalledWith('https://packs.example/p/big-v1/a.bin', undefined);
		expect(progress).toHaveBeenLastCalledWith(0.5, 'Loading Test model 3 B / 3 B');
	});

	it('evicts a damaged cached copy and downloads it again once', async () => {
		const deleted = cachesStub();
		const fetch = vi.fn().mockResolvedValueOnce(reply('abd')).mockResolvedValueOnce(reply('abc'));
		vi.stubGlobal('fetch', fetch);
		const { ctx } = context();
		expect(new TextDecoder().decode(await loadPackFile(ctx, '/models/small.onnx', 'Test'))).toBe('abc');
		expect(deleted).toEqual([`${PACK_CACHE} https://site.example/base/models/small.onnx`]);
		expect(fetch).toHaveBeenLastCalledWith('https://site.example/base/models/small.onnx', { cache: 'reload' });
	});

	it('fails when the file stays wrong, or the size differs', async () => {
		cachesStub();
		vi.stubGlobal('fetch', vi.fn(async () => reply('abd')));
		await expect(loadPackFile(context().ctx, '/models/small.onnx', 'Test')).rejects.toThrow('The Test model failed its integrity check.');
		vi.stubGlobal('fetch', vi.fn(async () => reply('abcd')));
		await expect(loadPackFile(context().ctx, '/models/small.onnx', 'Test')).rejects.toThrow('integrity check');
	});

	it('explains a missing file or a network failure', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 404 })));
		await expect(loadPackFile(context().ctx, '/models/small.onnx', 'Test')).rejects.toThrow("The Test model isn't available");
		vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
		await expect(loadPackFile(context().ctx, '/models/small.onnx', 'Test')).rejects.toThrow("The Test model isn't available");
	});

	it('returns files that are not pinned without a check', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => reply('anything')));
		expect(new TextDecoder().decode(await loadPackFile(context().ctx, '/models/other.bin', 'Test'))).toBe('anything');
	});
});
