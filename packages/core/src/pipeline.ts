import { CancelledError, explainError } from './errors';
import { accepts } from './mime';
import type { ToolRegistry } from './registry';
import { combines, resolveParams } from './registry';
import type { Look, Params, TFile, ToolMeta } from './types';
import { phrase, type UiMessage } from './message';

export interface JobHooks {
	signal: AbortSignal;
	/** As in RunContext. */
	onProgress: (fraction: number, message?: UiMessage, stage?: 'prepare') => void;
	onLog: (message: UiMessage, important?: boolean) => void;
	/** Something to look at while waiting. Whoever gets a picture closes it. */
	onShow?: (look: Look) => void;
	/** The job has to wait for its turn, as others are at work. */
	onWait?: () => void;
	/** The job has begun. */
	onStart?: () => void;
	/** The run that the job belongs to, as the executor knows it. */
	task?: unknown;
	/** As `keep` and `kept` in RunContext. */
	onKeep?: (state: unknown) => void;
	kept?: unknown;
	/** Position in the current map segment, independent of completion order and duplicate names. */
	item?: { index: number; count: number; step: number; part?: number };
}

/** Runs one tool invocation (in a worker, on the main thread, or in-process for tests). */
export interface Executor {
	run(tool: ToolMeta, files: TFile[], params: Params, hooks: JobHooks): Promise<TFile[]>;
}

export interface PipelineStep {
	tool: string;
	params?: Params;
	onError?: 'stop' | 'skip';
}

export type ItemStatus = 'queued' | 'running' | 'done' | 'error';

export interface ItemState {
	index: number;
	name: string;
	status: ItemStatus;
	/** Step currently running (index into steps). */
	step: number;
	/** How far the file is through the steps it goes through in one turn. */
	fraction: number;
	message?: UiMessage;
	error?: UiMessage;
}

/** How far a step is. Of several files, big ones count more. */
export interface StepProgress {
	/** Index into steps. */
	step: number;
	fraction: number;
	/** The same for all steps of the group (PipelineEvents.onGroup). */
	together: number;
	/** `together` is no measure of time yet: some of the steps haven't been through a file, and can take much longer. */
	rough?: boolean;
	/** What is going on right now. Never worth keeping: what is comes through onLog. */
	message?: UiMessage;
	/** Something has to come first, such as a download, and this much of it is there. Not part of the step's progress. */
	prepare?: number;
}

export interface PipelineEvents {
	/**
	 * The next steps begin with these files: either one step that takes them all at once, or steps that take `each` file by
	 * itself. A file goes through all of those in one turn, so with several files the steps overlap.
	 */
	onGroup?: (group: { steps: number[]; files: string[]; each: boolean }) => void;
	onItem?: (state: ItemState) => void;
	/**
	 * A step starts with its first file, and is done with its last one. `skipped`: none of the files was for it. `failed`:
	 * nothing came of it, so the run ends there. A follow-up (ToolMeta.then) starts the same step again as another tool.
	 */
	onStep?: (stepIndex: number, phase: 'start' | 'done' | 'skipped' | 'failed', tool: ToolMeta) => void;
	onProgress?: (progress: StepProgress) => void;
	onLog?: (message: UiMessage, important?: boolean) => void;
	/**
	 * A step didn't run on files that came to it. It may have been there to protect them, so that has to show. A newer
	 * warning with the same `id` replaces it.
	 */
	onWarning?: (id: number, message: UiMessage) => void;
	onShow?: (look: Look) => void;
	/** Work is finished that a new run can go on from. Replaces the checkpoint before. */
	onCheckpoint?: (checkpoint: Checkpoint) => void;
}

/** Finished work, to go on from in another run of the same steps. */
export interface Checkpoint {
	/** How many steps are finished. */
	finished: number;
	/** The settings of so many steps are in these files. Those of later ones can change before the run goes on. */
	settled: number;
	/** What the finished steps made: the files for the next one. */
	files: TFile[];
	/** What the next steps have already made of some of these files. */
	made: (TFile[] | undefined)[];
	/** How many files each of those steps has let through unchanged meanwhile. */
	passed: number[];
	errors: PipelineError[];
	/** Where to go on, counting follow-ups. */
	at: number;
	/** How far the next step has come with these files (RunContext.keep). */
	begun?: Begun[];
}

export interface Begun {
	/** Which of the files it is, unless the step takes them all at once. */
	item?: number;
	/** The settings. With others, it's worth nothing. */
	params: Params;
	/** Plain data, as in JSON. */
	state: unknown;
}

export interface PipelineError {
	step: number;
	tool: string;
	file?: string;
	/** Which of the files that came to the group it was, also under a new name. */
	item?: number;
	message: UiMessage;
	/** What the browser or an engine said, when nobody wrote the error for people. */
	technical?: string;
}

export interface PipelineResult {
	files: TFile[];
	errors: PipelineError[];
	inputBytes: number;
	outputBytes: number;
	durationMs: number;
}

export interface PipelineOptions {
	registry: ToolRegistry;
	executor: Executor;
	signal?: AbortSignal;
	events?: PipelineEvents;
	/** Items in flight through per-file steps. */
	concurrency?: number;
	/** Go on from here instead of starting with the first step. */
	from?: Checkpoint;
}

interface ResolvedStep {
	index: number;
	tool: ToolMeta;
	params: Params;
	onError: 'stop' | 'skip';
	/** From ToolMeta.then: part of the step before it. Overrides the tool's minFiles. */
	follows?: { minFiles?: number };
}

type Segment = { kind: 'map'; steps: ResolvedStep[] } | { kind: 'barrier'; step: ResolvedStep };

/** `cut`: a segment ends before this step. */
function segment(steps: ResolvedStep[], cut?: ResolvedStep): Segment[] {
	const out: Segment[] = [];
	let run: ResolvedStep[] = [];
	const close = () => {
		if (run.length) out.push({ kind: 'map', steps: run });
		run = [];
	};
	for (const s of steps) {
		if (s === cut) close();
		if (s.tool.batch === 'map' && !combines(s.tool, s.params)) {
			run.push(s);
		} else {
			close();
			out.push({ kind: 'barrier', step: s });
		}
	}
	close();
	return out;
}

const sizeOf = (files: TFile[]) => files.reduce((n, f) => n + f.blob.size, 0);
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

/** Combining what was converted is quick next to converting it: this share of the step. */
const FOLLOW_UP = 0.1;

/**
 * Run steps over input files.
 * - Consecutive per-file (`map`) steps run item by item (bounded concurrency) so intermediates stay small.
 * - `reduce`/`none` steps, and `map` steps set to `combine`, are barriers that receive every file they accept.
 * - Files a step can't accept pass through unchanged.
 * - Per-file failures are collected; `onError: 'stop'` aborts the whole run instead.
 * - What is finished is handed out as a checkpoint, and `from` goes on from one.
 */
export async function runPipeline(
	steps: PipelineStep[],
	inputs: TFile[],
	opts: PipelineOptions
): Promise<PipelineResult> {
	const started = performance.now();
	const { registry, executor, events = {}, from } = opts;
	const outer = opts.signal;
	const controller = new AbortController();
	const abort = () => controller.abort();
	if (outer?.aborted) throw new CancelledError();
	outer?.addEventListener('abort', abort, { once: true });
	const signal = controller.signal;

	const resolved: ResolvedStep[] = steps.flatMap((s, index) => {
		const tool = registry.require(s.tool);
		const params = resolveParams(tool.params, s.params ?? {});
		const step: ResolvedStep = { index, tool, params, onError: s.onError ?? 'skip' };
		// ToolMeta.then: a follow-up (e.g. merge after converting) that counts as part of this step.
		const then = tool.then && params[tool.then.when] === true ? tool.then : null;
		if (!then) return [step];
		const next = registry.require(then.tool);
		return [
			step,
			{
				index,
				tool: next,
				params: resolveParams(next.params, then.params ?? {}),
				onError: step.onError,
				follows: { minFiles: then.minFiles }
			}
		];
	});
	const concurrency = Math.max(1, opts.concurrency ?? 2);
	const errors: PipelineError[] = [...(from?.errors ?? [])];
	/** The next step to run, as an index into `resolved`. */
	let at = from?.at ?? 0;
	let current = from?.files ?? inputs;
	let { made, passed } = from ?? { made: [], passed: [] };

	/** What a new run can go on from: at first only the files. */
	let checkpoint: Checkpoint = from ?? { at, finished: 0, settled: 0, files: inputs, made, passed, errors: [] };
	const begun = new Map<number | undefined, Begun>(from?.begun?.map((one) => [one.item, one]));

	let fatal: unknown = null;
	/** Set when a step with `onError: 'stop'` fails; surfaces the real error instead of "Cancelled". */
	let stopError: unknown = null;

	try {
		const rest = resolved.slice(at);
		// Files that are already made have gone through these steps and no others.
		const cut = made.length ? rest.find((s) => s.follows || s.index >= from!.settled) : undefined;
		for (const seg of segment(rest, cut)) {
			if (signal.aborted) throw new CancelledError();
			if (seg.kind === 'barrier') {
				current = await runBarrier(seg.step, current);
				at += 1;
			} else {
				current = await runMapSegment(seg.steps, current);
				at += seg.steps.length;
			}
			made = passed = [];
			// Every file failed, so there is nothing for the next step.
			if (!current.length && errors.length) break;
			keep(at, current);
		}
	} catch (e) {
		fatal = e;
	} finally {
		outer?.removeEventListener('abort', abort);
	}
	if (fatal) {
		if (stopError) throw stopError;
		if (signal.aborted || (fatal instanceof Error && fatal.name === 'AbortError')) throw new CancelledError();
		throw fatal;
	}

	return {
		files: current,
		errors,
		inputBytes: sizeOf(inputs),
		outputBytes: sizeOf(current),
		durationMs: performance.now() - started
	};

	/** `next` can start from these files. */
	function keep(next: number, files: TFile[], done?: Pick<Checkpoint, 'settled' | 'made' | 'passed'>) {
		const step = resolved[next];
		if (!step || !files.length) return;
		const settled = (resolved[next - 1]?.index ?? -1) + 1;
		if (next !== checkpoint.at) begun.clear();
		checkpoint = { at: next, finished: step.index, files, errors: [...errors], settled, made: [], passed: [], ...done };
		tell();
	}

	function tell() {
		events.onCheckpoint?.({ ...checkpoint, begun: begun.size ? [...begun.values()] : undefined });
	}

	/** Lets a job keep what it has done so far, if it works on a file of the checkpoint and not with a password. */
	function keeping(next: number, item?: number): Pick<JobHooks, 'kept' | 'onKeep'> {
		const { tool, params } = resolved[next]!;
		if (next !== checkpoint.at || tool.params.some(({ id, secret }) => secret && params[id])) return {};
		const before = begun.get(item);
		return {
			kept: before && JSON.stringify(before.params) === JSON.stringify(params) ? before.state : undefined,
			onKeep(state) {
				if (signal.aborted) return;
				begun.set(item, { item, params, state });
				tell();
			}
		};
	}

	function failed(step: ResolvedStep, e: unknown, which: Pick<PipelineError, 'file' | 'item'> = {}): PipelineError {
		const error = { step: step.index, tool: step.tool.id, ...which, ...explainError(e) };
		errors.push(error);
		return error;
	}

	function warn(step: ResolvedStep, message: UiMessage) {
		events.onWarning?.(resolved.indexOf(step), message);
	}
	function warnPassed(step: ResolvedStep, count: number) {
		warn(step, phrase('{title}: {count} file(s) passed through unchanged', { title: phrase(step.tool.title), count }));
	}

	async function runBarrier(step: ResolvedStep, files: TFile[]): Promise<TFile[]> {
		const { index, tool, follows } = step;
		const take = files.filter((f) => accepts(tool.accepts, f.type));
		const pass = files.filter((f) => !accepts(tool.accepts, f.type));
		if (pass.length) warnPassed(step, pass.length);
		const min = follows?.minFiles ?? tool.minFiles ?? 1;
		if (take.length < min) {
			const message = phrase('{title} skipped: needs at least {min} matching file(s)', { title: phrase(tool.title), min });
			if (follows) events.onLog?.(message);
			else warn(step, message);
			events.onStep?.(index, follows ? 'done' : 'skipped', tool);
			return files;
		}
		let done = 0;
		const tick = (message?: UiMessage, prepare?: number) => {
			const fraction = follows ? 1 - FOLLOW_UP * (1 - done) : done;
			events.onProgress?.({ step: index, fraction, together: fraction, message, prepare });
		};
		events.onGroup?.({ steps: [index], files: take.map((f) => f.name), each: false });
		events.onStep?.(index, 'start', tool);
		tick();
		try {
			const out = await executor.run(tool, take, step.params, {
				signal,
				...keeping(resolved.indexOf(step)),
				onProgress(fraction, message, stage) {
					if (!stage) done = Math.min(1, fraction);
					tick(message, stage && fraction);
				},
				onLog: (...line) => events.onLog?.(...line),
				onShow: events.onShow
			});
			done = 1;
			tick();
			events.onStep?.(index, 'done', tool);
			return [...out, ...pass];
		} catch (e) {
			if (signal.aborted) throw new CancelledError();
			// A failed merge/zip can't be "skipped" per file: the run stops with a clear message.
			failed(step, e);
			events.onStep?.(index, 'failed', tool);
			throw e;
		}
	}

	async function runMapSegment(segSteps: ResolvedStep[], files: TFile[]): Promise<TFile[]> {
		const results = files.map((_, i) => made[i]);
		const waiting = results.filter((r) => !r).length;
		// A big file takes longer, but the smallest takes some time, too.
		const sizes = files.map((f) => f.blob.size + sizeOf(files) / files.length / 10 + 1);
		const total = sum(sizes);
		const last = segSteps.at(-1)!;
		const next = resolved[at + segSteps.length];
		const track = segSteps.map((step, k) => ({
			step,
			/** Files it doesn't take: all so far, and those of files that are through with every step. */
			passed: passed[k] ?? 0,
			settled: passed[k] ?? 0,
			/** How much of each file has been through the step. */
			through: results.map((r): number => (r ? 1 : 0)),
			/** Files that still have to go through it. */
			open: waiting,
			outcome: (results.some((r) => r?.length) ? 'done' : undefined) as 'skipped' | 'failed' | 'done' | undefined,
			begun: false,
			ms: 0,
			bytes: 0,
			/** Its follow-up comes with enough files, and the step isn't done before. */
			more: step === last && !!next?.follows && files.length >= (next.follows.minFiles ?? next.tool.minFiles ?? 1)
		}));
		/** Files that a tool works on now, and which of those wait for something such as a download. */
		const busy = new Set<number>();
		const preparing = new Set<number>();

		const tick = (k: number, message?: UiMessage, prepare?: number) => {
			const shares = track.map((t) => (t.more ? 1 - FOLLOW_UP : 1) * (sum(t.through.map((f, i) => f * sizes[i]!)) / total));
			// Once every step has worked on a file, their speeds say how much of the time is whose.
			const known = track.every((t) => t.bytes || t.passed) && track.some((t) => t.ms);
			const times = track.map((t) => (known ? t.ms / Math.max(1, t.bytes) : 1));
			const together = sum(shares.map((share, i) => share * times[i]!)) / sum(times);
			const rough = track.length > 1 && !known;
			events.onProgress?.({ step: segSteps[k]!.index, fraction: shares[k]!, together, rough, message, prepare });
		};
		/** A file is through with a step, or never gets there. */
		const leave = (k: number, how?: 'skipped' | 'failed' | 'done') => {
			const t = track[k]!;
			const rank = [undefined, 'skipped', 'failed', 'done'] as const;
			if (rank.indexOf(how) > rank.indexOf(t.outcome)) t.outcome = how;
			t.open--;
			if (!t.open && t.outcome && !(t.outcome === 'done' && t.more)) events.onStep?.(t.step.index, t.outcome, t.step.tool);
		};

		async function turn(i: number): Promise<TFile[]> {
			const file = files[i]!;
			const state: ItemState = { index: i, name: file.name, status: 'running', step: segSteps[0]!.index, fraction: 0 };
			const tell = () => events.onItem?.({ ...state });
			const skips = track.map(() => 0);
			let batch: TFile[] = [file];
			tell();
			for (const [k, t] of track.entries()) {
				const { step } = t;
				state.step = step.index;
				state.message = undefined;
				const out: TFile[] = [];
				let ran = false;
				for (const [part, f] of batch.entries()) {
					if (!accepts(step.tool.accepts, f.type)) {
						skips[k]!++;
						warnPassed(step, ++t.passed);
						out.push(f);
						continue;
					}
					ran = true;
					if (!t.begun) {
						t.begun = true;
						events.onStep?.(step.index, 'start', step.tool);
						tick(k);
					}
					let since = performance.now();
					try {
						const made = await executor.run(step.tool, [f], step.params, {
							signal,
							// One file has each step to itself. Of several, only the first step works on what's in the checkpoint.
							...(files.length === 1 || !k ? keeping(at + k, files.length === 1 ? part : i) : {}),
							item: { index: i, count: files.length, step: step.index, part: batch.length > 1 ? part : undefined },
							onStart() {
								since = performance.now();
								busy.add(i);
							},
							onProgress(fraction, message, stage) {
								busy.add(i);
								state.message = message;
								if (stage) {
									preparing.add(i);
									tell();
									// While another file is worked on, that's what there is to show.
									if (preparing.size === busy.size) tick(k, message, fraction);
									return;
								}
								preparing.delete(i);
								t.through[i] = Math.max(t.through[i]!, (part + Math.min(1, fraction)) / batch.length);
								state.fraction = (k + t.through[i]!) / track.length;
								tell();
								tick(k, message);
							},
							onLog: (...line) => events.onLog?.(...line),
							onShow: events.onShow
						});
						out.push(...made);
					} catch (e) {
						if (signal.aborted) throw new CancelledError();
						const { message } = failed(step, e, { file: f.name, item: i });
						state.status = 'error';
						state.error = message;
						tell();
						if (step.onError === 'stop') {
							stopError ??= e;
							events.onStep?.(step.index, 'failed', step.tool);
							controller.abort();
							throw e;
						}
						// What the file won't go through any more counts too, so that progress still reaches the end.
						for (const later of track.slice(k)) later.through[i] = 1;
						tick(k);
						for (let j = k; j < track.length; j++) leave(j, j === k ? 'failed' : undefined);
						return [];
					} finally {
						preparing.delete(i);
						busy.delete(i);
						t.ms += performance.now() - since;
						t.bytes += f.blob.size || 1;
					}
				}
				batch = out;
				t.through[i] = 1;
				state.fraction = (k + 1) / track.length;
				tick(k);
				leave(k, ran ? 'done' : 'skipped');
				// A single file has each step to itself, so each is worth keeping.
				if (files.length === 1 && step !== last) keep(at + k + 1, batch);
			}
			for (const [k, t] of track.entries()) t.settled += skips[k]!;
			state.status = 'done';
			state.message = undefined;
			tell();
			return batch;
		}

		events.onGroup?.({ steps: segSteps.map((s) => s.index), files: files.map((f) => f.name), each: true });
		for (const [i, result] of results.entries()) {
			if (!result) continue;
			const { name } = files[i]!;
			const why = (e: PipelineError) => e.item === i && segSteps.some(({ index }) => index === e.step);
			const error = result.length ? undefined : errors.find(why)?.message;
			events.onItem?.({ index: i, name, status: error ? 'error' : 'done', step: last.index, fraction: 1, error });
		}
		if (!files.length) for (const s of segSteps) events.onStep?.(s.index, 'skipped', s.tool);

		let upcoming = 0;
		const worker = async () => {
			while (upcoming < files.length) {
				if (signal.aborted) throw new CancelledError();
				const i = upcoming++;
				if (results[i]) continue;
				results[i] = await turn(i);
				if (files.length > 1) begun.delete(i);
				// With nothing made yet, all of them can as well start again.
				if (files.length > 1 && results.some((r) => r?.length))
					keep(at, files, { settled: last.index + 1, made: [...results], passed: track.map((t) => t.settled) });
			}
		};
		const workers = Array.from({ length: Math.min(concurrency, files.length) }, () => worker());
		const settled = await Promise.allSettled(workers);
		const rejected = settled.find((r) => r.status === 'rejected');
		if (rejected) throw rejected.reason;
		return results.flatMap((r) => r ?? []);
	}
}
