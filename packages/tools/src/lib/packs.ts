import { phrase, formatBytes, ToolError, type RunContext } from '@tiffin/core';
import manifest from '../ai/packs.json' with { type: 'json' };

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

/** Every pack file in a folder, e.g. a model's: '/models/onnx-community/whisper-tiny/'. */
export const packFilesIn = (folder: string): PackFileInfo[] => [...FILES.values()].filter((f) => f.path.startsWith(folder));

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

async function download(ctx: RunContext, url: string, label: string, range: [number, number], fresh: boolean): Promise<Uint8Array> {
	const res = await fetch(url, fresh ? { cache: 'reload' } : undefined).catch(() => null);
	if (!res || !res.ok || !res.body) {
		const online = typeof navigator === 'undefined' || navigator.onLine;
		throw new ToolError(
			phrase("The {label} model isn't available{value}.", { label: phrase(label), value: online ? '' : phrase(' offline yet') }),
			online ? 'Please try again in a moment.' : 'Connect once to download it — afterwards it works offline.'
		);
	}
	const total = Number(res.headers.get('content-length')) || 0;
	const reader = res.body.getReader();
	const chunks: Uint8Array[] = [];
	let loaded = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		chunks.push(value);
		loaded += value.length;
		if (total) ctx.progress(
			range[0] + Math.min(1, loaded / total) * (range[1] - range[0]),
			phrase('Loading {label} model {loaded} / {total}', {
				label: phrase(label),
				loaded: formatBytes(loaded),
				total: formatBytes(total)
			})
		);
	}
	const out = new Uint8Array(loaded);
	let o = 0;
	for (const c of chunks) {
		out.set(c, o);
		o += c.length;
	}
	return out;
}

const verified = async (bytes: Uint8Array, info: PackFileInfo | undefined) =>
	!info?.sha256 || (bytes.length === info.bytes && (await sha256Hex(bytes)) === info.sha256);

/**
 * Download a model-pack file with progress (reported within `range`), check its pinned size and SHA-256,
 * and return the bytes. A cached copy that fails the check is evicted and downloaded again once.
 */
export async function loadPackFile(ctx: RunContext, path: string, label: string, range: [number, number] = [0, 0.5]): Promise<Uint8Array> {
	const url = packFileUrl(ctx, path);
	const info = FILES.get(path);
	let bytes = await download(ctx, url, label, range, false);
	if (await verified(bytes, info)) return bytes;
	if (typeof caches !== 'undefined') await caches.open(PACK_CACHE).then((c) => c.delete(url)).catch(() => false);
	bytes = await download(ctx, url, label, range, true);
	if (await verified(bytes, info)) return bytes;
	throw new ToolError(
		phrase('The {label} model failed its integrity check.', { label: phrase(label) }),
		'The download was damaged or changed — please try again later.'
	);
}
