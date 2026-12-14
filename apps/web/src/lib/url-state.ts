/** Shareable tool state in the page's query string (e.g. `?amount=500000&rate=8.5`). Browser-only. */
import { goto } from '$app/navigation';

type Value = string | number | boolean | null | undefined;

/** The current query string (empty during prerendering). */
export function readQuery(): URLSearchParams {
	return new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
}

/** A finite number from the query, else `fallback`. */
export function queryNumber(q: URLSearchParams, key: string, fallback: number): number {
	const raw = q.get(key);
	if (raw === null || raw.trim() === '') return fallback;
	const n = Number(raw);
	return Number.isFinite(n) ? n : fallback;
}

/** One of `allowed`, else `fallback`. */
export function queryChoice<T extends string>(
	q: URLSearchParams,
	key: string,
	allowed: readonly T[],
	fallback: T
): T {
	const raw = q.get(key);
	return raw !== null && (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback;
}

let timer: ReturnType<typeof setTimeout> | undefined;
let pending: (() => void) | null = null;

/**
 * Mirror the inputs into the address bar without a navigation or history entry, so copying the URL
 * (or reloading) brings the same numbers back. Empty values are left out; the #fragment is kept.
 */
export function writeQuery(values: Record<string, Value>, delay = 250): void {
	if (typeof location === 'undefined') return;
	clearTimeout(timer);
	const path = location.pathname;
	pending = () => {
		pending = null;
		if (location.pathname !== path) return; // the user has moved on to another page
		const url = new URL(location.href);
		const q = new URLSearchParams();
		for (const [k, v] of Object.entries(values)) {
			if (
				v === undefined ||
				v === null ||
				v === '' ||
				v === false ||
				(typeof v === 'number' && !Number.isFinite(v))
			)
				continue;
			q.set(k, v === true ? '1' : String(v));
		}
		url.search = q.toString();
		// A shallow, replacing navigation: no history entry, no load functions, component state kept.
		if (url.href !== location.href)
			void goto(url, { shallow: true, replace: true, reset: false }).catch(() => {});
	};
	timer = setTimeout(() => pending?.(), delay);
}

/** Apply a pending write now (before copying the link). */
export function flushQuery(): void {
	clearTimeout(timer);
	pending?.();
}

/** Stop a pending write (e.g. when the tool page is left). */
export function cancelQueryWrite(): void {
	clearTimeout(timer);
	pending = null;
}
