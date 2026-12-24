import { messageDescription, ToolError, type UiMessage } from '@tiffin/core';

/** What the Network Information API says about the connection (Chromium only; Safari and Firefox lack it). */
export interface ConnectionInfo {
	saveData?: boolean;
	effectiveType?: string;
	/** Only on Android and ChromeOS; desktop browsers leave it out. */
	type?: string;
}

/** The offline preferences that decide whether tools download in the background. */
export interface OfflinePrefs {
	/** The user chose the combined download in Settings: keep the tool code up to date. */
	all: boolean;
	/** Download every tool in the background on a fast connection that isn't mobile data. */
	auto: boolean;
}

/**
 * Whether to download every tool's files in the background now. Never with Data Saver on. Otherwise only
 * if the user asked for every tool, or allows it automatically, this isn't their first visit and the
 * connection is fast and not mobile data. A first visit stays small for everyone, which also keeps the
 * site within its hosting bandwidth. Where the browser doesn't say (Safari, Firefox, or an unknown
 * connection type), it assumes the connection might be metered and waits for the user to ask in Settings.
 */
export function shouldSaveAllTools(
	c: ConnectionInfo | undefined,
	prefs: OfflinePrefs,
	firstVisit: boolean
): boolean {
	if (c?.saveData) return false;
	if (prefs.all) return true;
	if (!prefs.auto || firstVisit || !c) return false;
	return c.effectiveType === '4g' && (c.type === 'wifi' || c.type === 'ethernet');
}

/** Errors browsers report when code or a file can't be fetched (offline, or gone after an update). */
const LOAD_FAILURE =
	/dynamically imported module|Importing a module script failed|Failed to fetch|Load failed|NetworkError/i;

export const isLoadFailure = (message: string | undefined): boolean =>
	LOAD_FAILURE.test(message ?? '');

/** The error to show when a tool's code or files couldn't load. */
export function loadFailure(online = navigator.onLine): ToolError {
	return online
		? new ToolError(
				"This tool couldn't load.",
				'Tiffin may have been updated since this page opened: refresh the page and try again.'
			)
		: new ToolError(
				"This tool isn't saved for offline use yet.",
				'Use this tool once online, or download its code and packs in Settings → Offline.'
			);
}

/**
 * What to tell the visitor when a part of a tool that loads after the page, with `import()`, couldn't.
 * `other` is for errors that aren't about loading, where their own message wouldn't help.
 */
export function loadError(error: unknown, other = messageDescription(error)): UiMessage {
	return isLoadFailure(String(error)) ? loadFailure().description : other;
}

type Connection = Navigator & { connection?: ConnectionInfo };

/**
 * Background upkeep once the service worker is active. A page that loaded before the worker took over (a
 * first visit) asks it to keep what the browser already downloaded, now and whenever the page is hidden.
 * Then, if shouldSaveAllTools() allows it, it asks for every tool once the page has been quiet a while.
 */
export function offlineUpkeep(
	worker: ServiceWorker,
	opts: { uncontrolled: boolean; prefs: () => OfflinePrefs }
): void {
	if (opts.uncontrolled) {
		worker.postMessage({ type: 'adopt' });
		addEventListener('visibilitychange', () => {
			if (document.visibilityState === 'hidden') worker.postMessage({ type: 'adopt' });
		});
	}
	const allowed = () =>
		navigator.onLine &&
		shouldSaveAllTools((navigator as Connection).connection, opts.prefs(), opts.uncontrolled);
	if (!allowed()) return;
	setTimeout(() => {
		// Preferences or the network can change while waiting for idle time.
		const go = () => {
			if (allowed()) worker.postMessage({ type: 'offline-all' });
		};
		if ('requestIdleCallback' in globalThis) requestIdleCallback(go, { timeout: 5000 });
		else go();
	}, 5000);
}
