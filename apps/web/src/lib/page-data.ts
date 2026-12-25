import { version } from '$app/env';
import { sitePath, versionedData } from './cache-names';
import { assetUrl, link } from './paths';

/**
 * Has SvelteKit fetch the data of the pages it opens from this version's own copies. After a release, a
 * visitor keeps the previous version's service worker until they refresh, and it answers …/__data.json with
 * what it saved then. A page it doesn't have comes from the network, so it's a newer version, and couldn't
 * read that data. The worker doesn't know the copies either, so those come from the network too.
 */
export function usePageDataOfThisVersion(): void {
	const request = window.fetch.bind(window);
	window.fetch = (input, init) =>
		request(typeof input === 'string' ? (copyOf(input) ?? input) : input, init);
}

function copyOf(address: string): string | null {
	const url = new URL(address, location.href);
	const path = url.origin === location.origin ? sitePath(url.pathname, link('/')) : null;
	const copy = path && versionedData(path, version);
	return copy ? assetUrl(copy) : null;
}
