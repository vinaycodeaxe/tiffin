import type { HandleClientError } from '@sveltejs/kit/hooks';
import { navigating } from '$app/state';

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
