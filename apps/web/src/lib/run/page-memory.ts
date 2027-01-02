import { dev } from '$app/env';
import { preloadCode } from '$app/navigation';
import { match } from '$app/paths';
import { link } from '#lib/paths.js';

/** The data of pages, by its address. */
const kept = new Map<string, Promise<Response>>();
let keeps = false;

/**
 * Fetches the code and the data of a page to which somebody will come back. From then on, every page's data stays in memory,
 * as its code does anyway. While large tasks work, the browser's storage can take seconds to answer, and going back and forth
 * between tasks would wait for it each time.
 */
export function rememberPage(address: string): void {
	const code = async () => preloadCode((await match(address))!.id);
	void code().catch(() => {});
	const { pathname } = new URL(address, location.href);
	// Somebody's own recipe has no data.
	if (dev || pathname === link('/recipes/run')) return;
	keepData();
	void window.fetch(`${pathname}/__data.json`).catch(() => {});
}

/** SvelteKit asks for it with window.fetch(). */
function keepData() {
	if (keeps) return;
	keeps = true;
	const request = window.fetch.bind(window);
	window.fetch = (input, init) => {
		const url = typeof input === 'string' ? new URL(input, location.href) : undefined;
		return url?.pathname.endsWith('/__data.json')
			? answer(url.origin + url.pathname, () => request(input, init))
			: request(input, init);
	};
}

async function answer(address: string, ask: () => Promise<Response>): Promise<Response> {
	const coming = kept.get(address) ?? ask();
	kept.set(address, coming);
	try {
		const data = await coming;
		if (!data.ok) kept.delete(address);
		return data.clone();
	} catch (error) {
		kept.delete(address);
		throw error;
	}
}
