import { describe, expect, it } from 'vitest';
import { pageKey, sitePath } from './cache-names';

describe('service worker paths under a base path', () => {
	it('strips the base, and rejects paths outside it', () => {
		expect(sitePath('/tiffin/models/u2netp.onnx', '/tiffin/')).toBe('/models/u2netp.onnx');
		expect(sitePath('/tiffin/', '/tiffin/')).toBe('/');
		expect(sitePath('/models/u2netp.onnx', '/')).toBe('/models/u2netp.onnx');
		expect(sitePath('/other-app/x.js', '/tiffin/')).toBeNull();
		expect(sitePath('/tiffin', '/tiffin/')).toBeNull();
	});

	it('keys pages without trailing slashes, except the site root', () => {
		expect(pageKey('/tiffin', '/tiffin/')).toBe('/tiffin/');
		expect(pageKey('/tiffin/', '/tiffin/')).toBe('/tiffin/');
		expect(pageKey('/tiffin/tools/', '/tiffin/')).toBe('/tiffin/tools');
		expect(pageKey('/', '/')).toBe('/');
		expect(pageKey('/tools/merge-pdf', '/')).toBe('/tools/merge-pdf');
	});
});

describe('pack cache', () => {
	it('is the same cache the tools verify and evict model files in', async () => {
		const { PACK_CACHE } = await import('./cache-names');
		const tools = await import('@tiffin/tools/lib/packs');
		expect(PACK_CACHE).toBe(tools.PACK_CACHE);
	});
});
