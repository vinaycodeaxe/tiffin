/**
 * Work that a studio hands to a worker of its own: opening spreadsheets, databases, Parquet, email and contacts.
 * Unlike a tool's run, the worker keeps what it opened, so turning a page or saving doesn't read the file again.
 * This is the worker's side. StudioWorker is the page's.
 */
import { ToolError, type UiMessage } from '@tiffin/core';
import { goneMessage, isGone } from '@tiffin/tools/lib/gone';
import { vendorPath } from '@tiffin/tools/lib/vendor';
import { isLoadFailure } from '#lib/offline.js';

export interface WorkContext {
	/** From 0 to 1. */
	progress(fraction: number): void;
	assetUrl(path: string): string;
	/** Aborted when the page no longer wants the result. A job that looks at it ends without closing what's open. */
	signal: AbortSignal;
}

/** A module of jobs. StudioWorker checks what each one takes and gives back. */
export type WorkGroup = Record<string, unknown> & {
	/** Loads the code that only some of its jobs need. */
	rest?: () => Promise<unknown>;
};

export interface WorkMessage {
	type: 'work';
	id: number;
	group: string;
	job: string;
	input: unknown;
	/** Absolute URL of the site root, which assetUrl() paths resolve against. */
	assets: string;
}

/** Asks one job to stop, and leaves the worker and what it opened alone. */
export interface StopMessage {
	type: 'stop';
	id: number;
}

export type WorkReply = { id: number } & (
	| { progress: number }
	| { result: unknown }
	| { error: { detail: UiMessage; advice?: UiMessage } }
	/** Code or files that the job needs couldn't be downloaded. */
	| { unloaded: true }
	| { stopped: true }
);

/** Jobs run one after another: a page of rows can be asked for while its file is still being opened. */
let queue: Promise<void> = Promise.resolve();
/** Used once, a tool has to work offline, so what other jobs need is loaded after the first one. */
let whole = false;
const controllers = new Map<number, AbortController>();

export function work(message: WorkMessage, load: () => Promise<WorkGroup>): void {
	const controller = new AbortController();
	controllers.set(message.id, controller);
	queue = queue
		.then(() => run(message, load, controller.signal))
		.finally(() => controllers.delete(message.id));
}

export const stop = ({ id }: StopMessage): void => controllers.get(id)?.abort();

async function run(
	{ id, job, input, assets }: WorkMessage,
	load: () => Promise<WorkGroup>,
	signal: AbortSignal
) {
	const post = (reply: WorkReply) => (self as DedicatedWorkerGlobalScope).postMessage(reply);
	let last = 0;
	try {
		signal.throwIfAborted();
		const group = await load();
		const jobs = group as Record<string, (input: unknown, ctx: WorkContext) => unknown>;
		const result = await jobs[job]!(input, {
			progress(fraction) {
				const now = performance.now();
				if (now - last < 100) return;
				last = now;
				post({ id, progress: fraction });
			},
			assetUrl: (path) => new URL(vendorPath(path).replace(/^\/+/, ''), assets).href,
			signal
		});
		post({ id, result });
		if (whole) return;
		whole = true;
		group.rest?.().catch(() => (whole = false));
	} catch (cause) {
		if (signal.aborted) return post({ id, stopped: true });
		if (isLoadFailure(String(cause))) return post({ id, unloaded: true });
		const error = explain(cause);
		post({ id, error: { detail: error.detail, advice: error.advice } });
	}
}

function explain(error: unknown): ToolError {
	if (error instanceof ToolError) return error;
	if (isGone(error)) return new ToolError(goneMessage);
	const message = error instanceof Error ? error.message : String(error);
	if (error instanceof RangeError || /out of memory|allocation/i.test(message))
		return new ToolError(
			'This device ran out of memory.',
			'Close other tabs, choose a smaller file or use a computer.'
		);
	return new ToolError(message);
}
