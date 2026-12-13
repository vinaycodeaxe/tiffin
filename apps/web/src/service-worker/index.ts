// Tiffin service worker: offline app shell + on-demand engine/model cache.
// Updates wait for the user to click "Refresh" (no surprise reloads mid-task).
import { self } from '$app/service-worker';
import { assets, immutable, prerendered } from '$app/manifest';
import { version } from '$app/env';
import { isPackPath, PACK_CACHE, SHARE_CACHE, SHELL_PREFIX } from '../lib/cache-names';

const SHELL = `${SHELL_PREFIX}${version}`;
const abs = (p: string) => new URL(p, `${self.location.origin}/`).pathname;

/** Hosting config files that are never served to browsers. */
const HOST_FILES = new Set(['/_headers', '/_redirects', '/.assetsignore']);

/** Big WebAssembly codecs are cached the first time a tool needs them (or via Settings → Offline). */
const lazyWasm = immutable.map((f) => abs(f.path)).filter((p) => p.endsWith('.wasm'));
const PRECACHE = [
	...immutable.map((f) => abs(f.path)).filter((p) => !p.endsWith('.wasm')),
	...prerendered.map((p) => abs(p.path)),
	...assets.map((a) => abs(a.path)).filter((p) => !isPackPath(p) && !HOST_FILES.has(p))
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
	// Cross-origin requests are already blocked by the page's CSP before they reach here.
	if (url.origin !== self.location.origin) return;
	// The OS share sheet hands files to the app locally — not an upload.
	if (req.method === 'POST' && url.pathname === '/share') {
		event.respondWith(receiveShare(req));
		return;
	}
	if (req.method !== 'GET') {
		// Tiffin never sends data anywhere — count any attempt so the Privacy center can show it.
		uploads++;
		void tell({ type: 'ledger', uploads });
		return;
	}
	if (url.pathname.startsWith('/_app/version.json')) return;
	event.respondWith(isPackPath(url.pathname) ? packFirst(req) : shellFirst(req, url));
});

async function receiveShare(req: Request): Promise<Response> {
	try {
		const form = await req.formData();
		await caches.delete(SHARE_CACHE);
		const cache = await caches.open(SHARE_CACHE);
		let i = 0;
		for (const f of form.getAll('files')) {
			if (!(f instanceof File)) continue;
			await cache.put(
				`/__shared/${i++}`,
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
	return Response.redirect('/open?shared=1', 303);
}

async function packFirst(req: Request): Promise<Response> {
	const cache = await caches.open(PACK_CACHE);
	const hit = await cache.match(req, MATCH);
	if (hit) return hit;
	const res = await fetch(req);
	if (res.status === 200 && !req.headers.has('range'))
		void cache.put(req, res.clone()).catch(() => {});
	return res;
}

async function shellFirst(req: Request, url: URL): Promise<Response> {
	const cache = await caches.open(SHELL);
	const key = req.mode === 'navigate' ? url.pathname.replace(/\/+$/, '') || '/' : req;
	const hit = await cache.match(key, MATCH);
	if (hit) return hit;
	try {
		const res = await fetch(req);
		// Hashed build files never change, so they're safe to keep (e.g. codecs fetched on first use).
		if (res.status === 200 && url.pathname.startsWith('/_app/immutable/'))
			void cache.put(req, res.clone()).catch(() => {});
		return res;
	} catch (e) {
		if (req.mode === 'navigate') {
			const home = await cache.match('/', MATCH);
			if (home) return home;
		}
		throw e;
	}
}
