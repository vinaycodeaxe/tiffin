// Tiffin service worker: offline app shell + on-demand engine/model cache.
// Updates wait for the user to click "Refresh" (no surprise reloads mid-task).
import { self } from '$app/service-worker';
import { assets, immutable, prerendered } from '$app/manifest';
import { version } from '$app/env';
import { HOST_FILES } from '../../security.config.js';
import {
	isPackPath,
	PACK_CACHE,
	pageKey,
	SHARE_CACHE,
	SHELL_PREFIX,
	sitePath
} from '../lib/cache-names';

/** securityHeaders(connectOrigins) from security.config.js, set at build time by vite.config.ts. */
declare const __SECURITY_HEADERS__: Record<string, string>;
/** PACKS_URL from site.config.js: where optional model packs download from ('' = this site's /models/). */
declare const __PACKS_URL__: string;

const SHELL = `${SHELL_PREFIX}${version}`;
/** Where this deployment lives: '/' at a domain root, or e.g. '/tiffin/' under a base path. */
const BASE = new URL('./', self.location.href).pathname;
/** A separate pack host (PACKS_URL on another site): its files are cached like this site's own packs. */
const PACK_HOST = /^https:\/\//.test(__PACKS_URL__.trim())
	? __PACKS_URL__.trim().replace(/\/?$/, '/')
	: null;

/** Site pathname for a build-manifest path, whether it's listed with or without the base path. */
function abs(p: string): string {
	if (p.startsWith(BASE)) return p;
	if (`${p}/` === BASE) return BASE;
	return BASE + p.replace(/^\/+/, '');
}

const hostFiles = new Set(HOST_FILES);

/** Big WebAssembly codecs are cached the first time a tool needs them (or via Settings → Offline). */
const lazyWasm = immutable.map((f) => abs(f.path)).filter((p) => p.endsWith('.wasm'));
const PRECACHE = [
	...immutable.map((f) => abs(f.path)).filter((p) => !p.endsWith('.wasm')),
	...prerendered.map((p) => pageKey(abs(p.path), BASE)),
	...assets
		.map((a) => abs(a.path))
		.filter((p) => {
			const path = sitePath(p, BASE) ?? p;
			// Licence texts and notices (/licenses/) are read online, not kept for offline use.
			return !isPackPath(path) && !hostFiles.has(path) && !path.startsWith('/licenses/');
		})
];

let uploads = 0;
// Same-origin only, so Vary (e.g. `Vary: Origin` on module scripts) must not cause offline misses.
const MATCH: CacheQueryOptions = { ignoreSearch: true, ignoreVary: true };

async function tell(message: Record<string, unknown>, target?: Client | null) {
	const targets = target ? [target] : await self.clients.matchAll({ includeUncontrolled: true });
	for (const c of targets) c.postMessage(message);
}

self.addEventListener('install', (event) => {
	event.waitUntil(caches.open(SHELL).then((c) => c.addAll([...new Set(PRECACHE)])));
});

self.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			for (const key of await caches.keys())
				if (key.startsWith(SHELL_PREFIX) && key !== SHELL) await caches.delete(key);
			await self.clients.claim();
		})()
	);
});

self.addEventListener('message', (event) => {
	const type = (event.data as { type?: string })?.type;
	const source = event.source as Client | null;
	if (type === 'skip-waiting') void self.skipWaiting();
	else if (type === 'ledger?') void tell({ type: 'ledger', uploads }, source);
	else if (type === 'offline-all') event.waitUntil(cacheAllWasm(source));
	else if (type === 'offline-status') event.waitUntil(status(source));
});

async function status(source: Client | null) {
	const cache = await caches.open(SHELL);
	let cached = 0;
	for (const p of lazyWasm) if (await cache.match(p, MATCH)) cached++;
	await tell(
		{
			type: 'offline-status',
			version,
			shell: PRECACHE.length,
			wasm: { cached, total: lazyWasm.length }
		},
		source
	);
}

async function cacheAllWasm(source: Client | null) {
	const cache = await caches.open(SHELL);
	let done = 0;
	for (const p of lazyWasm) {
		if (!(await cache.match(p, MATCH))) {
			try {
				await cache.add(p);
			} catch {
				/* reported via status */
			}
		}
		done++;
		await tell({ type: 'offline-progress', done, total: lazyWasm.length }, source);
	}
	await status(source);
}

self.addEventListener('fetch', (event) => {
	const req = event.request;
	const url = new URL(req.url);
	// Optional model packs from the declared pack host: cached for offline use (the app checks their SHA-256).
	if (PACK_HOST && req.method === 'GET' && req.url.startsWith(PACK_HOST)) {
		event.respondWith(packFirst(req));
		return;
	}
	// Other cross-origin requests are already blocked by the page's CSP before they reach here.
	if (url.origin !== self.location.origin) return;
	const path = sitePath(url.pathname, BASE);
	// The OS share sheet hands files to the app locally — not an upload.
	if (req.method === 'POST' && path === '/share') {
		event.respondWith(receiveShare(req));
		return;
	}
	if (req.method !== 'GET') {
		// Tiffin never sends data anywhere — count any attempt so the Privacy center can show it.
		uploads++;
		void tell({ type: 'ledger', uploads });
		return;
	}
	// Other sites can share this origin (e.g. project sites on one host): leave their files alone.
	if (path === null || path.startsWith('/_app/version.json')) return;
	const served = isPackPath(path) ? packFirst(req) : shellFirst(req, url, path);
	event.respondWith(req.mode === 'navigate' ? secured(served) : served);
});

/**
 * Fallback for hosts that can't send HTTP headers (e.g. GitHub Pages): pages served from here get the
 * security headers from security.config.js that the host didn't send, so from the second visit on they
 * run with the full CSP, frame protection, and referrer and permissions policies. Headers a host sent
 * are never changed, and production (Azure Static Web Apps) sends them all itself.
 * Cross-origin isolation (COOP/COEP) needs the host: a page that loaded before this worker took over
 * isn't isolated, and giving its workers isolation headers makes WebKit drop client-side navigations.
 */
const FALLBACK_HEADERS = Object.entries(__SECURITY_HEADERS__).filter(
	([k]) => !/^cross-origin-/i.test(k)
);

async function secured(pending: Promise<Response>): Promise<Response> {
	const res = await pending;
	if (res.type !== 'basic' && res.type !== 'default') return res;
	const missing = FALLBACK_HEADERS.filter(([k]) => !res.headers.has(k));
	if (!missing.length) return res;
	const headers = new Headers(res.headers);
	for (const [k, v] of missing) headers.set(k, v);
	return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

async function receiveShare(req: Request): Promise<Response> {
	try {
		const form = await req.formData();
		await caches.delete(SHARE_CACHE);
		const cache = await caches.open(SHARE_CACHE);
		let i = 0;
		for (const f of form.getAll('files')) {
			if (!(f instanceof File)) continue;
			await cache.put(
				`${BASE}__shared/${i++}`,
				new Response(f, {
					headers: {
						'Content-Type': f.type || 'application/octet-stream',
						'X-File-Name': encodeURIComponent(f.name)
					}
				})
			);
		}
	} catch {
		/* fall through to the page, which reports an empty share */
	}
	return Response.redirect(new URL('open?shared=1', self.location.href).href, 303);
}

async function packFirst(req: Request): Promise<Response> {
	const cache = await caches.open(PACK_CACHE);
	const hit = await cache.match(req, MATCH);
	if (hit) return hit;
	const res = await fetch(req);
	// A download from the declared pack host, for the Privacy center (pages can't see their workers' requests).
	if (PACK_HOST && req.url.startsWith(PACK_HOST))
		void tell({ type: 'ledger-pack', bytes: Number(res.headers.get('content-length')) || 0 });
	if (res.status === 200 && !req.headers.has('range'))
		void cache.put(req, res.clone()).catch(() => {});
	return res;
}

async function shellFirst(req: Request, url: URL, path: string): Promise<Response> {
	const cache = await caches.open(SHELL);
	const key = req.mode === 'navigate' ? pageKey(url.pathname, BASE) : req;
	const hit = await cache.match(key, MATCH);
	if (hit) return hit;
	try {
		const res = await fetch(req);
		// Hashed build files never change, so they're safe to keep (e.g. codecs fetched on first use).
		if (res.status === 200 && path.startsWith('/_app/immutable/'))
			void cache.put(req, res.clone()).catch(() => {});
		return res;
	} catch (e) {
		if (req.mode === 'navigate') {
			const home = await cache.match(BASE, MATCH);
			if (home) return home;
		}
		throw e;
	}
}
