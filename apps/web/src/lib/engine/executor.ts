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

let device: DeviceInfo | null = null;
export function getDevice(): DeviceInfo {
	device ??= detectDevice();
	return device;
}

/** Loads with the first job, not with the page: it looks after results too large for memory. */
let work: typeof import('#lib/storage/work-files.js') | undefined;

/** FIFO gate: waits until `amount` fits under `capacity` (a single oversized job may run alone). */
class Gate {
	private used = 0;
	private waiters: { amount: number; resolve: () => void }[] = [];
	constructor(private capacity: number) {}

	private fits(amount: number) {
		return this.used === 0 || this.used + amount <= this.capacity;
	}

	async acquire(amount: number, { signal, onWait }: JobHooks): Promise<() => void> {
		if (signal.aborted) throw new CancelledError();
		if (!this.waiters.length && this.fits(amount)) {
			this.used += amount;
		} else {
			onWait?.();
			// drain() adds `amount` to `used` when it admits this waiter.
			await new Promise<void>((resolve, reject) => {
				const w = { amount, resolve };
				this.waiters.push(w);
				signal.addEventListener(
					'abort',
					() => {
						const i = this.waiters.indexOf(w);
						if (i >= 0) {
							this.waiters.splice(i, 1);
							reject(new CancelledError());
						}
					},
					{ once: true }
				);
			});
		}
		let released = false;
		return () => {
			if (released) return;
			released = true;
			this.used -= amount;
			this.drain();
		};
	}

	private drain() {
		while (this.waiters.length && this.fits(this.waiters[0]!.amount)) {
			const next = this.waiters.shift()!;
			this.used += next.amount;
			next.resolve();
		}
	}
}

/** Messages posted back by tool.worker.ts. */
interface WorkerReply {
	type: 'progress' | 'log' | 'show' | 'disk' | 'done' | 'error';
	id: number;
	fraction?: number;
	message?: UiMessage;
	stage?: 'prepare';
	look?: Look;
	files?: TFile[];
	/** The names of those that are files in private storage (work-files.ts). */
	stored?: (string | undefined)[];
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

class WorkerPool {
	private slots: Slot[] = [];
	private jobs = new Map<number, Job>();
	private waiting: ((s: Slot) => void)[] = [];
	private nextId = 1;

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

	private acquire({ onWait }: JobHooks): Promise<Slot> {
		const free = this.slots.find((s) => !s.busy);
		if (free) {
			free.busy = true;
			return Promise.resolve(free);
		}
		if (this.slots.length < this.size) {
			const s = this.spawn();
			s.busy = true;
			return Promise.resolve(s);
		}
		onWait?.();
		return new Promise((resolve) => this.waiting.push(resolve));
	}

	private release(slot: Slot) {
		const next = this.waiting.shift();
		if (next && this.slots.includes(slot)) next(slot);
		else if (next) {
			const s = this.spawn();
			s.busy = true;
			next(s);
		} else slot.busy = false;
	}

	private remove(slot: Slot) {
		slot.worker.terminate();
		this.slots = this.slots.filter((s) => s !== slot);
	}

	private crash(slot: Slot, message: string | undefined, didNotLoad = false) {
		for (const [id, job] of this.jobs) {
			if (job.slot !== slot) continue;
			this.jobs.delete(id);
			void work?.endJob(id);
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
		const next = this.waiting.shift();
		if (next) {
			const s = this.spawn();
			s.busy = true;
			next(s);
		}
	}

	private onMessage(msg: WorkerReply) {
		const job = this.jobs.get(msg.id);
		if (msg.look) return show(msg.look, job?.hooks);
		if (!job) return;
		if (msg.type === 'progress') job.hooks.onProgress(msg.fraction ?? 0, msg.message, msg.stage);
		else if (msg.type === 'log') job.hooks.onLog(msg.message ?? '');
		else if (msg.type === 'disk') work?.workBegun();
		else if (msg.type === 'done' || msg.type === 'error') {
			this.jobs.delete(msg.id);
			this.release(job.slot);
			void work?.endJob(msg.id, msg.stored);
			msg.files?.forEach((file, i) => (file.blob.stored = msg.stored?.[i]));
			if (msg.type === 'done') job.resolve(msg.files ?? []);
			else if (msg.error?.name === 'AbortError') job.reject(new CancelledError());
			else if (isLoadFailure(msg.error?.message)) job.reject(loadFailure());
			else job.reject(thrown(msg.error!));
		}
	}

	async run(tool: ToolMeta, files: TFile[], params: Params, hooks: JobHooks): Promise<TFile[]> {
		const slot = await this.acquire(hooks);
		if (hooks.signal.aborted) {
			this.release(slot);
			throw new CancelledError();
		}
		hooks.onStart?.();
		const id = this.nextId++;
		return new Promise<TFile[]>((resolve, reject) => {
			this.jobs.set(id, { resolve, reject, hooks, slot });
			hooks.signal.addEventListener(
				'abort',
				() => {
					const job = this.jobs.get(id);
					if (!job) return;
					if (tool.heavy) {
						// WASM calls can't be interrupted: stop the worker and start a fresh one later.
						this.jobs.delete(id);
						this.remove(slot);
						this.release(slot);
						void work?.endJob(id);
						reject(new CancelledError());
					} else slot.worker.postMessage({ type: 'cancel', id });
				},
				{ once: true }
			);
			slot.worker.postMessage({
				type: 'run',
				id,
				tool: tool.id,
				files,
				params,
				device: getDevice(),
				assets: assetUrl('/'),
				packs: packsUrl(),
				tab: work?.tab,
				stored: files.map((file) => file.blob.stored)
			});
		});
	}
}

let pool: WorkerPool | null = null;
let memory: Gate | null = null;
const heavyGate = new Gate(1);

async function runMain(
	tool: ToolMeta,
	files: TFile[],
	params: Params,
	hooks: JobHooks
): Promise<TFile[]> {
	hooks.onStart?.();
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
			device: getDevice(),
			assetUrl,
			packsUrl: packsUrl(),
			disk: work?.pageDisk
		});
	} catch (e) {
		// Some load more code while they run, such as the PDF reader.
		throw isLoadFailure((e as Error)?.message) ? loadFailure() : e;
	}
}

export const executor: Executor = {
	async run(tool, files, params, hooks) {
		const d = getDevice();
		pool ??= new WorkerPool(d.poolSize);
		memory ??= new Gate(d.memoryBudget);
		const inputBytes = files.reduce((n, f) => n + f.blob.size, 0);
		const need = Math.min(
			d.memoryBudget,
			Math.max(8 * 1024 * 1024, inputBytes * (tool.memoryFactor ?? 3))
		);
		if (inputBytes * (tool.memoryFactor ?? 3) > d.memoryBudget) {
			hooks.onLog(
				'This is a large job for this device — it will run on its own to stay within memory.'
			);
		}
		work ??= await import('#lib/storage/work-files.js').catch(() => undefined);
		if (work) holdWith(work.hold);
		const releaseMemory = await memory.acquire(need, hooks);
		const releaseFiles = holdFiles(files);
		let releaseHeavy = () => {};
		try {
			if (tool.heavy) releaseHeavy = await heavyGate.acquire(1, hooks);
			return runsOnPage(tool, params)
				? await runMain(tool, files, params, hooks)
				: await pool.run(tool, files, params, hooks);
		} finally {
			releaseHeavy();
			releaseFiles();
			releaseMemory();
		}
	}
};
