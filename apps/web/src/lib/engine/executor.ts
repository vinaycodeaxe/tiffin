import {
	phrase,
	CancelledError,
	detectDevice,
	runsOnPage,
	ToolError,
	type DeviceInfo,
	type Executor,
	type JobHooks,
	type Look,
	type Params,
	type TFile,
	type UiMessage,
	type ToolMeta
} from '@tiffin/core';
import { isLoadFailure, loadFailure } from '#lib/offline.js';
import { assetUrl, packsUrl } from '#lib/paths.js';
import { holdFiles, holdWith } from '#lib/storage/held-files.js';
import { paced } from './pace.js';
import { Queue, roomOn, Task } from './queue.js';

let device: DeviceInfo | null = null;
export function getDevice(): DeviceInfo {
	device ??= detectDevice();
	return device;
}

/** Loads with the first job, not with the page: it looks after results too large for memory. */
let work: typeof import('#lib/storage/work-files.js') | undefined;

/** Messages posted back by tool.worker.ts. */
interface WorkerReply {
	type: 'progress' | 'log' | 'show' | 'keep' | 'disk' | 'done' | 'error';
	id: number;
	fraction?: number;
	message?: UiMessage;
	important?: boolean;
	stage?: 'prepare';
	look?: Look;
	state?: unknown;
	files?: TFile[];
	/** The names of those that are files in private storage (work-files.ts). */
	stored?: (string | undefined)[];
	/** Of a file that the job has begun there. */
	name?: string;
	error?: ThrownError;
}
interface ThrownError {
	name: string;
	message: string;
	detail?: UiMessage;
	hint?: UiMessage;
	technical?: string;
}

interface Slot {
	worker: Worker;
	busy: boolean;
	/** What it did last. It may still have the model for that. */
	tool?: string;
	end?: ReturnType<typeof setTimeout>;
}

interface Job {
	resolve: (files: TFile[]) => void;
	reject: (e: unknown) => void;
	hooks: JobHooks;
	slot: Slot;
}

/** The error as the tool threw it. One that nobody wrote for people stays recognisable as that. */
function thrown({ name, message, detail, hint, technical }: ThrownError): Error {
	return detail
		? new ToolError(detail, hint, { cause: technical })
		: Object.assign(new Error(message), { name, hint });
}

/** A picture that nobody would see is let go at once. */
function show(look: Look, hooks: JobHooks | undefined) {
	if (look.kind === 'picture' && (document.hidden || !hooks?.onShow)) look.picture.close();
	else hooks?.onShow?.(look);
}

/** A dedicated instance can be terminated without affecting the pool or bundling codecs twice. */
export function createToolWorker() {
	return new Worker(new URL('./tool.worker.ts', import.meta.url), {
		type: 'module',
		name: 'tiffin-tool'
	});
}

/** A tool that is told to stop gets this long. Code compiled to WebAssembly doesn't hear it. */
const STOPPING = 1000;

/** A worker stays for a while, so that the next file finds the code and the model there. It can hold much memory. */
const IDLE = 60_000;

/** How many jobs there are at a time is up to the queue. This keeps up to `size` workers for later jobs. */
class WorkerPool {
	private slots: Slot[] = [];
	private jobs = new Map<number, Job>();

	constructor(private size: number) {}

	private spawn(): Slot {
		const worker = createToolWorker();
		const slot: Slot = { worker, busy: false };
		worker.onmessage = (e: MessageEvent<WorkerReply>) => this.onMessage(e.data);
		worker.onerror = (e) => {
			e.preventDefault();
			// A worker whose script couldn't load gets a plain Event rather than an ErrorEvent.
			this.crash(slot, e.message, !(e instanceof ErrorEvent));
		};
		this.slots.push(slot);
		return slot;
	}

	private take(tool: string): Slot {
		const free = this.slots.filter((slot) => !slot.busy);
		const slot = free.find((slot) => slot.tool === tool) ?? free[0] ?? this.spawn();
		clearTimeout(slot.end);
		return Object.assign(slot, { busy: true, tool });
	}

	private release(slot: Slot) {
		if (this.slots.length > this.size) return this.remove(slot);
		slot.busy = false;
		slot.end = setTimeout(() => this.remove(slot), IDLE);
	}

	private remove(slot: Slot) {
		slot.worker.terminate();
		this.slots = this.slots.filter((s) => s !== slot);
	}

	private crash(slot: Slot, message: string | undefined, didNotLoad = false) {
		for (const [id, job] of this.jobs) {
			if (job.slot !== slot) continue;
			this.jobs.delete(id);
			job.reject(
				didNotLoad
					? loadFailure()
					: new ToolError(
							'The tool stopped unexpectedly.',
							'The file may be too large for this device — try a smaller one or a computer.',
							{ cause: message || undefined }
						)
			);
		}
		this.remove(slot);
	}

	private onMessage(msg: WorkerReply) {
		const job = this.jobs.get(msg.id);
		if (msg.look) return show(msg.look, job?.hooks);
		if (!job) return;
		if (msg.type === 'progress') job.hooks.onProgress(msg.fraction ?? 0, msg.message, msg.stage);
		else if (msg.type === 'log') job.hooks.onLog(msg.message ?? '', msg.important);
		else if (msg.type === 'keep') job.hooks.onKeep?.(msg.state);
		else if (msg.type === 'disk') work?.begun(msg.name!);
		else if (msg.type === 'done' || msg.type === 'error') {
			this.jobs.delete(msg.id);
			this.release(job.slot);
			msg.files?.forEach((file, i) => (file.blob.stored = msg.stored?.[i]));
			if (msg.type === 'done') job.resolve(msg.files ?? []);
			else if (msg.error?.name === 'AbortError') job.reject(new CancelledError());
			else if (isLoadFailure(msg.error?.message)) job.reject(loadFailure());
			else job.reject(thrown(msg.error!));
		}
	}

	run(id: number, tool: ToolMeta, files: TFile[], params: Params, hooks: JobHooks) {
		const slot = this.take(tool.id);
		const end = () => {
			const job = this.jobs.get(id);
			if (!job) return;
			this.jobs.delete(id);
			this.remove(slot);
			job.reject(new CancelledError());
		};
		const stop = () => {
			if (tool.heavy) return end();
			slot.worker.postMessage({ type: 'cancel', id });
			setTimeout(end, STOPPING);
		};
		hooks.signal.addEventListener('abort', stop, { once: true });
		return new Promise<TFile[]>((resolve, reject) => {
			this.jobs.set(id, { resolve, reject, hooks, slot });
			slot.worker.postMessage({
				type: 'run',
				id,
				tool: tool.id,
				files,
				params,
				kept: hooks.kept,
				device: getDevice(),
				assets: assetUrl('/'),
				packs: packsUrl(),
				tab: work?.tab,
				stored: files.map((file) => file.blob.stored)
			});
		}).finally(() => hooks.signal.removeEventListener('abort', stop));
	}
}

let pool: WorkerPool | undefined;
let queue: Queue | undefined;
const theQueue = () => (queue ??= new Queue(roomOn(getDevice())));

/** Jobs with the same task (JobHooks.task) are one run, which keeps its place among the big ones until it's done. */
export const newTask = (files: TFile[], tools: ToolMeta[]): Task =>
	theQueue().task(
		files.map(({ blob }) => blob.size),
		tools
	);

async function runMain(
	id: number,
	tool: ToolMeta,
	files: TFile[],
	params: Params,
	hooks: JobHooks
): Promise<TFile[]> {
	try {
		// The runners of tools that run on the page, loaded with the first such run rather than with the page.
		const { mainRunners } = await import('@tiffin/tools/runners.main');
		const load = mainRunners[tool.id];
		if (!load)
			throw new ToolError(
				phrase("{title} isn't available in this version.", { title: phrase(tool.title) })
			);
		const mod = await load();
		return await mod.run(files, params, {
			signal: hooks.signal,
			progress: paced(hooks.onProgress),
			log: hooks.onLog,
			show: (look) => show(look, hooks),
			keep: hooks.onKeep,
			kept: hooks.kept,
			device: getDevice(),
			assetUrl,
			packsUrl: packsUrl(),
			disk: work?.tab ? work.jobDisk(work.tab, id, work.begun) : undefined
		});
	} catch (e) {
		// Some load more code while they run, such as the PDF reader.
		throw isLoadFailure((e as Error)?.message) ? loadFailure() : e;
	}
}

/** Doesn't wait for a tool on the page that needs a moment to notice that it's stopped. */
function untilStopped<T>(signal: AbortSignal, job: Promise<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		const stop = () => reject(new CancelledError());
		signal.addEventListener('abort', stop, { once: true });
		void job.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
	});
}

/** They go on from the time, as some files of earlier jobs can outlive a refresh. */
let jobs = Date.now();

export const executor: Executor = {
	async run(tool, files, params, hooks) {
		const { signal } = hooks;
		pool ??= new WorkerPool(getDevice().poolSize);
		work ??= await import('#lib/storage/work-files.js').catch(() => undefined);
		if (work) holdWith(work.hold);
		await work?.openTab();
		const id = ++jobs;
		/** Deletes what the job has stored, except its results. */
		const tidy = (results: TFile[] = []) =>
			void work?.endJob(
				id,
				results.map(({ blob }) => blob.stored)
			);
		const releaseFiles = holdFiles(files);
		const bytes = files.reduce((n, f) => n + f.blob.size, 0);
		const onPage = runsOnPage(tool, params);
		const task = hooks.task instanceof Task ? hooks.task : theQueue().task([bytes]);
		let leave = () => {};
		try {
			leave = await theQueue().enter(task, { tool, bytes, worker: !onPage }, hooks);
			signal.throwIfAborted();
			const job = (onPage ? runMain : pool.run.bind(pool))(id, tool, files, params, hooks);
			// It can still store something after it was stopped.
			void job.catch(() => {}).then(() => signal.aborted && tidy());
			const results = await untilStopped(signal, job);
			tidy(results);
			return results;
		} catch (error) {
			tidy();
			throw signal.aborted ? new CancelledError() : error;
		} finally {
			leave();
			releaseFiles();
		}
	}
};
