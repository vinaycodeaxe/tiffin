import type { ConnectionInfo } from './offline.js';

/**
 * Whether to download what a tool needs next before somebody needs it. Not with Data Saver on, and not on a slow
 * connection, where it would be in the way. Safari and Firefox don't say how fast theirs is, but how long the page
 * itself took does (`loaded`, in ms).
 */
export function roomAhead(connection: ConnectionInfo | undefined, loaded: number): boolean {
	if (!connection) return loaded > 0 && loaded < 2000;
	const { saveData, effectiveType, downlink = 0 } = connection;
	return !saveData && effectiveType === '4g' && downlink >= 2;
}

/**
 * Loads the code that a tool needs after its first screen, once the page is there and has nothing else to do. Where there's
 * no room for that, or if it fails, it loads when it's needed. Returns a way to call it off.
 */
export function loadAhead(load: () => Promise<unknown>): () => void {
	const off = new AbortController();
	const go = () => {
		const { connection } = navigator as Navigator & { connection?: ConnectionInfo };
		const [page] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
		if (!off.signal.aborted && roomAhead(connection, page?.loadEventEnd ?? 0))
			void load().catch(() => {});
	};
	const soon = () => {
		if ('requestIdleCallback' in globalThis) requestIdleCallback(go, { timeout: 5000 });
		else setTimeout(go, 1000);
	};
	if (document.readyState === 'complete') soon();
	else addEventListener('load', soon, { once: true, signal: off.signal });
	return () => off.abort();
}
