/**
 * Tiffin's side of the archive engine: lists and reads archives through archive-wasm's `extract`, which
 * the engine's worker (libarchive.worker.ts) loads with import() and passes in. The GPL code (archive-wasm
 * 2.1.0, GPL-3.0-or-later: libarchive 3.7.7 in WebAssembly) stays in a chunk of its own: import it only
 * that way, in that worker, never statically or from page code.
 */
type Extract = typeof import('archive-wasm').extract;

export interface EngineEntry {
	/** Path inside the archive; folders end with "/". */
	path: string;
	size: number;
}

export interface EngineFile {
	path: string;
	data: ArrayBuffer;
}

/** Files and folders in archive order; links and devices are left out (a browser can't save them). */
export function listEntries(extract: Extract, data: Uint8Array): EngineEntry[] {
	const entries: EngineEntry[] = [];
	for (const e of extract(data)) {
		if (!e.path) continue;
		if (e.type === 'DIR') entries.push({ path: e.path.endsWith('/') ? e.path : `${e.path}/`, size: 0 });
		else if (e.type === 'FILE') entries.push({ path: e.path, size: Number(e.size) });
	}
	return entries;
}

/** Thrown when the wanted files add up to more than the limit. */
export const TOO_LARGE = 'tiffin:too-large';

/** Read the wanted files in one pass (solid RAR and 7z archives can't be read out of order). */
export function extractFiles(extract: Extract, data: Uint8Array, paths: readonly string[], maxTotal: number): EngineFile[] {
	const want = new Set(paths);
	const out: EngineFile[] = [];
	let total = 0;
	for (const e of extract(data)) {
		if (e.type !== 'FILE' || !e.path || !want.has(e.path)) continue;
		total += Number(e.size);
		if (total > maxTotal) throw new Error(TOO_LARGE);
		out.push({ path: e.path, data: e.data });
	}
	return out;
}
