import { CancelledError, ToolError, uiLabel } from '@tiffin/core';
import { assetUrl } from '#lib/paths.js';
import { createToolWorker } from './executor.js';
import type { StopMessage, WorkMessage, WorkReply } from './work.js';

interface Groups {
	apk: typeof import('./jobs/apk.js');
	calendar: typeof import('./jobs/calendar.js');
	capture: typeof import('./jobs/capture.js');
	contacts: typeof import('./jobs/contacts.js');
	database: typeof import('./jobs/database.js');
	email: typeof import('./jobs/email.js');
	events: typeof import('./jobs/events.js');
	headers: typeof import('./jobs/headers.js');
	hex: typeof import('./jobs/hex.js');
	krutidev: typeof import('./jobs/krutidev.js');
	logs: typeof import('./jobs/logs.js');
	macros: typeof import('./jobs/macros.js');
	'mail-headers': typeof import('./jobs/mail-headers.js');
	parquet: typeof import('./jobs/parquet.js');
	password: typeof import('./jobs/password.js');
	passwords: typeof import('./jobs/passwords.js');
	scans: typeof import('./jobs/scans.js');
	sheets: typeof import('./jobs/sheets.js');
	stego: typeof import('./jobs/stego.js');
	yara: typeof import('./jobs/yara.js');
}
type Job = (input: never, ctx: never) => unknown;
type Named<G, J extends keyof G> = G[J] extends Job ? G[J] : never;
type Input<G, J extends keyof G> = Parameters<Named<G, J>>[0];
type Output<G, J extends keyof G> = Awaited<ReturnType<Named<G, J>>>;

interface Waiting {
	resolve: (result: never) => void;
	reject: (error: Error) => void;
	progress?: (fraction: number) => void;
}

/** In a browser's words, which isLoadFailure() knows: the page then offers to try again. */
const notLoaded = () => new Error('Load failed');

/** The page's side of a studio's own worker. See work.ts. */
export class StudioWorker<G extends keyof Groups> {
	private worker?: Worker;
	private waiting = new Map<number, Waiting>();
	/** Jobs that opened something, by name: a new worker does them again before anything else. */
	private opened = new Map<string, { job: string; input: unknown }>();
	private last = 0;

	constructor(
		private readonly group: G,
		private readonly create: () => Worker = createToolWorker
	) {}

	/**
	 * `keep` names what the job opens, so that it's still open after a cancel. `signal` ends only this job, if it looks
	 * at it: what took long to open isn't opened again.
	 */
	async run<J extends keyof Groups[G] & string>(
		job: J,
		input: Input<Groups[G], J>,
		{
			keep,
			progress,
			signal
		}: { keep?: string; progress?: (fraction: number) => void; signal?: AbortSignal } = {}
	): Promise<Output<Groups[G], J>> {
		const worker = this.start();
		const result = await this.send<Output<Groups[G], J>>(worker, job, input, progress, signal);
		if (keep !== undefined) this.opened.set(keep, { job, input });
		return result;
	}

	forget(name: string): void {
		this.opened.delete(name);
	}

	/** Stops at once, even inside code that can't be interrupted. What was open stays open. */
	cancel(): void {
		this.end(new CancelledError());
	}

	close(): void {
		this.opened.clear();
		this.cancel();
	}

	private start(): Worker {
		if (this.worker) return this.worker;
		const worker = (this.worker = this.create());
		worker.onmessage = ({ data }: MessageEvent<WorkReply>) => {
			const waiting = this.waiting.get(data.id);
			if (!waiting) return;
			if ('progress' in data) return waiting.progress?.(data.progress);
			// A worker doesn't fetch code again that it couldn't get once. The next job starts a new one.
			if ('unloaded' in data) return this.end(notLoaded());
			this.waiting.delete(data.id);
			if ('stopped' in data) waiting.reject(new CancelledError());
			else if ('result' in data) waiting.resolve(data.result as never);
			else waiting.reject(new ToolError(data.error.detail, data.error.advice));
		};
		worker.onerror = (event) => {
			event.preventDefault();
			// A worker whose script couldn't load gets a plain Event rather than an ErrorEvent.
			this.end(
				event instanceof ErrorEvent
					? new ToolError(
							uiLabel('The tool stopped unexpectedly.'),
							uiLabel('The file may be too large for this device. Try a smaller one or a computer.')
						)
					: notLoaded()
			);
		};
		for (const { job, input } of this.opened.values())
			this.send(worker, job, input).catch(() => undefined);
		return worker;
	}

	private send<T>(
		worker: Worker,
		job: string,
		input: unknown,
		progress?: (fraction: number) => void,
		signal?: AbortSignal
	): Promise<T> {
		const id = ++this.last;
		return new Promise((resolve, reject) => {
			if (signal?.aborted) return reject(new CancelledError());
			signal?.addEventListener(
				'abort',
				() => worker.postMessage({ type: 'stop', id } satisfies StopMessage),
				{ once: true }
			);
			this.waiting.set(id, { resolve, reject, progress });
			worker.postMessage({
				type: 'work',
				id,
				group: this.group,
				job,
				input,
				assets: assetUrl('/')
			} satisfies WorkMessage);
		});
	}

	private end(error: Error): void {
		this.worker?.terminate();
		this.worker = undefined;
		for (const { reject } of this.waiting.values()) reject(error);
		this.waiting.clear();
	}
}
