/// <reference lib="webworker" />
// The archive engine's worker: opened per archive by lib/archive.ts, which sends the archive once, then
// asks for the listing and the files. Only plain data crosses over. archive-wasm (GPL-3.0-or-later) is
// loaded here, and only here, with import(): a chunk of its own, apart from Tiffin's code.
import { extractFiles, listEntries, type EngineEntry, type EngineFile } from './libarchive-engine';

export type EngineRequest =
	| { op: 'list'; data: ArrayBuffer }
	| { op: 'extract'; paths: string[]; maxTotal: number };

export type EngineResponse =
	| { ok: true; entries: EngineEntry[] }
	| { ok: true; files: EngineFile[] }
	| { ok: false; error: string };

/** The error when the engine itself can't load (e.g. offline before it was ever downloaded). */
const ENGINE_UNAVAILABLE = 'tiffin:engine-unavailable';

const scope = self as unknown as DedicatedWorkerGlobalScope;
// archive-wasm instantiates its WebAssembly with a top-level await: imported up front, a module worker
// would still be waiting on it when the first message arrives, and miss it.
const engine = import('archive-wasm');
engine.catch(() => {});
let archive: Uint8Array | null = null;

scope.onmessage = async (e: MessageEvent<EngineRequest>) => {
	const req = e.data;
	let extract: Awaited<typeof engine>['extract'];
	try {
		({ extract } = await engine);
	} catch {
		scope.postMessage({ ok: false, error: ENGINE_UNAVAILABLE } satisfies EngineResponse);
		return;
	}
	try {
		if (req.op === 'list') {
			archive = new Uint8Array(req.data);
			scope.postMessage({ ok: true, entries: listEntries(extract, archive) } satisfies EngineResponse);
		} else {
			if (!archive) throw new Error('No archive is open.');
			const files = extractFiles(extract, archive, req.paths, req.maxTotal);
			scope.postMessage({ ok: true, files } satisfies EngineResponse, files.map((f) => f.data));
		}
	} catch (err) {
		scope.postMessage({ ok: false, error: String((err as Error)?.message ?? err) } satisfies EngineResponse);
	}
};
