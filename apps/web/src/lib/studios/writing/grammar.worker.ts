/// <reference lib="webworker" />
// Checks English text with Harper, off the main thread. The page downloads the engine first, when someone asks for it.
import type { Finding, GrammarDialect } from '@tiffin/tools/lib/grammar';
import type { GrammarEngine } from '@tiffin/tools/lib/grammar-engine';
import { PACK_CACHE } from '#lib/cache-names.js';

export interface GrammarRequest {
	id: number;
	/** Where the engine's WebAssembly is, as the page cached it. */
	engine: string;
	text: string;
	dialect: GrammarDialect;
}
export type GrammarResponse =
	| { id: number; ok: true; findings: Finding[] }
	/** `started`: the engine was running, so other text may still work. */
	| { id: number; ok: false; started: boolean };

// Harper fetches the engine by its address. Give it the copy already saved, because without a service worker in
// charge of the page (as on a first visit) the browser would download it a second time.
const network = self.fetch.bind(self);
self.fetch = async (input, init) => {
	const url = input instanceof Request ? input.url : String(input);
	const saved =
		'caches' in self && (await caches.match(url, { cacheName: PACK_CACHE, ignoreVary: true }));
	return saved || network(input, init);
};

let engine: Promise<GrammarEngine> | null = null;

self.onmessage = async ({ data }: MessageEvent<GrammarRequest>) => {
	const { id, text, dialect } = data;
	let started = false;
	try {
		engine ??= import('@tiffin/tools/lib/grammar-engine').then((m) =>
			m.loadGrammar(data.engine, dialect)
		);
		const { check } = await engine;
		started = true;
		const findings = await check(text, dialect);
		postMessage({ id, ok: true, findings } satisfies GrammarResponse);
	} catch {
		// WebAssembly that has stopped can't be used again. The page starts a new worker.
		postMessage({ id, ok: false, started } satisfies GrammarResponse);
	}
};

postMessage({ ready: true });
