/**
 * Work that a studio hands to a worker of its own: opening spreadsheets, databases, Parquet, email and contacts.
 * Unlike a tool's run, the worker keeps what it opened, so turning a page or saving doesn't read the file again.
 * This is the worker's side. StudioWorker is the page's.
 */
import { ToolError, type UiMessage } from '@tiffin/core';
import { vendorPath } from '@tiffin/tools/lib/vendor';
import { isLoadFailure, loadFailure } from '#lib/offline.js';

export interface WorkContext {
	/** From 0 to 1. */
	progress(fraction: number): void;
	assetUrl(path: string): string;
}

/** A module of jobs. StudioWorker checks what each one takes and gives back. */
export type WorkGroup = Record<string, unknown>;

export interface WorkMessage {
	type: 'work';
	id: number;
	group: string;
	job: string;
	input: unknown;
	/** Absolute URL of the site root, which assetUrl() paths resolve against. */
	assets: string;
}

export type WorkReply = { id: number } & (
	{ progress: number } | { result: unknown } | { error: { detail: UiMessage; advice?: UiMessage } }
);

/** Jobs run one after another: a page of rows can be asked for while its file is still being opened. */
let queue: Promise<void> = Promise.resolve();

export function work(message: WorkMessage, load: () => Promise<WorkGroup>): void {
	queue = queue.then(() => run(message, load));
}

async function run({ id, job, input, assets }: WorkMessage, load: () => Promise<WorkGroup>) {
	const post = (reply: WorkReply) => (self as DedicatedWorkerGlobalScope).postMessage(reply);
	let last = 0;
	try {
		const jobs = (await load()) as Record<string, (input: unknown, ctx: WorkContext) => unknown>;
		const result = await jobs[job]!(input, {
			progress(fraction) {
				const now = performance.now();
				if (now - last < 100) return;
				last = now;
				post({ id, progress: fraction });
			},
			assetUrl: (path) => new URL(vendorPath(path).replace(/^\/+/, ''), assets).href
		});
		post({ id, result });
	} catch (cause) {
		const error = explain(cause);
		post({ id, error: { detail: error.detail, advice: error.advice } });
	}
}

function explain(error: unknown): ToolError {
	if (error instanceof ToolError) return error;
	const message = error instanceof Error ? error.message : String(error);
	if (isLoadFailure(message)) return loadFailure();
	if (error instanceof RangeError || /out of memory|allocation/i.test(message))
		return new ToolError(
			'This device ran out of memory.',
			'Close other tabs, choose a smaller file or use a computer.'
		);
	return new ToolError(message);
}
