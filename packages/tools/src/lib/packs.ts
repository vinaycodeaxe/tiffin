import { formatBytes, ToolError, type RunContext } from '@tiffin/core';
import manifest from '../ai/packs.json';

/**
 * Model packs: where their files download from and how they're checked.
 *
 * Paths stay root-style and site-relative ('/models/kokoro-82m-v1.0/model_quantized.onnx'). Files of packs
 * marked `optional` in packs.json download from the build's PACKS_URL (ctx.packsUrl) when it's set — the
 * same layout without the '/models/' prefix — and everything else from the site itself (ctx.assetUrl).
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
}

interface ManifestPack {
	id: string;
	optional?: boolean;
	files: { path: string; bytes: number; sha256: string }[];
}

const FILES = new Map<string, PackFileInfo>();
for (const p of manifest as ManifestPack[])
	for (const f of p.files) FILES.set(f.path, { path: f.path, bytes: f.bytes, sha256: f.sha256, pack: p.id, optional: !!p.optional });

/** What packs.json says about a file (undefined for files that aren't in any pack). */
export const packFile = (path: string): PackFileInfo | undefined => FILES.get(path);

/** Download URL for a pack file: optional packs from ctx.packsUrl (PACKS_URL) when it's set, others from the site. */
export function packFileUrl(ctx: Pick<RunContext, 'assetUrl' | 'packsUrl'>, path: string): string {
	const f = FILES.get(path);
	if (f?.optional && ctx.packsUrl && path.startsWith('/models/')) {
		const base = ctx.packsUrl.endsWith('/') ? ctx.packsUrl : `${ctx.packsUrl}/`;
		return new URL(path.slice('/models/'.length), base).href;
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
			`The ${label} model isn't available${online ? '' : ' offline yet'}.`,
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
		if (total) ctx.progress(range[0] + Math.min(1, loaded / total) * (range[1] - range[0]), `Loading ${label} model ${formatBytes(loaded)} / ${formatBytes(total)}`);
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
	throw new ToolError(`The ${label} model failed its integrity check.`, 'The download was damaged or changed — please try again later.');
}
