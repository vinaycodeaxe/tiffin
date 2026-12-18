import { MessageError, phrase, uiLabel, type UiMessage } from '@tiffin/core';
import { csvFilterOptions, sniffCsv, type CsvOptions } from '../lib/office-csv';
import { changesLayout, patchOdf, xlsxHasPaperSize, type PageSetup } from '../lib/office-layout';

/**
 * LibreOffice, headless, through LibreOfficeKit: load a document, optionally re-lay out its pages, save it in
 * another format. Works on the Emscripten module of the WebAssembly build (in a browser worker or in Node for
 * tests); every call is synchronous and runs on the calling thread.
 */

/**
 * The part of the Emscripten module (soffice.js) this file uses. Only exported names may be touched: this
 * build has assertions on, so reading anything else from the module aborts the engine.
 */
export interface Soffice {
	FS: {
		mkdir(path: string): void;
		writeFile(path: string, data: Uint8Array | string): void;
		readFile(path: string): Uint8Array;
		unlink(path: string): void;
		rmdir(path: string): void;
		readdir(path: string): string[];
	};
	HEAPU8: Uint8Array;
	_malloc(size: number): number;
	_free(ptr: number): void;
	_libreofficekit_hook(installPath: number): number;
	_lok_documentLoad(lok: number, url: number): number;
	_lok_documentLoadWithOptions(lok: number, url: number, options: number): number;
	_lok_documentSaveAs(doc: number, url: number, format: number, filterOptions: number): number;
	_lok_documentDestroy(doc: number): void;
	_lok_documentGetDocumentType(doc: number): number;
	_lok_getError(lok: number): number;
	/** Emscripten's thread pool (exported by Tiffin's glue patch, apps/web/scripts/office-glue.mjs). */
	PThread?: ThreadPool;
}

interface ThreadPool {
	unusedWorkers: unknown[];
	allocateUnusedWorker(): void;
	loadWasmModuleToWorker(worker: unknown): Promise<void>;
	/** Takes a started worker for a new thread, or makes one when none is left. */
	getNewWorker(): unknown;
}

/**
 * Started threads kept waiting before every conversion. LibreOffice blocks the engine's worker while it works
 * and keeps threads around (one per kind of document it has opened, its import thread pool…), while a
 * browser only starts a new worker once its creator returns to its event loop: a thread needed beyond the
 * started ones would never start, and the conversion would wait for it forever. A new engine's first
 * document has run five threads at once, more on a busy computer (its threads end later, so fewer are free
 * again for the next).
 */
export const SPARE_THREADS = 8;

/**
 * LibreOffice's environment. Its thread pool sizes itself to the computer's cores, and every thread it adds
 * counts against SPARE_THREADS: capped, a 16-core computer needs no more of them than a 4-core one.
 */
export const ENGINE_ENV: Record<string, string> = { MAX_CONCURRENCY: '2' };

/**
 * Calls `onShort` whenever LibreOffice asks for a thread while none is started in reserve: that thread can't
 * start until the engine's worker is free again, and LibreOffice may be waiting for it.
 */
export function watchThreads(M: Soffice, onShort: () => void): void {
	const pool = M.PThread;
	if (!pool) return;
	const take = pool.getNewWorker.bind(pool);
	pool.getNewWorker = () => {
		if (!pool.unusedWorkers.length) onShort();
		return take();
	};
}

/** Starts threads until `spare` wait unused (between LibreOffice calls, while the event loop runs). */
export async function reserveThreads(M: Soffice, spare = SPARE_THREADS): Promise<void> {
	const pool = M.PThread;
	if (!pool) return;
	const starting: Promise<void>[] = [];
	while (pool.unusedWorkers.length < spare) {
		pool.allocateUnusedWorker();
		starting.push(pool.loadWasmModuleToWorker(pool.unusedWorkers[pool.unusedWorkers.length - 1]));
	}
	await Promise.all(starting);
}

export type OutputFormat = 'pdf' | 'docx' | 'doc' | 'odt' | 'rtf' | 'xlsx' | 'xls' | 'ods' | 'csv' | 'pptx' | 'ppt' | 'odp';
export type DocKind = 'text' | 'spreadsheet' | 'presentation' | 'drawing' | 'other';

/** LibreOfficeKit document types, in order. */
const KINDS: DocKind[] = ['text', 'spreadsheet', 'presentation', 'drawing', 'other'];

/** The kinds of document each format can be saved from. */
const SAVES_FROM: Record<OutputFormat, DocKind[]> = {
	pdf: ['text', 'spreadsheet', 'presentation', 'drawing'],
	docx: ['text'],
	doc: ['text'],
	odt: ['text'],
	rtf: ['text'],
	xlsx: ['spreadsheet'],
	xls: ['spreadsheet'],
	ods: ['spreadsheet'],
	csv: ['spreadsheet'],
	pptx: ['presentation', 'drawing'],
	ppt: ['presentation', 'drawing'],
	odp: ['presentation', 'drawing']
};

const KIND_NAMES: Record<DocKind, string> = {
	text: uiLabel('a text document'),
	spreadsheet: uiLabel('a spreadsheet'),
	presentation: uiLabel('a presentation'),
	drawing: uiLabel('a drawing'),
	other: uiLabel('an unsupported document')
};

export interface PdfOptions {
	/** PDF/A-2b, for archiving. */
	pdfa?: boolean;
	/** Presentations: add a notes page after each slide. */
	notes?: boolean;
}

export interface ConvertJob {
	/** Input file name: its extension tells LibreOffice the format (content still decides). */
	name: string;
	input: Uint8Array;
	to: OutputFormat;
	/** PDF only: page orientation, paper and fitting. */
	layout?: PageSetup;
	pdf?: PdfOptions;
	/** CSV import options (guessed from the file when missing). */
	csv?: CsvOptions;
}

/** 'missing': the engine's own files aren't where they should be (e.g. the browser dropped them from its cache). */
export type OfficeErrorCode = 'unreadable' | 'password' | 'wrong-kind' | 'failed' | 'missing';

export class OfficeError extends MessageError {
	readonly code: OfficeErrorCode;
	readonly kind?: DocKind;
	constructor(code: OfficeErrorCode, message: UiMessage, kind?: DocKind) {
		super(message);
		this.name = 'OfficeError';
		this.code = code;
		this.kind = kind;
	}
}

/** A safe lower-case file extension ('bin' when there's none). */
export function extensionOf(name: string): string {
	const m = /\.([A-Za-z0-9]{1,5})$/.exec(name);
	return m ? m[1]!.toLowerCase() : 'bin';
}

const CSV_EXTENSIONS = new Set(['csv', 'tsv', 'tab']);

/** FilterData for the PDF export (LibreOfficeKit accepts it as JSON). */
export function pdfFilterOptions(kind: DocKind, o: PdfOptions = {}): string {
	const data: Record<string, { type: string; value: string }> = {
		// Tagged PDF: reading order and structure for screen readers.
		UseTaggedPDF: { type: 'boolean', value: 'true' },
		ExportBookmarks: { type: 'boolean', value: 'true' }
	};
	if (o.pdfa) data.SelectPdfVersion = { type: 'long', value: '2' };
	if (o.notes && kind === 'presentation') data.ExportNotesPages = { type: 'boolean', value: 'true' };
	return JSON.stringify(data);
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export class Lok {
	private readonly M: Soffice;
	private readonly memory?: WebAssembly.Memory;
	private readonly lok: number;
	private jobs = 0;

	/** `memory`: the module's WebAssembly memory (env.memory of its imports), for fresh views after it grows. */
	constructor(M: Soffice, opts: { memory?: WebAssembly.Memory; installPath?: string } = {}) {
		this.M = M;
		this.memory = opts.memory;
		const installPath = opts.installPath ?? '/instdir/program';
		for (const dir of ['/tmp', '/tmp/office']) this.mkdir(dir);
		this.lok = this.withStrings([installPath], ([path]) => M._libreofficekit_hook(path!));
		if (!this.lok) throw new Error('LibreOffice failed to start.');
	}

	/** Adds fonts before LibreOffice starts (it scans its font folder once, at start-up). */
	static installFonts(M: Soffice, fonts: { name: string; bytes: Uint8Array }[], dir = '/instdir/share/fonts/truetype'): void {
		for (const f of fonts) M.FS.writeFile(`${dir}/${f.name.replace(/[^\w.-]/g, '_')}`, f.bytes);
	}

	private mkdir(path: string) {
		try {
			this.M.FS.mkdir(path);
		} catch {
			/* exists */
		}
	}

	/** A fresh view of WebAssembly memory (it can grow, which detaches old views). */
	private heap(): Uint8Array {
		const buffer = this.memory?.buffer;
		return buffer && this.M.HEAPU8.buffer !== buffer ? new Uint8Array(buffer) : this.M.HEAPU8;
	}

	private withStrings<T>(values: string[], fn: (ptrs: number[]) => T): T {
		const ptrs = values.map((v) => {
			const bytes = encoder.encode(`${v}\0`);
			const ptr = this.M._malloc(bytes.length);
			this.heap().set(bytes, ptr);
			return ptr;
		});
		try {
			return fn(ptrs);
		} finally {
			for (const p of ptrs) this.M._free(p);
		}
	}

	private readString(ptr: number): string {
		if (!ptr) return '';
		const heap = this.heap();
		let end = ptr;
		while (heap[end] !== 0) end++;
		// Copy first: TextDecoder refuses views of shared memory.
		return decoder.decode(heap.slice(ptr, end));
	}

	private lastError(): string {
		return this.readString(this.M._lok_getError(this.lok)).trim();
	}

	private load(path: string, options: string): number {
		const url = `file://${path}`;
		const doc = options
			? this.withStrings([url, options], ([u, o]) => this.M._lok_documentLoadWithOptions(this.lok, u!, o!))
			: this.withStrings([url], ([u]) => this.M._lok_documentLoad(this.lok, u!));
		if (!doc) {
			const error = this.lastError();
			if (/password|encrypt/i.test(error))
				throw new OfficeError('password', 'This document is protected with a password.');
			throw new OfficeError('unreadable', uiLabel("LibreOffice couldn't open this file — it may be damaged or not an Office document."));
		}
		return doc;
	}

	private save(doc: number, path: string, format: string, options: string): void {
		const ok = this.withStrings([`file://${path}`, format, options], ([u, f, o]) =>
			this.M._lok_documentSaveAs(doc, u!, f!, o!)
		);
		if (!ok) throw new OfficeError('failed', phrase("LibreOffice couldn't save the {format} file.", { format: format.toUpperCase() }));
	}

	private remove(dir: string) {
		const { FS } = this.M;
		try {
			for (const f of FS.readdir(dir)) if (f !== '.' && f !== '..') FS.unlink(`${dir}/${f}`);
			FS.rmdir(dir);
		} catch {
			/* already gone */
		}
	}

	/** Converts one document. Throws OfficeError with a message that can be shown to people. */
	convert(job: ConvertJob): { bytes: Uint8Array; kind: DocKind } {
		const { FS } = this.M;
		const ext = extensionOf(job.name);
		const dir = `/tmp/office/${++this.jobs}`;
		this.mkdir(dir);
		const input = `${dir}/input.${ext}`;
		FS.writeFile(input, job.input);
		let doc = 0;
		try {
			const csv = CSV_EXTENSIONS.has(ext);
			doc = this.load(input, csv ? csvFilterOptions(job.csv ?? sniffCsv(job.input, job.name)) : '');
			const kind = KINDS[this.M._lok_documentGetDocumentType(doc)] ?? 'other';
			if (!SAVES_FROM[job.to].includes(kind))
				throw new OfficeError(
					'wrong-kind',
					phrase("This file is {kind}, which can't be saved as {format}.", {
						kind: phrase(KIND_NAMES[kind]),
						format: job.to.toUpperCase()
					}),
					kind
				);

			if (job.to === 'pdf' && job.layout && (kind === 'text' || kind === 'spreadsheet')) {
				// Sources without a paper size of their own get the reader's default paper (A4 in most places).
				const setup: PageSetup = {
					...job.layout,
					noHeaders: job.layout.noHeaders || csv,
					forceDefaultPaper:
						job.layout.forceDefaultPaper || csv || ext === 'txt' || (ext === 'xlsx' && !xlsxHasPaperSize(job.input))
				};
				if (changesLayout(setup, kind)) {
					const format = kind === 'text' ? 'odt' : 'ods';
					const odf = `${dir}/layout.${format}`;
					this.save(doc, odf, format, '');
					this.M._lok_documentDestroy(doc);
					doc = 0;
					FS.writeFile(odf, patchOdf(FS.readFile(odf), setup, kind));
					doc = this.load(odf, '');
				}
			}

			const output = `${dir}/output.${job.to}`;
			this.save(doc, output, job.to, job.to === 'pdf' ? pdfFilterOptions(kind, job.pdf) : '');
			const bytes = FS.readFile(output);
			if (!bytes.length) throw new OfficeError(
				'failed',
				phrase('LibreOffice wrote an empty {format} file.', { format: job.to.toUpperCase() })
			);
			// A copy that outlives the engine's file system (and can be transferred).
			return { bytes: bytes.slice(), kind };
		} finally {
			if (doc) this.M._lok_documentDestroy(doc);
			this.remove(dir);
		}
	}
}
