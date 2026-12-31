import { phrase, formatBytes, OFFICE_TYPES, renameFile, renderMessage, resolveParams, ToolError, type RunContext, type RunFn, type TFile, type UiMessage } from '@tiffin/core';
import { INDIC_SCRIPTS, fontPath } from '../lib/fonts';
import type { Fit, Orientation, PageSetup, Paper } from '../lib/office-layout';
import { usualPaper } from '../lib/paper';
import { cacheStore, chunkUrl, downloadChunks, downloadOffice, freeSpace, memoryStore, missingChunks, officeChunks, officeSize, pruneOldChunks, type ChunkStore, type DownloadProgress, type PackChunk } from '../lib/office-pack';
import { officeEnvironment, officeSupport } from '../lib/office-support';
import { bool, makeFile, str, throwIfAborted } from '../lib/util';
import type { EngineConvert, EngineInit, EngineReply } from './engine.worker';
import type { OutputFormat } from './lok';

/**
 * Office conversions with LibreOffice running on this device. The first run downloads the engine (≈48 MB,
 * once; resumable), later runs reuse the cached copy, and one engine serves every file of a batch. Runs on
 * the main thread (env: 'main') because the engine has its own worker — with threads — and because the
 * download belongs to the page the person is looking at.
 */

const MIME: Record<OutputFormat, string> = {
	pdf: 'application/pdf',
	docx: OFFICE_TYPES.docx,
	doc: OFFICE_TYPES.doc,
	odt: OFFICE_TYPES.odt,
	rtf: OFFICE_TYPES.rtf,
	xlsx: OFFICE_TYPES.xlsx,
	xls: OFFICE_TYPES.xls,
	ods: OFFICE_TYPES.ods,
	csv: 'text/csv',
	pptx: OFFICE_TYPES.pptx,
	ppt: OFFICE_TYPES.ppt,
	odp: OFFICE_TYPES.odp
};

/** An engine with nothing to do is stopped after this long, to give its ~2 GB of memory back. */
const IDLE_MS = 3 * 60_000;
/**
 * Start-up may take long on a slow computer (compiling ~150 MB of WebAssembly), so there's no time limit
 * on it as such: only a start that stops reporting progress for this long is given up on.
 */
const START_STALL_MS = 4 * 60_000;
/** How long one document may take once the engine is ready (plus a little per MB). */
const convertTimeout = (bytes: number) => 120_000 + (bytes / 1_048_576) * 10_000;
/**
 * How long a document may go on converting after LibreOffice asked for a thread that couldn't start (see
 * SPARE_THREADS): it may wait for that thread forever, so the engine is replaced and the document tried again.
 */
const SHORT_GRACE_MS = 10_000;
/** How far a job is while the engine starts, and while it converts. LibreOffice itself doesn't say. */
const STARTING = 0.05;
const CONVERTING = 0.3;

interface Waiting {
	resolve: (r: { bytes: ArrayBuffer; kind: string }) => void;
	reject: (e: unknown) => void;
	/** Running once the engine reported this document short of threads. */
	short?: ReturnType<typeof setTimeout>;
}

const indicFonts = () => INDIC_SCRIPTS.flatMap((s) => [fontPath(s, 'regular'), fontPath(s, 'bold')]);

class Engine {
	readonly worker: Worker;
	readonly ready: Promise<void>;
	private nextId = 1;
	private waiting = new Map<number, Waiting>();
	private onProgress: (message: string) => void = () => {};
	dead = false;
	private idle: ReturnType<typeof setTimeout> | null = null;
	private stall: ReturnType<typeof setTimeout> | null = null;
	private failStart: (e: Error) => void = () => {};

	constructor(init: EngineInit, onProgress: (message: string) => void) {
		this.onProgress = onProgress;
		this.worker = new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module', name: 'tiffin-office' });
		this.ready = new Promise<void>((resolve, reject) => {
			this.failStart = reject;
			const watch = () => {
				if (this.stall) clearTimeout(this.stall);
				this.stall = setTimeout(() => {
					reject(new ToolError("The Office engine didn't start.", 'Close other tabs to free memory, then try again.'));
					this.stop();
				}, START_STALL_MS);
			};
			watch();
			this.worker.onmessage = (e: MessageEvent<EngineReply>) => {
				const m = e.data;
				if (m.type === 'progress') {
					if (this.stall) watch();
					this.onProgress(m.message);
				} else if (m.type === 'ready') {
					if (this.stall) clearTimeout(this.stall);
					this.stall = null;
					resolve();
				} else if (m.type === 'done') {
					this.waiting.get(m.id)?.resolve({ bytes: m.bytes, kind: m.kind });
					this.waiting.delete(m.id);
				} else if (m.type === 'short') {
					const w = this.waiting.get(m.id);
					if (w && !w.short) w.short = setTimeout(() => this.fail(m.id, engineError('threads', '')), SHORT_GRACE_MS);
				} else if (m.type === 'error') {
					const err = engineError(m.code, m.message);
					// The error first: stopping rejects whatever is still waiting as cancelled.
					if (m.id === undefined) {
						reject(err);
						this.stop();
					} else {
						this.waiting.get(m.id)?.reject(err);
						this.waiting.delete(m.id);
						if (m.code === 'crash' || m.code === 'memory') this.stop();
					}
				}
			};
			this.worker.onerror = (e) => {
				e.preventDefault();
				const err = stoppedEngine(e.message);
				reject(err);
				for (const w of this.waiting.values()) w.reject(err);
				this.waiting.clear();
				this.stop();
			};
		});
		this.worker.postMessage(init, Object.values(init.chunks ?? {}));
	}

	convert(job: Omit<EngineConvert, 'type' | 'id'>, signal: AbortSignal): Promise<{ bytes: ArrayBuffer; kind: string }> {
		if (this.idle) clearTimeout(this.idle);
		const id = this.nextId++;
		return new Promise((resolve, reject) => {
			const abort = () => {
				// LibreOffice can't be interrupted mid-document: stop this engine; the next run starts a new one.
				this.stop();
				reject(Object.assign(new Error('Cancelled'), { name: 'AbortError' }));
			};
			const timer = setTimeout(
				() =>
					this.fail(
						id,
						new ToolError('This document took too long to convert.', 'It may be very large or damaged — try it on its own, or split it.')
					),
				convertTimeout(job.input.byteLength)
			);
			const waiting: Waiting = {
				resolve: (r) => (done(), resolve(r)),
				reject: (e) => (done(), reject(e))
			};
			const done = () => {
				clearTimeout(timer);
				if (waiting.short) clearTimeout(waiting.short);
				signal.removeEventListener('abort', abort);
				this.scheduleIdle();
			};
			signal.addEventListener('abort', abort, { once: true });
			this.waiting.set(id, waiting);
			this.worker.postMessage({ ...job, type: 'convert', id } satisfies EngineConvert, [job.input]);
		});
	}

	/** Fails one document with its own error, then stops the engine (which cancels whatever else waits). */
	private fail(id: number, err: Error) {
		this.waiting.get(id)?.reject(err);
		this.waiting.delete(id);
		this.stop();
	}

	private scheduleIdle() {
		if (this.idle) clearTimeout(this.idle);
		this.idle = setTimeout(() => this.stop(), IDLE_MS);
	}

	stop() {
		if (this.dead) return;
		this.dead = true;
		if (this.idle) clearTimeout(this.idle);
		if (this.stall) clearTimeout(this.stall);
		this.worker.terminate();
		if (engine === this) engine = null;
		const err = Object.assign(new Error('Cancelled'), { name: 'AbortError' });
		// Stopped while starting (a cancel, or a failure above): whoever waits for it hears so.
		this.failStart(err);
		for (const w of this.waiting.values()) w.reject(err);
		this.waiting.clear();
	}
}

function engineError(code: string, message: UiMessage): Error {
	return Object.assign(engineMessage(code, message), { code });
}

function engineMessage(code: string, message: UiMessage): Error {
	switch (code) {
		case 'memory':
			return new ToolError("There isn't enough memory to run the Office engine.", 'Close other tabs or apps and try again, or use a computer with more memory.');
		case 'password':
			return new ToolError('This document is protected with a password.', 'Remove the password in Word, Excel or PowerPoint (File → Info), then try again.');
		case 'threads':
			return new ToolError('The Office engine got stuck on this document.', 'Close other tabs and apps that keep the computer busy, then try again.');
		case 'unreadable':
		case 'wrong-kind':
		case 'failed':
		case 'missing':
			return new ToolError(message);
		default:
			return stoppedEngine(renderMessage(message));
	}
}

const stoppedEngine = (why: string) =>
	new ToolError('The Office engine stopped unexpectedly.', 'Please try again; a computer with more free memory helps.', { cause: why || undefined });

let engine: Engine | null = null;
let sessionStore: ChunkStore | null = null;

/** Settles once nobody uses the engine. */
let free: Promise<unknown> = Promise.resolve();
/** Stopping a document ends the engine, and with it everything that's in it. So the next one comes only after that. */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
	const result = free.then(work);
	free = result.catch(() => {});
	return result;
}

/**
 * Marks an error as "the engine can't be had right now" (no download, no space, no memory to start it), as
 * opposed to a problem with one document: tools with a fallback use it then.
 */
function unavailable(e: unknown): never {
	if ((e as Error)?.name !== 'AbortError') Object.assign(e as object, { engineUnavailable: true });
	throw e;
}
const isUnavailable = (e: unknown) => !!(e as { engineUnavailable?: boolean } | null)?.engineUnavailable;

/** The cache (or, without Cache Storage, memory for this session) that holds the engine's chunks. */
async function store(): Promise<{ store: ChunkStore; persistent: boolean }> {
	const cached = await cacheStore();
	if (cached) return { store: cached, persistent: true };
	sessionStore ??= memoryStore();
	return { store: sessionStore, persistent: false };
}

/** Reports a download of the engine. It comes before the job and isn't part of it. */
const downloading = (ctx: Pick<RunContext, 'progress'>) => (p: DownloadProgress) =>
	ctx.progress(
		p.done / p.total,
		phrase('{what} · {where}', {
			what: phrase('Office engine download'),
			where: phrase('{count} of {total}', { count: formatBytes(p.transferred), total: formatBytes(p.transferTotal) })
		}),
		'prepare'
	);

/** Downloads whatever the engine still needs. Returns false when it was all there. */
export async function ensureOfficePack(ctx: Pick<RunContext, 'assetUrl' | 'packsUrl' | 'signal' | 'progress'>): Promise<boolean> {
	const { store: s, persistent } = await store();
	const missing = await missingChunks(ctx, s);
	if (!missing.length) return false;
	const need = missing.reduce((n, f) => n + f.bytes, 0);
	const free = persistent ? await freeSpace() : null;
	if (free !== null && free < need * 1.1)
		unavailable(
			new ToolError(
				phrase('The Office engine needs {need} of storage, and this browser has {free} free for Tiffin.', {
					need: formatBytes(need),
					free: formatBytes(free)
				}),
				'Free up disk space, or remove other offline downloads in Settings.'
			)
		);
	await downloadOffice(ctx, s, { signal: ctx.signal, onProgress: downloading(ctx) }).catch(unavailable);
	const chunks = officeChunks();
	await pruneOldChunks(s, new Set([...chunks.wasm, ...chunks.data].map((f) => chunkUrl(ctx, f))));
	return true;
}

async function startEngine(ctx: RunContext): Promise<Engine> {
	if (engine && !engine.dead) return engine;
	const { store: s, persistent } = await store();
	const { wasm, data } = officeChunks();
	const init: EngineInit = {
		type: 'init',
		glue: ctx.assetUrl('/vendor/libreoffice/soffice.mjs'),
		threads: ctx.assetUrl('/vendor/libreoffice/soffice.js'),
		wasm: wasm.map((f) => chunkUrl(ctx, f)),
		data: data.map((f) => chunkUrl(ctx, f)),
		sizes: { wasm: wasm.reduce((n, f) => n + f.bytes, 0), data: data.reduce((n, f) => n + f.bytes, 0) },
		fonts: indicFonts().map((p) => ctx.assetUrl(p))
	};
	if (!persistent) {
		// No Cache Storage (e.g. private browsing): hand this session's chunks to the engine.
		init.chunks = {};
		for (const url of [...init.wasm, ...init.data]) {
			const bytes = await s.get(url);
			if (bytes) init.chunks[url] = bytes.buffer as ArrayBuffer;
			await s.delete(url);
		}
		return launch(init, ctx);
	}
	try {
		return await launch(init, ctx);
	} catch (e) {
		if ((e as { code?: string }).code !== 'missing') throw e;
		// The engine couldn't read its files from the cache that was just checked (storage pressure, or a
		// private window that drops what it stored on a reload): hand them to it directly instead.
		ctx.log("The browser didn't keep the Office engine; it's handed over directly this time.");
		return launch({ ...init, chunks: await directChunks(ctx, s, [...wasm, ...data]) }, ctx);
	}
}

/** The engine's chunks as buffers: from the store when it still has them all, else downloaded again (to memory). */
async function directChunks(ctx: RunContext, s: ChunkStore, files: PackChunk[]): Promise<Record<string, ArrayBuffer>> {
	const out: Record<string, ArrayBuffer> = {};
	for (const f of files) {
		const bytes = await s.get(chunkUrl(ctx, f));
		if (!bytes || bytes.length !== f.bytes) break;
		out[chunkUrl(ctx, f)] = bytes.buffer as ArrayBuffer;
	}
	if (Object.keys(out).length === files.length) return out;
	const temp = memoryStore();
	await downloadChunks(ctx, temp, { signal: ctx.signal, onProgress: downloading(ctx) }, files).catch(unavailable);
	for (const f of files) out[chunkUrl(ctx, f)] = (await temp.get(chunkUrl(ctx, f)))!.buffer as ArrayBuffer;
	return out;
}

/** Starts an engine and waits until it's ready (or stops it, when the run is cancelled meanwhile). */
async function launch(init: EngineInit, ctx: RunContext): Promise<Engine> {
	const e = new Engine(init, (m) => ctx.progress(STARTING, m));
	engine = e;
	const abort = () => e.stop();
	ctx.signal.addEventListener('abort', abort, { once: true });
	try {
		await e.ready.catch(unavailable);
	} finally {
		ctx.signal.removeEventListener('abort', abort);
	}
	throwIfAborted(ctx.signal);
	return e;
}

export interface OfficeOptions {
	to: OutputFormat;
	layout?: PageSetup;
	pdf?: { pdfa?: boolean; notes?: boolean };
}

/** Converts one file with LibreOffice, downloading and starting the engine when needed. */
export async function convertWithEngine(file: TFile, opts: OfficeOptions, ctx: RunContext): Promise<TFile> {
	const support = officeSupport(officeEnvironment(ctx.device.platform));
	if (!support.ok) throw new ToolError(support.message, support.hint);
	if (await ensureOfficePack(ctx)) ctx.log(
		phrase('Office engine downloaded ({officeSize}, kept for offline use)', {
			officeSize: formatBytes(officeSize().download)
		})
	);
	const convert = async () => {
		const job = { name: file.name, input: await file.blob.arrayBuffer(), to: opts.to, layout: opts.layout, pdf: opts.pdf };
		throwIfAborted(ctx.signal);
		return (await startEngine(ctx)).convert(job, ctx.signal);
	};
	const result = await inTurn(async () => {
		throwIfAborted(ctx.signal);
		const fresh = !engine || engine.dead;
		await startEngine(ctx);
		if (fresh) ctx.log('Office engine ready — LibreOffice is running on this device');
		ctx.progress(CONVERTING, phrase('Converting {name}…', { name: file.name }));
		try {
			return await convert();
		} catch (err) {
			if ((err as { code?: string }).code !== 'threads') throw err;
			// A new engine has all its threads in reserve again.
			ctx.log('The Office engine got stuck waiting for a thread; it starts again for this file.');
			return convert();
		}
	});
	const name = renameFile(file.name, { ext: opts.to });
	ctx.log(`${file.name} → ${name} (${formatBytes(result.bytes.byteLength)})`);
	return makeFile(name, MIME[opts.to], new Uint8Array(result.bytes) as unknown as BlobPart);
}

function layoutFrom(params: Record<string, unknown>): PageSetup {
	return {
		orientation: str(params.orientation, 'auto') as Orientation,
		paper: str(params.paper, 'auto') as Paper,
		fit: str(params.fit, 'auto') as Fit,
		gridlines: bool(params.gridlines),
		noHeaders: false,
		defaultPaper: usualPaper()
	};
}

type Fallback = (file: TFile, params: Record<string, unknown>, ctx: RunContext, why: UiMessage) => Promise<TFile[]>;

/** A runner: LibreOffice when it can run here, else the tool's fallback (if it has one) with the reason logged. */
function office(to: OutputFormat, fallback?: Fallback): RunFn {
	return async (files, params, ctx) => {
		const file = files[0]!;
		const support = officeSupport(officeEnvironment(ctx.device.platform));
		if (fallback && (!support.ok || str(params.engine, 'auto') === 'lite'))
			return fallback(file, params, ctx, support.ok ? '' : support.message);
		try {
			const out = await convertWithEngine(
				file,
				{
					to,
					layout: to === 'pdf' ? layoutFrom(params) : undefined,
					pdf: to === 'pdf' ? { pdfa: bool(params.pdfa), notes: bool(params.notes) } : undefined
				},
				ctx
			);
			return [out];
		} catch (e) {
			if (!fallback || !isUnavailable(e)) throw e;
			return fallback(file, params, ctx, e instanceof ToolError ? e.detail : (e as Error).message);
		}
	};
}

/** Word to PDF falls back to the lite engine (no download, layout approximated in the browser). */
const wordLite: Fallback = async (file, params, ctx, why) => {
	if (why) ctx.log(phrase('{why} Using the lite engine instead.', { why: phrase(why) }));
	const { wordToPdfLite } = await import('./word-lite');
	return [await wordToPdfLite(file, params, ctx)];
};

/** Excel to PDF falls back to the table printer (CSV to PDF) where LibreOffice can't run. */
const sheetTables: Fallback = async (file, params, ctx, why) => {
	const simple = /\.(xlsx|csv|tsv)$/i.test(file.name);
	if (!simple) {
		const support = officeSupport(officeEnvironment(ctx.device.platform));
		throw new ToolError(why || "The Office engine can't run here.", support.ok ? undefined : support.hint);
	}
	ctx.log(phrase("{why} Printing the sheet's table instead (values only, without its formatting).", { why: phrase(why) }));
	// The CSV to PDF tool's code, run here on the page (Office tools do), not in its usual worker.
	const [mod, { tools }] = await Promise.all([import('../data/to-pdf.run'), import('@tiffin/tools/catalogue')]);
	const meta = tools.find((t) => t.id === 'data.to-pdf')!;
	const paper = str(params.paper, 'auto');
	const pageSize = paper === 'a4' ? 'a4' : paper === 'auto' ? usualPaper() : 'letter';
	return mod.run([file], resolveParams(meta.params, { orientation: str(params.orientation, 'auto'), pageSize }), ctx);
};

export const runWordToPdf = office('pdf', wordLite);
export const runExcelToPdf = office('pdf', sheetTables);
export const runToPdf = office('pdf');
export const runToDocx = office('docx');
export const runToOdt = office('odt');
export const runToXlsx = office('xlsx');
export const runToOds = office('ods');
export const runToPptx = office('pptx');

