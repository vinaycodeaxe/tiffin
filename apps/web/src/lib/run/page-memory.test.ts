import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('$app/env', () => ({ dev: false }));
vi.mock('$app/paths', () => ({
	resolve: (path: string) => path,
	match: (address: string) => Promise.resolve({ id: `/[route of ${address}]` })
}));
const code = vi.hoisted(() => vi.fn());
vi.mock('$app/navigation', () => ({ preloadCode: code }));

const answer = vi.fn<typeof fetch>();
const asked = () => answer.mock.calls.map(([address]) => address);
const get = async (address: string) => (await window.fetch(address)).text();

beforeEach(() => {
	vi.resetModules();
	answer
		.mockReset()
		.mockImplementation((address) => Promise.resolve(new Response(`what ${String(address)} says`)));
	vi.stubGlobal('location', new URL('https://tiffin.tools/tools/merge-pdf'));
	vi.stubGlobal('window', { fetch: answer });
	return () => vi.unstubAllGlobals();
});

it('has the code and the data of a task’s page before somebody comes back to it, and keeps every page’s from then on', async () => {
	const { rememberPage } = await import('./page-memory');
	for (const page of ['/hi/tools/merge-pdf', '/recipes/run?id=a', '/hi/tools/merge-pdf'])
		rememberPage(page);
	expect(asked()).toEqual(['/hi/tools/merge-pdf/__data.json']);
	await vi.waitFor(() => expect(code).toHaveBeenCalledWith('/[route of /recipes/run?id=a]'));

	const again = 'https://tiffin.tools/hi/tools/merge-pdf/__data.json?x-sveltekit-invalidated=01';
	const other = 'https://tiffin.tools/tools/__data.json?x-sveltekit-invalidated=01';
	for (let i = 0; i < 2; i++) {
		expect(await get(again)).toBe('what /hi/tools/merge-pdf/__data.json says');
		expect(await get(other)).toBe(`what ${other} says`);
	}
	expect(asked()).toEqual(['/hi/tools/merge-pdf/__data.json', other]);
	// Everything else comes as it is, each time.
	await get('/_app/version.json');
	await get('/_app/version.json');
	expect(asked().slice(2)).toEqual(['/_app/version.json', '/_app/version.json']);
});

it('asks again after a failure', async () => {
	const { rememberPage } = await import('./page-memory');
	answer.mockRejectedValueOnce(new TypeError('Failed to fetch'));
	rememberPage('/tools/merge-pdf');
	await expect(get('/tools/merge-pdf/__data.json')).rejects.toThrow('Failed to fetch');
	answer.mockResolvedValueOnce(new Response('gone', { status: 404 }));
	expect(await get('/tools/merge-pdf/__data.json')).toBe('gone');
	expect(await get('/tools/merge-pdf/__data.json')).toMatch(/^what/);
});
