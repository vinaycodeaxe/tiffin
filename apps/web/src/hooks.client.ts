import type { HandleClientError } from '@sveltejs/kit/hooks';

/** Unexpected client errors are logged locally (never reported anywhere) and shown as a friendly message. */
export const handleError: HandleClientError = (input) => {
	if (input.kind !== 'unknown') return;
	console.error(`Tiffin: unexpected error at ${input.event.url.pathname}`, input.error);
	return { message: 'Something went wrong on this page. Please try again.' };
};
