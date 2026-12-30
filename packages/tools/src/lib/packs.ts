import { phrase, ToolError, uiLabel, type RunContext, type UiMessage } from '@tiffin/core';
import manifest from '../ai/packs.json' with { type: 'json' };
import { download, HttpError } from './download';
import { ENGINE } from './engine';
import { throwIfAborted } from './util';

/**
 * Model packs: where their files download from and how they're checked.
 *
 * Paths stay root-style and site-relative ('/models/kokoro-82m-v1.0/model_quantized.onnx'). When the build
 * sets PACKS_URL (ctx.packsUrl), the pack host serves:
 * - packs with an `onPackHost` folder in packs.json ('models/u2netp/cae8f038/'): each file at that folder
 *   plus its path within the pack's own folder (the folder its files share). The folder is named after the
 *   files' content (packFolderHash()), so a changed model gets a new one and the host can cache for good;
 * - packs marked `optional` without one: the same layout as the site, without the '/models/' prefix.
 * Everything else, and everything when PACKS_URL is unset, comes from the site itself (ctx.assetUrl).
 * Every pinned file is checked against its size and SHA-256 before use, wherever it came from.
 */

/** The Cache Storage name for packs; must equal PACK_CACHE in apps/web/src/lib/cache-names.ts. */
export const PACK_CACHE = 'tiffin-packs-v1';

export interface PackFileInfo {
	path: string;
	bytes: number;
	/** Lowercase hex; empty while a file isn't pinned yet. */
	sha256: string;
	pack: string;
	optional: boolean;
	/** Its path on the pack host, relative to PACKS_URL, when its pack has an `onPackHost` folder. */
	onPackHost?: string;
}

interface ManifestPack {
	id: string;
	optional?: boolean;
	onPackHost?: string;
	files: { path: string; bytes: number; sha256: string }[];
}

/** The folder a pack's files share: '/models/onnx-community/whisper-tiny/', or '/models/' for one file. */
export function packFolder(paths: string[]): string {
	let folder = paths[0]!.slice(0, paths[0]!.lastIndexOf('/') + 1);
	for (const p of paths) while (!p.startsWith(folder)) folder = folder.slice(0, folder.slice(0, -1).lastIndexOf('/') + 1);
	return folder;
}

/**
 * What a pack's `onPackHost` folder is named after: the first 8 hex digits of the SHA-256 of its listing, a
 * line '<path within the pack> <sha256>' per file in path order.
 */
export function packListing(files: { path: string; sha256: string }[]): string {
	const folder = packFolder(files.map((f) => f.path));
	return files
		.map((f) => [f.path.slice(folder.length), f.sha256] as const)
		.sort(([a], [b]) => (a < b ? -1 : 1))
		.map(([path, sha]) => `${path} ${sha}\n`)
		.join('');
}

const FILES = new Map<string, PackFileInfo>();
for (const p of manifest as ManifestPack[]) {
	const folder = packFolder(p.files.map((f) => f.path));
	for (const f of p.files)
		FILES.set(f.path, {
			path: f.path,
			bytes: f.bytes,
			sha256: f.sha256,
			pack: p.id,
			optional: !!p.optional,
			...(p.onPackHost ? { onPackHost: p.onPackHost + f.path.slice(folder.length) } : {})
		});
}

/** What packs.json says about a file (undefined for files that aren't in any pack). */
export const packFile = (path: string): PackFileInfo | undefined => FILES.get(path);

/** Download URL for a pack file: from the pack host when the build has one (PACKS_URL) and the pack lives there. */
export function packFileUrl(ctx: Pick<RunContext, 'assetUrl' | 'packsUrl'>, path: string): string {
	const f = FILES.get(path);
	if (ctx.packsUrl && path.startsWith('/models/') && (f?.onPackHost || f?.optional)) {
		const base = ctx.packsUrl.endsWith('/') ? ctx.packsUrl : `${ctx.packsUrl}/`;
		return new URL(f.onPackHost ?? path.slice('/models/'.length), base).href;
	}
	return ctx.assetUrl(path);
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const verified = async (bytes: Uint8Array, info: PackFileInfo | undefined) =>
	!info?.sha256 || (bytes.length === info.bytes && (await sha256Hex(bytes)) === info.sha256);

/** The copy that the service worker, Settings or an earlier download has kept. */
async function keptFile(url: string): Promise<Uint8Array<ArrayBuffer> | null> {
	if (typeof caches === 'undefined') return null;
	const hit = await caches.match(url, { cacheName: PACK_CACHE, ignoreVary: true }).catch(() => undefined);
	return hit ? new Uint8Array(await hit.arrayBuffer()) : null;
}

const changeKept = (change: (cache: Cache) => Promise<unknown>) => (typeof caches === 'undefined' ? null : caches.open(PACK_CACHE).then(change).catch(() => null));
const dropKept = (url: string) => changeKept((cache) => cache.delete(url));

/** What to tell people when a download fails for good. */
export function downloadFailure(cause: unknown): ToolError {
	const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
	const advice = offline
		? uiLabel('Connect once to download it — afterwards it works offline.')
		: cause instanceof HttpError
			? uiLabel('Please try again later.')
			: uiLabel('Check your connection and try again — it downloads once, then works offline.');
	return new ToolError('This tool couldn’t download what it needs.', advice, { cause });
}

/** Where a download is: “Getting the speech model · 12 of 45 MB”. */
export function downloading(what: UiMessage, done: number, total: number): UiMessage {
	const mb = (bytes: number) => Math.ceil(bytes / 2 ** 20);
	return phrase('{what} · {where}', { what: phrase(what), where: phrase('{count} of {total}', { count: String(mb(done)), total: `${mb(total)} MB` }) });
}

/** Quicker than this, a file came from the browser's own cache, and nobody has to hear about a download. */
const QUICK = 400;

/**
 * The files that a tool needs before it can start, checked against their pins. What isn't on this device yet downloads
 * first, with one progress over all of it. A copy that fails the check is downloaded again once.
 */
export async function loadPackFiles(ctx: RunContext, what: UiMessage, paths: string[]): Promise<Uint8Array<ArrayBuffer>[]> {
	const began = performance.now();
	const sizes = (path: string) => {
		const info = FILES.get(path);
		return info ? { bytes: info.bytes, transfer: info.bytes } : path === ENGINE.path ? ENGINE : { bytes: 0, transfer: 0 };
	};
	/** The part of each file that has arrived. Only of those that have to download. */
	const arrived = new Map<string, number>();
	let told = false;
	const report = () => {
		if (performance.now() - began < QUICK) return;
		told = true;
		let [done, total] = [0, 0];
		for (const [path, part] of arrived) {
			const { transfer } = sizes(path);
			done += part * transfer;
			total += transfer;
		}
		ctx.progress(total ? Math.min(1, done / total) : 0, downloading(what, done, total), 'prepare');
	};

	const kept = await Promise.all(
		paths.map(async (path) => {
			const url = packFileUrl(ctx, path);
			const bytes = await keptFile(url);
			if (bytes && (await verified(bytes, FILES.get(path)))) return bytes;
			if (bytes) await dropKept(url);
			arrived.set(path, 0);
			return null;
		})
	);
	const files: Uint8Array<ArrayBuffer>[] = [];
	const waiting = arrived.size ? setTimeout(report, QUICK) : undefined;
	// One after another, so that a slow connection doesn't look like one that hangs.
	for (const [i, path] of paths.entries()) {
		const url = packFileUrl(ctx, path);
		const get = (cache?: RequestCache) =>
			download(url, {
				signal: ctx.signal,
				cache,
				resume: path !== ENGINE.path,
				onBytes(received) {
					arrived.set(path, Math.min(1, received / (sizes(path).bytes || received)));
					report();
				}
			}).catch((error: unknown) => {
				clearTimeout(waiting);
				throwIfAborted(ctx.signal);
				throw downloadFailure(error);
			});
		if (kept[i]) {
			files.push(kept[i]);
			continue;
		}
		let { bytes, headers } = await get();
		if (!(await verified(bytes, FILES.get(path)))) {
			await dropKept(url);
			({ bytes, headers } = await get('reload'));
			if (!(await verified(bytes, FILES.get(path))))
				throw new ToolError('This tool couldn’t download what it needs.', 'The download was damaged or changed — please try again later.');
		}
		// The service worker keeps what comes in one go, but not the parts of a download that broke off.
		if (headers.has('Content-Range')) await changeKept((cache) => cache.put(url, new Response(bytes, { headers: { 'Content-Length': String(bytes.length) } })));
		files.push(bytes);
	}
	clearTimeout(waiting);
	if (told) ctx.progress(0);
	return files;
}
