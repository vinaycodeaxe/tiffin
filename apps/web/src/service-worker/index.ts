// Tiffin service worker. A first visit stays small: it saves only what the site needs to start and navigate
// offline (every page, its data and the code pages load), listed in /_app/offline.json by
// scripts/write-offline.mjs. A tool's own code, workers and WebAssembly are saved the first time it's used,
// or all at once by request in Settings. Updates wait for the user to click "Refresh" (no surprise reloads
// mid-task).
import { self } from '$app/service-worker';
import { version } from '$app/env';
import { AZURE_PACKS, CACHE_REVALIDATE, R2_PACKS } from '../../security.config.js';
import {
	CODE_CACHE,
	isLanguagePath,
	isPackPath,
	PACK_CACHE,
	pageKey,
	SHARE_CACHE,
	SHELL_PREFIX,
	isVersionedData,
	sitePath,
	unversionedData
} from '../lib/cache-names';
import { putCopy, type CopyOrder } from '../lib/storage/copies';
import { removeTab } from '../lib/storage/work-folder';

/** securityHeaders(connectOrigins) from security.config.js, set at build time by vite.config.ts. */
declare const __SECURITY_HEADERS__: Record<string, string>;
/** PACKS_URL from site.config.js: where model and Office packs download from ('' = this site's /models/). */
declare const __PACKS_URL__: string;
/** This build's vendored folders, /vendor/<package>-<content hash>/, and their manifest (vendor.config.js). */
declare const __VENDOR__: { dirs: Record<string, string>; manifest: string };

const SHELL = `${SHELL_PREFIX}${version}`;
/** Where this deployment lives: '/' at a domain root, or e.g. '/tiffin/' under a base path. */
const BASE = new URL('./', self.location.href).pathname;
/** A separate pack host (PACKS_URL on another site): its files are cached like this site's own packs. */
const PACK_HOST = /^https:\/\//.test(__PACKS_URL__.trim())
	? __PACKS_URL__.trim().replace(/\/?$/, '/')
	: null;

/** Site pathname for a build path ('/tools' → '/tiffin/tools' under a base path). */
function abs(p: string): string {
	if (p.startsWith(BASE)) return p;
	if (`${p}/` === BASE) return BASE;
	return BASE + p.replace(/^\/+/, '');
}

/** /_app/offline.json: see scripts/write-offline.mjs. */
interface OfflineList {
	version: string;
	/** One gzip download, in the same order as paths: pages (by URL) and their __data.json. */
	pack: { path: string; integrity: string; paths: string[] };
	/** The build files pages load and small static files. */
	install: string[];
	/** Translation packs are cached on selection, never by the offline-all action. */
	languages: string[];
	/** Every other build file: [path, bytes, bytes to download]. Saved when used, or on request. */
	tools: [string, number, number][];
}
const LIST = abs('/_app/offline.json');
const isCode = (p: string) => p.startsWith('/_app/immutable/') && !isVersionedData(p);

let uploads = 0;
// Same-origin only, so Vary (e.g. `Vary: Origin` on module scripts) must not cause offline misses.
const MATCH: CacheQueryOptions = { ignoreSearch: true, ignoreVary: true };

async function tell(message: Record<string, unknown>, target?: Client | null) {
	const targets = target ? [target] : await self.clients.matchAll({ includeUncontrolled: true });
	for (const c of targets) c.postMessage(message);
}

/** This version's list, kept with its pages: the worker can be stopped and restarted at any time. */
async function offlineList(): Promise<OfflineList | null> {
	const hit = await (await caches.open(SHELL)).match(LIST);
	return hit ? ((await hit.json()) as OfflineList) : null;
}

/** Pathnames of the build files saved so far. */
async function savedCode(): Promise<Set<string>> {
	const code = await caches.open(CODE_CACHE);
	return new Set((await code.keys()).map((r) => new URL(r.url).pathname));
}

/** Runs `task` for each item, `limit` at a time. */
async function each<T>(items: T[], limit: number, task: (item: T, index: number) => Promise<void>) {
	let next = 0;
	const run = async () => {
		while (next < items.length) {
			const i = next++;
			await task(items[i], i);
		}
	};
	await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
}

self.addEventListener('install', (event) => {
	event.waitUntil(install());
});

async function install() {
	const res = await fetch(`${LIST}?v=${encodeURIComponent(version)}`, { cache: 'no-store' });
	if (!res.ok) throw new Error(`${LIST}: HTTP ${res.status}`);
	const list = (await res.clone().json()) as OfflineList;
	// The site was deployed again after this worker was fetched: the next worker installs instead.
	if (list.version !== version) throw new Error(`${LIST} is for version ${list.version}`);
	const [shell, code] = await Promise.all([caches.open(SHELL), caches.open(CODE_CACHE)]);
	await keepEarlierCode(list, code);
	// Build files are named by their content, so the ones already saved (by an earlier version, or when a
	// tool used them) aren't downloaded again. Pages and their data change with every version.
	const saved = await savedCode();
	const files = list.install.filter(isCode).map(abs);
	await code.addAll(
		files.filter((f) => !saved.has(f)).map((f) => new Request(f, { cache: 'force-cache' }))
	);
	await Promise.all([
		shell.addAll(list.install.filter((p) => !isCode(p)).map((p) => fresh(abs(p)))),
		savePages(shell, list.pack)
	]);
	await shell.put(LIST, res);
}

/** Keep the pack's HTML as it is (its inline scripts are hashed) and data under their usual cache keys. */
async function savePages(shell: Cache, pack: OfflineList['pack']) {
	if (typeof DecompressionStream === 'undefined') {
		await shell.addAll(pack.paths.map((p) => fresh(pageKey(abs(p), BASE))));
		return;
	}
	const res = await fetch(abs(pack.path), {
		mode: 'same-origin',
		cache: 'force-cache',
		integrity: pack.integrity
	});
	if (!res.ok || !res.body) throw new Error(`${pack.path}: HTTP ${res.status}`);
	const stream = res.body.pipeThrough(new DecompressionStream('gzip'));
	const {
		version: build,
		markup,
		values,
		templates,
		slots
	} = (await new Response(stream).json()) as {
		version: string;
		markup: string[];
		values: string[];
		templates: number[][];
		slots: number[][];
	};
	if (
		build !== version ||
		templates?.length !== pack.paths.length ||
		slots?.length !== templates.length
	)
		throw new Error(`${pack.path} does not match the offline manifest`);
	// The host applies the same security headers to every file. Don't copy the pack's content headers,
	// validators or immutable caching rules, or invent cross-origin isolation on a headerless host.
	const headers = new Headers({ 'Cache-Control': CACHE_REVALIDATE });
	for (const name of Object.keys(__SECURITY_HEADERS__)) {
		const value = res.headers.get(name);
		if (value) headers.set(name, value);
	}
	await each(templates, 6, async (template, i) => {
		const path = pack.paths[i];
		const fields = slots[i];
		if (template.length !== fields.length + 1) throw new Error(`Invalid page template: ${path}`);
		let body = markup[template[0]];
		for (let j = 0; j < fields.length; j++) body += values[fields[j]] + markup[template[j + 1]];
		headers.set('Content-Type', path.endsWith('/__data.json') ? 'application/json' : 'text/html');
		await shell.put(pageKey(abs(path), BASE), new Response(body, { headers }));
	});
}

/** Moves build files this version still uses out of the caches of versions that kept them with their pages. */
async function keepEarlierCode(list: OfflineList, code: Cache) {
	const wanted = new Set(
		[...list.install.filter(isCode), ...list.languages, ...list.tools.map(([p]) => p)].map(abs)
	);
	const saved = await savedCode();
	for (const name of await caches.keys()) {
		if (!name.startsWith(SHELL_PREFIX) || name === SHELL) continue;
		const old = await caches.open(name);
		for (const req of await old.keys()) {
			const path = new URL(req.url).pathname;
			if (!wanted.has(path) || saved.has(path)) continue;
			const res = await old.match(req);
			if (res) await code.put(path, res);
			saved.add(path);
		}
	}
}

self.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			for (const key of await caches.keys())
				if (key.startsWith(SHELL_PREFIX) && key !== SHELL) await caches.delete(key);
			await prunePacks();
			// Build files no version in use needs any more.
			const list = await offlineList();
			if (list) {
				const used = new Set(
					[...list.install.filter(isCode), ...list.languages, ...list.tools.map(([p]) => p)].map(
						abs
					)
				);
				const code = await caches.open(CODE_CACHE);
				for (const req of await code.keys())
					if (!used.has(new URL(req.url).pathname)) await code.delete(req);
			}
			await self.clients.claim();
		})()
	);
});

/**
 * Drops pack files this build doesn't use: vendored files of other builds (each build's engines are in
 * folders named after their content) and, when there's a pack host, this site's copies of models, which
 * all come from the pack host then (packs.json gives every standard model an onPackHost folder).
 */
async function prunePacks() {
	const keep = new Set([...Object.values(__VENDOR__.dirs), __VENDOR__.manifest]);
	const packs = await caches.open(PACK_CACHE);
	const previous =
		PACK_HOST === R2_PACKS ? AZURE_PACKS : PACK_HOST === AZURE_PACKS ? R2_PACKS : null;
	for (const req of await packs.keys()) {
		if (previous && PACK_HOST && req.url.startsWith(previous)) {
			await movePack(packs, req, PACK_HOST + req.url.slice(previous.length));
			continue;
		}
		const url = new URL(req.url);
		if (url.origin !== self.location.origin) continue;
		const path = sitePath(url.pathname, BASE);
		const name = path?.startsWith('/vendor/') ? path.split('/')[2] : undefined;
		const stale =
			(name !== undefined && !keep.has(name)) ||
			(PACK_HOST !== null && !!path?.startsWith('/models/'));
		if (stale) await packs.delete(req);
	}
}

// Keep one copy across the host change, without fetching the old origin or adding it to CSP.
// Rewrap the decoded body so it doesn't carry the old response URL. The normal pin checks still apply.
async function movePack(cache: Cache, from: Request, to: string) {
	if (!(await cache.match(to, { ignoreVary: true }))) {
		const hit = await cache.match(from, { ignoreVary: true });
		if (hit?.status !== 200) return;
		const headers = new Headers(hit.headers);
		headers.delete('Vary');
		if (headers.has('Content-Encoding')) {
			headers.delete('Content-Encoding');
			headers.delete('Content-Length');
		}
		try {
			await cache.put(to, new Response(hit.body, { headers }));
		} catch (error) {
			if (!(error instanceof DOMException && error.name === 'QuotaExceededError')) throw error;
			console.warn('Not enough space to move a cached pack; keeping the original copy.');
			return;
		}
	}
	await cache.delete(from);
}

/**
 * A request that goes straight to the network, without the HTTP cache (see network()). Made from the URL:
 * WebKit keeps the cache mode of a request it copies, and after a reload that means revalidating.
 */
function fresh(req: Request | string): Request {
	if (typeof req === 'string') return new Request(req, { cache: 'no-store' });
	return new Request(req.url, {
		cache: 'no-store',
		credentials: req.credentials,
		redirect: req.redirect
	});
}

/**
 * The request this worker sends for a file of this site it doesn't have. Azure Static Web Apps answers a
 * revalidation with a bare 304, without any of the file's headers, and WebKit then fails the load: a worker
 * script for its missing COEP, a script fetched here with "Load failed". So nothing is revalidated from
 * here. Pages and worker scripts come straight from the network; other files named after their content
 * (build files, vendored engines) from the HTTP cache whenever it has them, as any copy of them is right;
 * everything else from the network.
 */
function network(req: Request, path: string | null): Request {
	if (path === null) return req;
	if (req.mode === 'navigate' || req.destination === 'worker' || req.destination === 'sharedworker')
		return fresh(req);
	// Named after their content, any copy is right: the host lets browsers keep them without revalidating.
	const named = path.startsWith('/_app/immutable/') || path.startsWith('/vendor/');
	return named ? req : fresh(req);
}

self.addEventListener('message', (event) => {
	const type = (event.data as { type?: string })?.type;
	const source = event.source as Client | null;
	if (type === 'skip-waiting') void self.skipWaiting();
	else if (type === 'ledger?') void tell({ type: 'ledger', uploads }, source);
	else if (type === 'offline-all') event.waitUntil(saveAllTools());
	else if (type === 'offline-status') event.waitUntil(status(source));
	else if (type === 'adopt') event.waitUntil(adopt());
	else if (type === 'copy') event.waitUntil(copy(event.data as CopyOrder, event.ports[0]));
	else if (type === 'left')
		event.waitUntil(tidyUp((event.data as { tab: string }).tab, source?.id));
});

const seconds = (n: number) => new Promise((done) => setTimeout(done, n * 1000));

/** Copies a file that a task needs after a refresh (lib/storage/kept-tasks.ts). The page takes the first answer. */
async function copy({ tab, name, blob }: CopyOrder, page: MessagePort) {
	// A private window says in a moment that it has no room. Otherwise the browser is at it, even if the page goes now.
	const begun = () => void seconds(0.25).then(() => page.postMessage(''));
	await putCopy(tab, name, blob, begun).then(
		() => page.postMessage(''),
		(error: unknown) => page.postMessage(String(error) || 'failed')
	);
}

/** The last time that each tab has left. */
const leaves = new Map<string, symbol>();

/**
 * A tab was closed or refreshed (lib/storage/work-files.ts). Nobody can tell which, so its files stay until it has had time
 * to come back.
 */
async function tidyUp(tab: string, page?: string) {
	const leave = Symbol();
	leaves.set(tab, leave);
	// Safari ends this worker 9 seconds after its last page. A page that comes back is there from the start.
	if (!/Chrome\/|Firefox\//.test(navigator.userAgent)) {
		await seconds(6);
		const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
		if (!pages.length) return void (await removeTab(tab));
	}
	// Firefox ends it after 59.
	await seconds(45);
	// Chrome does after 5 minutes. On a busy computer, the page that went can take a while until it's really gone.
	for (let tries = 0; tries < 12 && leaves.get(tab) === leave; tries++) {
		try {
			// Otherwise somebody has the tab's lock. If it isn't the page that went, the tab is back.
			if ((await removeTab(tab)) || !page || !(await self.clients.get(page))) return;
		} catch {
			// A worker of it still has a file open.
		}
		await seconds(15);
	}
}

// The message that a task is over (lib/run/bell.ts). A click on it brings its tab to the front, which opens the task.
self.addEventListener('notificationclick', (event) => {
	event.notification.close();
	event.waitUntil(bringBack((event.notification.data as { task?: string } | null)?.task));
});

async function bringBack(task: string | undefined) {
	const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
	const page = await new Promise<WindowClient | undefined>((found) => {
		// The tab that has it answers (TaskCenter.svelte).
		for (const page of pages) {
			const { port1, port2 } = new MessageChannel();
			port1.onmessage = () => found(page);
			page.postMessage({ type: 'open-task', task }, [port2]);
		}
		// One that's asleep can't. The first is the one used last, and browsers allow this only right after the click.
		setTimeout(() => found(pages[0]), 500);
	});
	await page?.focus();
}

/** How much of every tool is saved for offline use (Settings → Offline). */
async function status(target: Client | null) {
	const list = await offlineList();
	const saved = await savedCode();
	let cached = 0;
	let missing = 0;
	let bytes = 0;
	for (const [path, size, download] of list?.tools ?? []) {
		bytes += size;
		if (saved.has(abs(path))) cached++;
		else missing += download;
	}
	await tell(
		{
			type: 'offline-status',
			version,
			saving: !!saving,
			tools: list ? { cached, total: list.tools.length, missing, bytes } : null
		},
		target
	);
}

let saving: Promise<void> | null = null;

/** Saves every tool's files for offline use, telling open pages how far it got. */
function saveAllTools(): Promise<void> {
	saving ??= (async () => {
		let stale = false;
		try {
			const list = await offlineList();
			const saved = await savedCode();
			const missing = (list?.tools ?? []).filter(([path]) => !saved.has(abs(path)));
			const total = missing.reduce((n, [, , download]) => n + download, 0);
			const code = await caches.open(CODE_CACHE);
			let done = 0;
			await each(missing, 3, async ([path, , download]) => {
				try {
					const res = await fetch(abs(path), { cache: 'force-cache' });
					if (res.ok) await code.put(abs(path), res);
					else stale ||= res.status === 404;
				} catch {
					/* offline: what's missing shows in the status */
				}
				done += download;
				await tell({ type: 'offline-progress', done, total });
			});
		} finally {
			saving = null;
		}
		if (stale) void self.registration.update().catch(() => {});
		await status(null);
	})();
	return saving;
}

/**
 * On a first visit the page loads before this worker takes over, so the files it (and its workers) used
 * so far are only in the browser's HTTP cache: keep them too, without downloading anything.
 */
async function adopt() {
	const list = await offlineList();
	if (!list) return;
	const saved = await savedCode();
	const code = await caches.open(CODE_CACHE);
	const candidates = list.tools.map(([p]) => abs(p)).filter((p) => !saved.has(p));
	await each(candidates, 6, async (path) => {
		try {
			const res = await fetch(path, { cache: 'only-if-cached', mode: 'same-origin' });
			if (res.ok) await code.put(path, res);
		} catch {
			/* not in the HTTP cache */
		}
	});
}

self.addEventListener('fetch', (event) => {
	const req = event.request;
	const url = new URL(req.url);
	// Model packs from the declared pack host: cached for offline use (the app checks their SHA-256).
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
	// Language selections validate and store their own responses, even before this worker is active.
	if (path === null || path.startsWith('/_app/version.json') || isLanguagePath(path)) return;
	const served = isPackPath(path) ? packFirst(req) : shellFirst(req, url, path);
	event.respondWith(req.mode === 'navigate' ? secured(served) : served);
});

/**
 * Fallback for hosts that can't send HTTP headers (e.g. GitHub Pages): pages served from here get the
 * security headers from security.config.js that the host didn't send, so from the second visit on they
 * run with the full CSP, frame protection, and referrer and permissions policies. Headers a host sent
 * are never changed, and both production hosts send them all themselves.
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
	// Downloads that check and keep what they fetch themselves (the Office engine's chunks) ask for no
	// caching: a copy stored here as well would race their checked one.
	if (req.cache === 'no-store') {
		const res = await fetch(req);
		if (PACK_HOST && req.url.startsWith(PACK_HOST))
			void tell({ type: 'ledger-pack', bytes: Number(res.headers.get('content-length')) || 0 });
		return res;
	}
	const cache = await caches.open(PACK_CACHE);
	const hit = await cache.match(req, MATCH);
	if (hit) return hit;
	const url = new URL(req.url);
	const res = await fetch(
		network(req, url.origin === self.location.origin ? sitePath(url.pathname, BASE) : null)
	);
	// Vendored files gone from the server: the site was updated since this version loaded (see shellFirst()).
	if (res.status === 404 && req.url.startsWith(self.registration.scope))
		void self.registration.update().catch(() => {});
	// A download from the declared pack host, for the Privacy center (pages can't see their workers' requests).
	if (PACK_HOST && req.url.startsWith(PACK_HOST))
		void tell({ type: 'ledger-pack', bytes: Number(res.headers.get('content-length')) || 0 });
	if (res.status === 200 && !req.headers.has('range'))
		void cache.put(req, res.clone()).catch(() => {});
	return res;
}

async function shellFirst(req: Request, url: URL, path: string): Promise<Response> {
	const code = isCode(path);
	const cache = await caches.open(code ? CODE_CACHE : SHELL);
	// Pages ask for the data of their own version (lib/page-data.ts). Another version's comes from the network.
	const data = unversionedData(path, version);
	const key = data ? abs(data) : req.mode === 'navigate' ? pageKey(url.pathname, BASE) : req;
	const hit = await cache.match(key, MATCH);
	if (hit) return hit;
	try {
		const res = await fetch(network(req, path));
		// Build files never change, so a tool's code, workers and codecs are kept the first time it's used.
		if (code && res.status === 200) void cache.put(req, res.clone()).catch(() => {});
		// Gone from the server: the site was updated since this version loaded. Fetching the new worker
		// lets the page offer the update (its "Refresh" banner).
		if (code && res.status === 404) void self.registration.update().catch(() => {});
		return res;
	} catch (e) {
		if (req.mode === 'navigate') {
			const home = await caches.match(BASE, { ...MATCH, cacheName: SHELL });
			if (home) return home;
		}
		throw e;
	}
}
