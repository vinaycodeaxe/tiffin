import type { ClientInit, HandleClientError } from '@sveltejs/kit/hooks';
import { dev } from '$app/env';
import { navigating } from '$app/state';
import { language } from '#lib/i18n/messages.svelte.js';
import { isToolLocale } from '#lib/i18n/tool-pages.js';
import { usePageDataOfThisVersion } from '#lib/page-data.js';
import { tab } from '#lib/run/tab.svelte.js';
import { prefs } from '#lib/stores/prefs.svelte.js';
import { installTrustedTypes } from '#lib/trusted-types.js';

export const init: ClientInit = async () => {
	// Before any component touches a DOM sink, and before tasks go on in their workers.
	installTrustedTypes();
	if (!dev) usePageDataOfThisVersion();
	await Promise.all([translate(), bringBackTasks()]);
};

/** Leave the translated HTML visible until its matching pack is ready to hydrate. */
async function translate() {
	const root = document.documentElement;
	if (!isToolLocale(root.lang)) return;
	await prefs.selectLanguage(root.lang, false);
	// An uncached or invalid pack leaves the English controls and a retryable language picker.
	root.lang = language.current;
}

const seconds = (n: number) => new Promise<void>((done) => setTimeout(done, n * 1000));

/** Tasks from before a refresh are there when the page appears, or soon after that on a busy computer. */
async function bringBackTasks() {
	try {
		if (!sessionStorage.getItem('tiffin:tasks')) return;
	} catch {
		// Storage is blocked.
		return;
	}
	// The page works without them.
	const back = import('#lib/run/keep.js').then(({ bringBack }) => bringBack()).catch(() => {});
	tab.back = Promise.race([back, seconds(15)]);
	await Promise.race([back, seconds(3)]);
}

/** The page a URL shows: its path and query. */
const pageOf = (url: URL) => url.pathname + url.search;

/** Unexpected client errors are logged locally (never reported anywhere) and shown as a friendly message. */
export const handleError: HandleClientError = (input) => {
	if (input.kind !== 'unknown') return;
	// Only for the page on show or being opened: a link preloaded on hover whose page couldn't load (the
	// connection dropped, say) isn't an error yet. Following it loads the page again and reports it then.
	const opening = navigating.to?.url ?? new URL(location.href);
	if (pageOf(input.event.url) === pageOf(opening))
		console.error(`Tiffin: unexpected error at ${input.event.url.pathname}`, input.error);
	return { message: 'Something went wrong on this page. Please try again.' };
};
