import { accepts } from './mime';
import type { ToolRegistry } from './registry';
import { combines, resolveParams } from './registry';
import type { Params, TFile, ToolMeta } from './types';
import { CancelledError, ToolError } from './types';
import { phrase, type UiMessage } from './message';

export interface JobHooks {
	signal: AbortSignal;
	onProgress: (fraction: number, message?: UiMessage) => void;
	onLog: (message: UiMessage) => void;
	/** The job has begun. It may have waited for memory, a worker or another heavy job first. */
	onStart?: () => void;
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
	fraction: number;
	message?: UiMessage;
	error?: UiMessage;
}

export interface PipelineEvents {
	onItem?: (state: ItemState) => void;
	onStep?: (stepIndex: number, phase: 'start' | 'done', tool: ToolMeta) => void;
	onProgress?: (overall: number) => void;
	onLog?: (message: UiMessage) => void;
}

export interface PipelineError {
	step: number;
	tool: string;
	file?: string;
	message: UiMessage;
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
}

interface ResolvedStep {
	index: number;
	tool: ToolMeta;
	params: Params;
	onError: 'stop' | 'skip';
	/** Overrides the tool's minFiles (follow-up steps from ToolMeta.then). */
	minFiles?: number;
}

type Segment = { kind: 'map'; steps: ResolvedStep[] } | { kind: 'barrier'; step: ResolvedStep };

function segment(steps: ResolvedStep[]): Segment[] {
	const out: Segment[] = [];
	let run: ResolvedStep[] = [];
	for (const s of steps) {
		if (s.tool.batch === 'map' && !combines(s.tool, s.params)) {
			run.push(s);
		} else {
			if (run.length) out.push({ kind: 'map', steps: run });
			run = [];
			out.push({ kind: 'barrier', step: s });
		}
	}
	if (run.length) out.push({ kind: 'map', steps: run });
	return out;
}

const sizeOf = (files: TFile[]) => files.reduce((n, f) => n + f.blob.size, 0);

function errorMessage(e: unknown): UiMessage {
	if (e instanceof ToolError) return e.description;
	if (e instanceof Error) {
		const hint = (e as { hint?: string }).hint;
		return hint ? `${e.message} ${hint}` : e.message;
	}
	return String(e);
}

/**
 * Run steps over input files.
 * - Consecutive per-file (`map`) steps run item by item (bounded concurrency) so intermediates stay small.
 * - `reduce`/`none` steps, and `map` steps set to `combine`, are barriers that receive every file they accept.
 * - Files a step can't accept pass through unchanged.
 * - Per-file failures are collected; `onError: 'stop'` aborts the whole run instead.
 */
export async function runPipeline(
	steps: PipelineStep[],
	inputs: TFile[],
	opts: PipelineOptions
): Promise<PipelineResult> {
	const started = performance.now();
	const { registry, executor, events = {} } = opts;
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
				minFiles: then.minFiles
			}
		];
	});
	const segments = segment(resolved);
	const errors: PipelineError[] = [];
	const concurrency = Math.max(1, opts.concurrency ?? 2);

	// Progress accounting in "work units": items × steps for map segments, 1 per barrier.
	// After each segment, the remaining total is re-estimated from the actual item count.
	let doneUnits = 0;
	let totalUnits = 0;
	const unitsFrom = (fromSeg: number, items: number) =>
		segments
			.slice(fromSeg)
			.reduce((n, seg) => n + (seg.kind === 'map' ? seg.steps.length * Math.max(items, 1) : 1), 0);
	totalUnits = unitsFrom(0, inputs.length);
	const report = (partial = 0) =>
		events.onProgress?.(Math.min(1, (doneUnits + partial) / Math.max(totalUnits, 1)));

	let current = inputs;
	let fatal: unknown = null;
	/** Set when a step with `onError: 'stop'` fails; surfaces the real error instead of "Cancelled". */
	let stopError: unknown = null;

	try {
		for (let si = 0; si < segments.length; si++) {
			const seg = segments[si]!;
			if (signal.aborted) throw new CancelledError();
			if (seg.kind === 'barrier') {
				current = await runBarrier(seg.step, current);
				doneUnits += 1;
			} else {
				current = await runMapSegment(seg.steps, current);
			}
			totalUnits = doneUnits + unitsFrom(si + 1, current.length);
			report();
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

	async function runBarrier(step: ResolvedStep, files: TFile[]): Promise<TFile[]> {
		const take = files.filter((f) => accepts(step.tool.accepts, f.type));
		const pass = files.filter((f) => !accepts(step.tool.accepts, f.type));
		if (pass.length) logPassed(step.tool, pass.length);
		const min = step.minFiles ?? step.tool.minFiles ?? 1;
		if (take.length < min) {
			events.onLog?.(phrase('{title} skipped: needs at least {min} matching file(s)', { title: phrase(step.tool.title), min }));
			return files;
		}
		events.onStep?.(step.index, 'start', step.tool);
		try {
			const out = await executor.run(step.tool, take, step.params, {
				signal,
				onProgress: (f, m) => {
					report(f);
					if (m) events.onLog?.(m);
				},
				onLog: (m) => events.onLog?.(m)
			});
			events.onStep?.(step.index, 'done', step.tool);
			return [...out, ...pass];
		} catch (e) {
			if (signal.aborted) throw new CancelledError();
			// A failed merge/zip can't be "skipped" per file: the run stops with a clear message.
			errors.push({ step: step.index, tool: step.tool.id, message: errorMessage(e) });
			throw e;
		}
	}

	/** A step that didn't run on a file may have been there to protect it, so that has to show. */
	function logPassed(tool: ToolMeta, count: number) {
		events.onLog?.(phrase('{title}: {count} file(s) passed through unchanged', { title: phrase(tool.title), count }));
	}

	async function runMapSegment(segSteps: ResolvedStep[], files: TFile[]): Promise<TFile[]> {
		const results: TFile[][] = new Array(files.length);
		const passed = new Map<ResolvedStep, number>();
		let next = 0;
		for (const s of segSteps) events.onStep?.(s.index, 'start', s.tool);

		const worker = async () => {
			while (next < files.length) {
				if (signal.aborted) throw new CancelledError();
				const i = next++;
				const file = files[i]!;
				const state: ItemState = { index: i, name: file.name, status: 'running', step: segSteps[0]!.index, fraction: 0 };
				events.onItem?.({ ...state });
				let batch: TFile[] = [file];
				let ok = true;
				for (const s of segSteps) {
					state.step = s.index;
					const nextBatch: TFile[] = [];
					for (const [part, f] of batch.entries()) {
						if (!accepts(s.tool.accepts, f.type)) {
							passed.set(s, (passed.get(s) ?? 0) + 1);
							nextBatch.push(f);
							continue;
						}
						try {
							const out = await executor.run(s.tool, [f], s.params, {
								signal,
								item: { index: i, count: files.length, step: s.index, part: batch.length > 1 ? part : undefined },
								onProgress: (fr, m) => {
									state.fraction = fr;
									state.message = m;
									events.onItem?.({ ...state });
									report(fr);
								},
								onLog: (m) => events.onLog?.(m)
							});
							nextBatch.push(...out);
						} catch (e) {
							if (signal.aborted) throw new CancelledError();
							const message = errorMessage(e);
							errors.push({ step: s.index, tool: s.tool.id, file: f.name, message });
							state.status = 'error';
							state.error = message;
							events.onItem?.({ ...state });
							if (s.onError === 'stop') {
								stopError ??= e;
								controller.abort();
								throw e;
							}
							ok = false;
							break;
						}
					}
					if (!ok) break;
					batch = nextBatch;
					doneUnits += 1;
					report();
				}
				if (ok) {
					results[i] = batch;
					state.status = 'done';
					state.fraction = 1;
					state.message = undefined;
					events.onItem?.({ ...state });
				} else {
					results[i] = [];
					// Count skipped units so overall progress still reaches 100%.
					doneUnits += segSteps.length - segSteps.findIndex((s) => s.index === state.step);
					report();
				}
			}
		};

		const workers = Array.from({ length: Math.min(concurrency, files.length) }, () => worker());
		const settled = await Promise.allSettled(workers);
		const failed = settled.find((r) => r.status === 'rejected');
		if (failed && failed.status === 'rejected') throw failed.reason;
		for (const [s, count] of passed) logPassed(s.tool, count);
		for (const s of segSteps) events.onStep?.(s.index, 'done', s.tool);
		return results.flat();
	}
}
