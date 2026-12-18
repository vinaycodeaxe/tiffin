/// <reference lib="webworker" />
// The Office engine: LibreOffice (WebAssembly, threads) in its own module worker. It reads the engine's
// chunks from the pack cache (or takes them from the page), starts LibreOffice with Tiffin's fonts, then
// converts one document per message. Everything stays in this worker; it fetches nothing but its own glue
// and fonts (same origin) — the page's content security policy forbids anything else, eval included.
import { messageDetail, uiLabel, type UiMessage } from '@tiffin/core';
import { PACK_CACHE } from '../lib/packs';
import { ENGINE_ENV, Lok, OfficeError, reserveThreads, watchThreads, type ConvertJob, type Soffice } from './lok';

export interface EngineInit {
	type: 'init';
	/** /vendor/libreoffice/soffice.mjs (ES module) and soffice.js (classic: the script of its threads). */
	glue: string;
	threads: string;
	/** Chunk URLs of soffice.wasm and soffice.data, in order, with the decoded totals. */
	wasm: string[];
	data: string[];
	sizes: { wasm: number; data: number };
	fonts: string[];
	/** Chunks given directly (browsers without Cache Storage), by URL. */
	chunks?: Record<string, ArrayBuffer>;
}

export interface EngineConvert extends Omit<ConvertJob, 'input'> {
	type: 'convert';
	id: number;
	input: ArrayBuffer;
}

export type EngineReply =
	| { type: 'progress'; message: string }
	| { type: 'ready'; ms: number }
	| { type: 'done'; id: number; bytes: ArrayBuffer; kind: string }
	/** LibreOffice asked for a thread with none started in reserve while converting this document. */
	| { type: 'short'; id: number }
	| { type: 'error'; id?: number; code: string; message: UiMessage };

type Factory = (module: Record<string, unknown>) => Soffice;


const post = (m: EngineReply, transfer: Transferable[] = []) =>
	(self as unknown as DedicatedWorkerGlobalScope).postMessage(m, transfer);

let lok: Lok | null = null;
let soffice: Soffice | null = null;
/** The document being converted, and whether it was already reported short of threads. */
let converting: { id: number; short: boolean } | null = null;
/** LibreOffice's own messages, kept for error reports (never logged to the console). */
const stderr: string[] = [];

async function chunk(cache: Cache | null, init: EngineInit, url: string): Promise<Response> {
	const given = init.chunks?.[url];
	if (given) return new Response(given);
	const hit = await cache?.match(url);
	if (!hit) throw new OfficeError('missing', uiLabel('Part of the Office engine is missing — download it again.'));
	return hit;
}

/** soffice.wasm, compiled while its chunks stream out of the cache. */
async function compile(cache: Cache | null, init: EngineInit): Promise<WebAssembly.Module> {
	let i = 0;
	const stream = new ReadableStream<Uint8Array>({
		async pull(controller) {
			if (i >= init.wasm.length) return controller.close();
			const res = await chunk(cache, init, init.wasm[i++]!);
			controller.enqueue(new Uint8Array(await res.arrayBuffer()));
		}
	});
	const response = new Response(stream, { headers: { 'Content-Type': 'application/wasm' } });
	if (typeof WebAssembly.compileStreaming === 'function') return WebAssembly.compileStreaming(response);
	return WebAssembly.compile(await response.arrayBuffer());
}

/** soffice.data (LibreOffice's files), assembled in one buffer: the file system takes slices of it. */
async function assemble(cache: Cache | null, init: EngineInit): Promise<ArrayBuffer> {
	const out = new Uint8Array(init.sizes.data);
	let at = 0;
	for (const url of init.data) {
		const bytes = new Uint8Array(await (await chunk(cache, init, url)).arrayBuffer());
		out.set(bytes, at);
		at += bytes.length;
	}
	if (at !== out.length) throw new OfficeError('missing', uiLabel('Part of the Office engine is damaged — download it again.'));
	return out.buffer;
}

/**
 * LibreOffice's threads run the classic copy of the glue, started from one copy in memory. They inherit this
 * worker's policies that way, and nothing depends on how the host answers a thread's own request for the
 * script: WebKit refuses a worker script whose revalidation (304) comes back without COEP, as Azure Static Web
 * Apps sends it.
 */
async function threadScript(url: string): Promise<Blob> {
	const res = await fetch(url);
	if (!res.ok) throw new Error(`Couldn't load the Office engine's threads (HTTP ${res.status}).`);
	return new Blob([await res.arrayBuffer()], { type: 'text/javascript' });
}

async function fonts(cache: Cache | null, urls: string[]): Promise<{ name: string; bytes: Uint8Array }[]> {
	const out: { name: string; bytes: Uint8Array }[] = [];
	await Promise.all(
		urls.map(async (url) => {
			try {
				const res = (await cache?.match(url)) ?? (await fetch(url));
				if (res.ok) out.push({ name: url.split('/').pop()!, bytes: new Uint8Array(await res.arrayBuffer()) });
			} catch {
				/* a missing font only matters for text in that script */
			}
		})
	);
	return out;
}

const isMemoryError = (e: unknown) =>
	e instanceof RangeError || /out of memory|could not allocate|allocation failed|Array buffer allocation/i.test(String(e));

async function start(init: EngineInit) {
	const t0 = performance.now();
	let cache: Cache | null = null;
	try {
		cache = typeof caches === 'undefined' ? null : await caches.open(PACK_CACHE);
	} catch {
		cache = null;
	}
	post({ type: 'progress', message: 'Starting the Office engine…' });
	const [module, data, fontFiles, glue, threads] = await Promise.all([
		compile(cache, init).then((m) => (post({ type: 'progress', message: 'Starting the Office engine · code compiled' }), m)),
		assemble(cache, init).then((d) => (post({ type: 'progress', message: 'Starting the Office engine · files loaded' }), d)),
		fonts(cache, init.fonts),
		import(/* @vite-ignore */ init.glue) as Promise<{ default: Factory }>,
		threadScript(init.threads)
	]);
	post({ type: 'progress', message: 'Starting LibreOffice…' });
	let memory: WebAssembly.Memory | undefined;
	const M = await new Promise<Soffice>((resolve, reject) => {
		const config: Record<string, unknown> = {
			// Threads run the classic copy of the glue (threadScript); it receives the compiled module from here.
			mainScriptUrlOrBlob: threads,
			// LibreOfficeKit sets LibreOffice up by itself (below). soffice's own main() would start on a thread
			// of its own at the same moment and race it: whichever is late can wait for the other forever.
			noInitialRun: true,
			preRun: [(m: { ENV: Record<string, string> }) => Object.assign(m.ENV, ENGINE_ENV)],
			locateFile: (path: string) => new URL(path, init.threads).href,
			print: () => {},
			printErr: (line: string) => {
				stderr.push(line);
				if (stderr.length > 40) stderr.shift();
			},
			getPreloadedPackage: () => data,
			instantiateWasm(imports: WebAssembly.Imports, receive: (i: WebAssembly.Instance, m: WebAssembly.Module) => void) {
				memory = imports.env?.memory as WebAssembly.Memory | undefined;
				WebAssembly.instantiate(module, imports).then((instance) => receive(instance, module), reject);
				return {};
			},
			onAbort: (what: unknown) => reject(new Error(`LibreOffice stopped: ${String(what)}`))
		};
		config.onRuntimeInitialized = () => resolve(soffice);
		let soffice: Soffice;
		try {
			soffice = glue.default(config);
		} catch (e) {
			reject(e);
		}
	});
	Lok.installFonts(M, fontFiles);
	watchThreads(M, () => {
		if (!converting || converting.short) return;
		converting.short = true;
		post({ type: 'short', id: converting.id });
	});
	lok = new Lok(M, { memory });
	soffice = M;
	post({ type: 'ready', ms: Math.round(performance.now() - t0) });
}

// One message at a time: a conversion waits for the threads reserved before it, not another one's.
let queue = Promise.resolve();
self.onmessage = (e: MessageEvent<EngineInit | EngineConvert>) => {
	queue = queue.then(() => handle(e.data));
};

async function handle(msg: EngineInit | EngineConvert) {
	if (msg.type === 'init') {
		try {
			await start(msg);
		} catch (err) {
			post({
				type: 'error',
				code: isMemoryError(err) ? 'memory' : err instanceof OfficeError ? err.code : 'start',
				message: messageDetail(err)
			});
		}
		return;
	}
	if (!lok || !soffice) return post({ type: 'error', id: msg.id, code: 'start', message: 'The Office engine is not running.' });
	try {
		await reserveThreads(soffice);
		converting = { id: msg.id, short: false };
		const { bytes, kind } = lok.convert({ ...msg, input: new Uint8Array(msg.input) });
		post({ type: 'done', id: msg.id, bytes: bytes.buffer as ArrayBuffer, kind }, [bytes.buffer as ArrayBuffer]);
	} catch (err) {
		if (err instanceof OfficeError) post({ type: 'error', id: msg.id, code: err.code, message: err.detail });
		else
			post({
				type: 'error',
				id: msg.id,
				// A trap inside LibreOffice leaves it unusable: the page starts a new engine for the next file.
				code: isMemoryError(err) ? 'memory' : 'crash',
				message: `${err instanceof Error ? err.message : String(err)}${stderr.length ? ` — ${stderr.slice(-3).join(' | ')}` : ''}`
			});
	} finally {
		converting = null;
	}
}
