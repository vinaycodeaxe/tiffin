import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const navigating = vi.hoisted(() => ({ to: null as { url: URL } | null }));
vi.mock('$app/state', () => ({ navigating }));
const { handleError } = await import('./hooks.client');

const site = 'https://tiffin.tools';
const friendly = { message: 'Something went wrong on this page. Please try again.' };

/** The hook, as SvelteKit calls it when a page at `path` fails to load. */
const fail = (path: string) =>
	handleError({
		error: new TypeError('Failed to fetch dynamically imported module'),
		event: { url: new URL(path, site), params: {}, route: { id: null } },
		status: 500,
		message: 'Internal Error',
		kind: 'unknown'
	} as Parameters<typeof handleError>[0]);

describe('handleError', () => {
	let logged: ReturnType<typeof vi.spyOn>;
	beforeEach(() => {
		logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		vi.stubGlobal('location', new URL('/tools/compress-image', site));
		navigating.to = null;
	});
	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it('reports a page that fails while it opens', () => {
		navigating.to = { url: new URL('/recipes/privacy-clean-photos', site) };
		expect(fail('/recipes/privacy-clean-photos')).toEqual(friendly);
		expect(logged).toHaveBeenCalledExactlyOnceWith(
			'Tiffin: unexpected error at /recipes/privacy-clean-photos',
			expect.any(TypeError)
		);
	});

	it('reports the page on show (its first load, or reloading its data)', () => {
		expect(fail('/tools/compress-image')).toEqual(friendly);
		expect(logged).toHaveBeenCalledOnce();
	});

	it("doesn't report a page preloaded from a link that wasn't followed", () => {
		expect(fail('/recipes/privacy-clean-photos')).toEqual(friendly);
		navigating.to = { url: new URL('/tools/merge-pdf', site) };
		expect(fail('/recipes/privacy-clean-photos')).toEqual(friendly);
		expect(fail('/tools/compress-image?from=palette')).toEqual(friendly);
		expect(logged).not.toHaveBeenCalled();
	});
});
