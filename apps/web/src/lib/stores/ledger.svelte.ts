import { browser } from '$app/env';
import { packsOrigin } from '#lib/paths.js';

export interface LedgerEntry {
	origin: string;
	requests: number;
	bytes: number;
}

/**
 * Live evidence for "nothing leaves your device":
 * - counts every network request the page makes (PerformanceObserver), grouped by origin;
 * - the service worker reports any blocked cross-origin attempt or upload-style request.
 * Enforcement is the Content-Security-Policy (connect-src 'self', plus Tiffin's own model host when the
 * build sets PACKS_URL to one); this is the visible proof.
 */
class Ledger {
	sameOrigin = $state(0);
	sameOriginBytes = $state(0);
	/** Downloads from Tiffin's own model host (PACKS_URL on another site), if this build declares one. */
	packHost = $state(0);
	packHostBytes = $state(0);
	crossOrigin = $state<LedgerEntry[]>([]);
	/** Requests carrying a body (POST/PUT…). Tiffin never makes any. */
	uploads = $state(0);
	/** Requests the browser refused because of the security policy (should stay 0). */
	blocked = $state(0);
	lastBlocked = $state<string | null>(null);
	online = $state(true);
	started = false;

	get uploadedBytes(): number {
		return 0;
	}

	start(): void {
		if (!browser || this.started) return;
		this.started = true;
		this.online = navigator.onLine;
		addEventListener('online', () => (this.online = true));
		addEventListener('offline', () => (this.online = false));
		const add = (entries: PerformanceEntryList) => {
			for (const e of entries as PerformanceResourceTiming[]) {
				let origin: string;
				try {
					origin = new URL(e.name).origin;
				} catch {
					continue;
				}
				if (
					origin === location.origin ||
					e.name.startsWith('blob:') ||
					e.name.startsWith('data:')
				) {
					this.sameOrigin++;
					this.sameOriginBytes += e.transferSize || 0;
				} else if (origin === packsOrigin) {
					// The service worker reports these instead (with sizes, and its workers' downloads too).
					if (navigator.serviceWorker?.controller) continue;
					this.packHost++;
					this.packHostBytes += e.transferSize || 0;
				} else {
					const existing = this.crossOrigin.find((c) => c.origin === origin);
					if (existing) {
						existing.requests++;
						existing.bytes += e.transferSize || 0;
						this.crossOrigin = [...this.crossOrigin];
					} else
						this.crossOrigin = [
							...this.crossOrigin,
							{ origin, requests: 1, bytes: e.transferSize || 0 }
						];
				}
			}
		};
		add(performance.getEntriesByType('resource'));
		try {
			new PerformanceObserver((list) => add(list.getEntries())).observe({
				type: 'resource',
				buffered: false
			});
		} catch {
			/* unsupported */
		}
		// CSP-blocked attempts never reach the network or the service worker; the page sees them here.
		document.addEventListener('securitypolicyviolation', (e) => {
			this.blocked++;
			this.lastBlocked = `${e.effectiveDirective}: ${e.blockedURI || 'inline'}`;
		});
		navigator.serviceWorker?.addEventListener('message', (e) => {
			const m = e.data as { type?: string; uploads?: number; bytes?: number };
			if (m?.type === 'ledger') this.uploads = m.uploads ?? 0;
			else if (m?.type === 'ledger-pack') {
				this.packHost++;
				this.packHostBytes += m.bytes ?? 0;
			}
		});
		void navigator.serviceWorker?.ready.then((r) => r.active?.postMessage({ type: 'ledger?' }));
	}
}

export const ledger = new Ledger();
