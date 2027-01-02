import {
	explainError,
	formatBytes,
	phrase,
	renderMessage,
	uiLabel,
	type Checkpoint,
	type Executor,
	type ItemState,
	type JobHooks,
	type Look,
	type PipelineError,
	type PipelineEvents,
	type PipelineStep,
	type StepProgress,
	type TFile,
	type ToolRegistry,
	type UiMessage
} from '@tiffin/core';

import { meetsSizeTarget } from '@tiffin/tools/lib/byte-limits';
import { onceSure } from './going';
import type { Task } from './queue';
import type { Sample, Shown } from './time-left';
import { catalogue } from '#lib/catalogue.js';
import { timeLeftText } from '#lib/run/texts.js';
import { isLoadFailure, loadFailure } from '#lib/offline.js';
import { holdSteps } from '#lib/storage/held-files.js';
import { stats } from '#lib/stores/stats.svelte.js';
import { prefs } from '#lib/stores/prefs.svelte.js';
import { install } from '#lib/stores/install.svelte.js';

export type RunStatus = 'idle' | 'running' | 'done' | 'error' | 'cancelled';

export interface StepState {
	/** The tool at work, which changes for a follow-up such as combining. */
	tool: string;
	title: string;
	phase: 'waiting' | 'running' | 'done' | 'skipped' | 'failed' | 'stopped';
	/** How much is done, 0 to 1. */
	share: number;
	/** How long it took. Steps that take turns on several files have no time of their own. */
	ms?: number;
}

export interface RunNote {
	/** Since the start. */
	at: number;
	text: UiMessage;
	/** A tool says what it did or found, and that can matter for the result. */
	finding?: boolean;
	/** A newer one with the same number replaces it. */
	warning?: number;
}

export interface RunOptions {
	recipe?: boolean;
	/** The tools the steps use. Default: the whole catalogue, loaded on demand. */
	registry?: ToolRegistry;
	sample?: boolean;
	executor?: Executor;
	/** It's in the queue: its first job works, or waits for its turn. */
	onEnter?: () => void;
}

let engine: typeof import('./engine.js') | undefined;
/** What runs tools. Ask for it as soon as there are files, so that nobody waits for it. */
export const loadEngine = async () => (engine ??= await import('./engine.js'));

const COMPRESSORS = new Set(['pdf.compress', 'image.compress', 'image.resize', 'archive.zip']);
const SENSITIVE = new Set([
	'pdf.unlock',
	'pdf.redact',
	'image.signature',
	'image.passport',
	'image.areas',
	'image.blur-faces'
]);

/** A run that ends sooner only shows in its button. */
const BRIEF = 1000;
/** So many seconds of work are worth a question before they are thrown away. */
const PRECIOUS = 30;
/** Even in hidden tabs, timers go off once a minute. After a longer silence the computer was asleep. */
const ASLEEP = 150_000;
/** How many lines of what is heard are shown. */
const LINES = 3;
/** Screen readers hear how far a step is after each quarter, but not one right after the other. */
const QUIET = 10_000;

/** What a refresh doesn't change. The rest begins anew, or the next job says it again. */
const LASTING = [
	...([
		'status',
		'shown',
		'waiting',
		'queued',
		'steps',
		'at',
		'files',
		'percent',
		'items',
		'look'
	] as const),
	...(['notes', 'warnings', 'results', 'canRecommend', 'errors', 'error', 'technical'] as const),
	...(['kept', 'saved', 'again', 'inputBytes', 'outputBytes', 'durationMs', 'bell'] as const),
	...(['milestone', 'told', 'counted', 'listed', 'failed', 'began', 'number', 'secret'] as const)
];
/** A run as plain data, with files in it. */
export type SavedRun = Record<(typeof LASTING)[number], unknown>;

export class RunState {
	status = $state<RunStatus>('idle');
	/** It takes long enough to be shown. */
	shown = $state(false);
	/** It waits for the person, to check something for example. */
	waiting = $state(false);
	/** It waits for its turn: other tasks are at work, and nothing of this one is. */
	queued = $state(false);
	/** The page was refreshed, and the step at work had to begin again. */
	again = $state(false);
	steps = $state<StepState[]>([]);
	/** The steps at work: several when more than one file goes through them, each file through all of them in turn. */
	at = $state.raw<number[]>([]);
	/** How many files take turns in these steps. */
	files = $state(1);
	/** Of the steps at work. */
	percent = $state(0);
	/** Whole minutes these steps still take, 0 for less than one, or null while nobody can tell. */
	minutes = $state<number | null>(null);
	/** What is going on right now. */
	message = $state.raw<UiMessage>();
	/** Something comes first, such as a download, and this much of it is there. */
	preparing = $state<number | null>(null);
	/** Something real to look at. */
	look = $state.raw<Look | null>(null);
	items = $state<ItemState[]>([]);
	/** What is worth reading later. */
	notes = $state.raw<RunNote[]>([]);
	/** What nobody should miss: files that a step didn't run on, and what a tool calls important. */
	warnings = $state.raw<Record<string, UiMessage>>({});
	/** For screen readers: the start, new steps, every quarter and the end. */
	said = $state.raw<UiMessage[]>([]);
	// Replaced wholesale, never mutated: raw state keeps the files plain, so they can go to workers (Download all).
	results = $state.raw<TFile[]>([]);
	canRecommend = $state(false);
	errors = $state<PipelineError[]>([]);
	error = $state<UiMessage | null>(null);
	/** What the browser or an engine said about the error. */
	technical = $state<string>();
	/** What is finished, to go on from or to save. */
	kept = $state.raw<Checkpoint>();
	/** It has been saved, so it can't be lost any more. */
	saved = $state(false);
	inputBytes = $state(0);
	outputBytes = $state(0);
	durationMs = $state(0);
	/** How long it has been working, not counting an earlier try. */
	seconds = $state(0);
	/** A message when it's over (lib/run/bell.ts). */
	bell = $state<'offered' | 'on' | 'blocked'>();
	/** What it was the first time for (recordSuccess), for the result card. */
	milestone = $state<string>();
	/** One of its steps got a password. Nobody knows that before its tools are here. */
	secret = $state<boolean>();
	/** What it was at when somebody was last told about it (TaskWatch.svelte), so that they don't hear it twice. */
	told?: string;
	/** It was done before a refresh, but that wasn't stored yet. So it runs once more, and doesn't count again. */
	counted = false;

	private controller: AbortController | null = null;
	/** Its place in the queue. */
	private task: Task | undefined;
	/** Lower than that of every task that was started later. */
	number = 0;
	private timer: ReturnType<typeof setInterval> | undefined;
	private soon: ReturnType<typeof setTimeout> | undefined;
	private started = 0;
	private heard = 0;
	/** Since when the clock stands still, because the run waits for the person or for its turn. */
	private paused: number | null = null;
	/** Since when no job works, though one is waiting. Mostly that one begins right after the one before. */
	private idle: number | null = null;
	/** `items` are the files of the steps at work, after those that failed in earlier ones. */
	private listed = false;
	private failed = 0;
	private began: (number | undefined)[] = [];
	/** Since when the steps at work move, and how fast. */
	private samples: Sample[] = [];
	private estimate: Shown | null = null;
	private quarter = 0;
	private spoke = 0;

	get running(): boolean {
		return this.status === 'running';
	}

	/** Nobody should lose this much work by a slip: what is going on, or what is kept of it. */
	get precious(): boolean {
		return this.running
			? this.seconds >= PRECIOUS
			: !!this.kept && !this.saved && this.durationMs >= PRECIOUS * 1000;
	}

	/** Files that are still needed (holdFiles): the results, or what there is to go on from or to save. */
	get holds(): TFile[] {
		const { files = [], made = [] } = this.kept ?? {};
		return [...this.results, ...files, ...made.flatMap((files) => files ?? [])];
	}

	/** Files that have been through all the steps at work. */
	get through(): number {
		return this.items.filter((item) => item.status === 'done').length;
	}

	/** Milliseconds since the start, without the time the run waited or the computer was asleep. */
	private get elapsed(): number {
		return (this.paused ?? performance.now()) - this.started;
	}

	private note(text: UiMessage, more: Pick<RunNote, 'finding' | 'warning'> = {}) {
		this.notes = [...this.notes.slice(-499), { at: this.elapsed, text, ...more }];
	}

	private say(...text: UiMessage[]) {
		this.said = text;
		this.spoke = performance.now();
	}

	async start(steps: PipelineStep[], files: TFile[], opts: RunOptions = {}): Promise<boolean> {
		this.reset();
		this.started = performance.now();
		this.inputBytes = files.reduce((n, f) => n + f.blob.size, 0);
		const size = formatBytes(this.inputBytes);
		this.note(
			files.length === 1
				? phrase('Working on 1 file ({size}) — on this device, 0 bytes sent', { size })
				: phrase('Working on {count} files ({size}) — on this device, 0 bytes sent', {
						count: files.length,
						size
					})
		);
		return this.run(steps, files, opts);
	}

	/** Does the rest of a run that failed or was stopped. Later steps can have other settings by now. */
	async resume(steps: PipelineStep[], files: TFile[], opts: RunOptions = {}): Promise<boolean> {
		const { kept } = this;
		if (!kept || this.running) return false;
		this.started = performance.now() - this.durationMs;
		this.note(this.error ?? uiLabel('Stopped'));
		if (this.technical) this.note(phrase('{technical}', { technical: this.technical }));
		this.error = null;
		this.technical = undefined;
		this.errors = [];
		this.at = [];
		// A step that starts again has a time of its own, unless a part of it is done.
		if (!kept.made.length && !kept.begun) this.began.length = kept.finished;
		// The steps that start again list their files anew.
		if (this.listed) this.items = this.items.slice(0, this.failed);
		return this.run(steps, files, opts, kept);
	}

	save(): SavedRun {
		const saved = Object.fromEntries(LASTING.map((key) => [key, this[key]])) as SavedRun;
		// The next picture is there soon. The next words can take a while.
		if (this.look?.kind === 'picture') saved.look = null;
		return this.controller ? { ...saved, durationMs: this.elapsed } : saved;
	}

	/**
	 * A run from before a refresh, as it was. If it was at work, carryOn() does the rest. After a crash, somebody has to
	 * press a button for that: it may have been the reason.
	 */
	static revive(saved: SavedRun, crashed: boolean): RunState {
		const run = new RunState();
		for (const key of LASTING) if (key in saved) Object.assign(run, { [key]: saved[key] });
		if (/^(done|error|cancelled)$/.test(run.status)) return run;
		if (!run.running) throw new Error(`What is “${run.status}”?`);
		run.started = performance.now() - run.durationMs;
		if (crashed) {
			run.end('cancelled', { message: uiLabel('The tool stopped unexpectedly.') });
			return run;
		}
		const { finished = 0, made = [], begun } = run.kept ?? {};
		for (const item of run.items) if (item.status === 'running') item.status = 'queued';
		if (made.length || begun) return run;
		// Nothing is kept of the steps at work, so they begin again.
		run.again ||= run.percent > 0 || !(run.queued || run.waiting);
		run.percent = 0;
		run.look = null;
		run.began.length = Math.min(run.began.length, finished);
		for (const [i, step] of run.steps.entries())
			if (i >= finished)
				Object.assign(step, { phase: i === finished ? 'running' : 'waiting', share: 0 });
		if (run.steps.length && !run.at.includes(finished)) run.at = [finished];
		return run;
	}

	/** Goes on after a refresh: after its finished steps, or from the beginning. */
	carryOn(steps: PipelineStep[], files: TFile[], opts: RunOptions = {}): Promise<boolean> {
		const now = performance.now();
		this.started = now - this.durationMs;
		if (this.queued || this.waiting) this.paused = now;
		if (this.again) this.note(uiLabel('The page was refreshed, so this step started again.'));
		// The steps that begin again list their files anew.
		if (this.listed) this.items = this.items.slice(0, this.failed);
		return this.run(steps, files, opts, this.kept, true);
	}

	/** `back`: it was at work before a refresh, and looks as if it still were. */
	private async run(
		steps: PipelineStep[],
		files: TFile[],
		opts: RunOptions,
		from?: Checkpoint,
		back = false
	): Promise<boolean> {
		// Svelte state proxies can't be structured-cloned into workers — hand the engine plain copies.
		steps = $state.snapshot(steps);
		files = files.map((f) => ({ name: f.name, type: f.type, blob: f.blob }));
		const controller = new AbortController();
		this.controller = controller;
		const { signal } = controller;
		const held = holdSteps();
		this.status = 'running';
		this.seconds = 0;
		if (!back) {
			this.shown = false;
			this.bell = undefined;
		}
		this.heard = performance.now();
		const since = this.elapsed;
		this.timer = setInterval(() => {
			this.beat();
			if (this.idle !== null) this.queue(true, this.idle);
			this.seconds = Math.floor((this.elapsed - since) / 1000);
		}, 1000);
		// Going on takes as long as it did before, so there is nothing to wait for.
		this.soon = setTimeout(() => this.show(), from || back ? 0 : BRIEF);
		try {
			const [{ runPipeline, executor, newTask }, { registry }] = await Promise.all([
				loadEngine(),
				opts.registry ? { registry: opts.registry } : catalogue()
			]);
			signal.throwIfAborted();
			const tools = steps.map(({ tool }) => registry.require(tool));
			this.secret = tools.some(({ params }, i) =>
				params.some(({ id, secret }) => secret && steps[i]!.params?.[id])
			);
			const known = back ? steps.length : (from?.finished ?? 0);
			this.steps = tools.map(
				({ id, title }, i) =>
					(i < known && this.steps[i]) || { tool: id, title, phase: 'waiting', share: 0 }
			);
			const left = () => tools.filter((_, i) => /waiting|running/.test(this.steps[i]!.phase));
			const task = newTask(from?.files ?? files, left());
			this.task = task;
			this.number = task.number;
			let metSizeTargets = true;
			const turns = this.turns(signal, task, opts.onEnter);
			const result = await runPipeline(steps, files, {
				registry,
				executor: {
					async run(tool, inputs, params, hooks) {
						const turn = turns(hooks);
						const out = await (opts.executor ?? executor)
							.run(tool, inputs, params, turn.hooks)
							.catch((error: unknown) => {
								if (signal.aborted) throw error;
								return onceSure(error);
							})
							.finally(turn.over);
						held.step(inputs, out);
						signal.throwIfAborted();
						// Check each primary output before later recipe steps (e.g. ZIP) change its size.
						if (out[0] && !meetsSizeTarget(tool.id, params, out[0].blob.size))
							metSizeTargets = false;
						return out;
					}
				},
				signal,
				concurrency: 2,
				events: this.events(signal, steps.length, () => task.left(left())),
				from
			});
			signal.throwIfAborted();
			this.results = result.files;
			// Check the steps that actually ran, not the current (possibly edited) form fields.
			this.canRecommend =
				metSizeTargets &&
				!result.errors.length &&
				!steps.some(({ tool: id, params }) => {
					const tool = registry.require(id);
					return (
						tool.category === 'security' ||
						SENSITIVE.has(id) ||
						tool.params.some((p) => p.secret && (p.required || params?.[p.id]))
					);
				});
			const { errors } = result;
			this.errors = errors;
			this.outputBytes = result.outputBytes;
			const failed = !result.files.length && errors.length;
			// If that was all, it shows as the reason.
			if (!failed || errors.length > 1)
				for (const { file = '', technical } of errors)
					if (technical) this.note(phrase('{file}: {technical}', { file, technical }));
			if (failed) {
				const { message, technical } = errors[0]!;
				this.end('error', { message, technical: errors.length > 1 ? undefined : technical });
				return false;
			}
			this.end('done');
			const unseen = opts.registry?.get(steps[0]?.tool ?? '')?.privateWorkspace;
			if (!opts.sample && !this.counted && !unseen) this.celebrate(steps, files.length, opts);
			return true;
		} catch (e) {
			// A run that was stopped or replaced has nothing more to say.
			if (!signal.aborted)
				this.end('error', explainError(isLoadFailure(String(e)) ? loadFailure() : e));
			return false;
		} finally {
			held.end();
		}
	}

	/** Follows the jobs of a run, to know when it waits for its turn. */
	private turns(signal: AbortSignal, task: Task, onEnter?: () => void) {
		const jobs = { waiting: 0, working: 0 };
		const waits = () => jobs.waiting > 0 && !jobs.working;
		return (hooks: JobHooks) => {
			let now: keyof typeof jobs | undefined;
			const move = (to?: keyof typeof jobs) => {
				if (now) jobs[now]--;
				if (to) jobs[to]++;
				now = to;
			};
			const tell = (to: keyof typeof jobs) => {
				move(to);
				if (!signal.aborted) this.queue(waits());
				onEnter?.();
			};
			return {
				hooks: {
					...hooks,
					task,
					onWait: () => {
						hooks.onWait?.();
						tell('waiting');
					},
					onStart: () => {
						hooks.onStart?.();
						tell('working');
					}
				},
				over: () => {
					move();
					if (!signal.aborted && waits()) this.idle = performance.now();
				}
			};
		};
	}

	private queue(waits: boolean, since?: number) {
		this.idle = null;
		if (waits === this.queued) return;
		this.queued = waits;
		if (waits) this.pause(since);
		else this.go();
		if (this.shown) this.sayWhere();
	}

	/** The clock stands still for as long as the run waits for the person or for its turn. */
	private pause(since = performance.now()) {
		this.paused ??= since;
	}
	private go() {
		if (this.paused === null || this.waiting || this.queued) return;
		this.heard = performance.now();
		this.started += this.heard - this.paused;
		this.paused = null;
	}

	private events(signal: AbortSignal, count: number, onDone: () => void): PipelineEvents {
		/** Several files take turns in several steps, so no step has a name or a time to itself. */
		let overlap = false;
		/** A job that is being stopped can still report. */
		const heard =
			<A extends unknown[]>(report: (...args: A) => void) =>
			(...args: A) => {
				if (signal.aborted) return;
				this.beat();
				report(...args);
			};
		return {
			onGroup: heard(({ steps, files, each }) => {
				overlap = each && files.length > 1 && steps.length > 1;
				this.files = each ? files.length : 1;
				this.listed = each;
				if (each) {
					const failed = this.items.filter((item) => item.status === 'error');
					this.failed = failed.length;
					const step = steps[0]!;
					this.items = [
						...failed,
						...files.map((name, index): ItemState => ({
							index,
							name,
							status: 'queued',
							step,
							fraction: 0
						}))
					];
				}
				if (overlap) this.turnTo(steps);
			}),
			onItem: heard((state) => {
				this.items[this.failed + state.index] = state;
			}),
			onStep: heard((i, phase, tool) => {
				const step = this.steps[i]!;
				if (phase !== 'start') {
					const began = this.began[i];
					step.phase = phase;
					this.again = false;
					onDone();
					if (phase === 'failed') return;
					step.share = 1;
					step.ms = overlap || began === undefined ? undefined : this.elapsed - began;
					return;
				}
				this.began[i] ??= this.elapsed;
				Object.assign(step, { phase: 'running', tool: tool.id, title: tool.title });
				if (overlap || this.at[0] === i) return;
				this.turnTo([i]);
				if (count === 1) return;
				const title = phrase(tool.title);
				this.note(phrase('Step {index}/{count}: {title}', { index: i + 1, count, title }));
			}),
			onProgress: heard((progress) => {
				this.steps[progress.step]!.share = progress.fraction;
				if (overlap) this.move(progress.together, progress);
				else this.move(progress.fraction, { ...progress, rough: false });
			}),
			onLog: heard((message, important) => {
				// Several files can have the same to say.
				if (important) this.warnings = { ...this.warnings, [renderMessage(message)]: message };
				this.note(message, { finding: !important });
			}),
			onWarning: heard((warning, message) => {
				this.warnings = { ...this.warnings, [warning]: message };
				this.notes = this.notes.filter((note) => note.warning !== warning);
				this.note(message, { warning });
			}),
			onShow: (look) => {
				if (!signal.aborted) this.see(look);
				else if (look.kind === 'picture') look.picture.close();
			},
			onCheckpoint: heard((checkpoint) => {
				this.kept = checkpoint;
				this.saved = false;
			})
		};
	}

	/** These steps are at work now. */
	private turnTo(steps: number[]) {
		this.at = steps;
		this.percent = this.quarter = 0;
		this.message = undefined;
		this.preparing = null;
		this.restart();
		this.see(null);
		if (this.shown) this.sayWhere();
	}

	/** The speed is measured from here on: from this share, or else from the first one that comes. */
	private restart(share?: number) {
		this.samples = share === undefined ? [] : [{ at: this.elapsed, share }];
		this.estimate = null;
		this.minutes = null;
	}

	/** How far the steps at work are, or what has to come before they go on. */
	private move(share: number, { message, prepare, rough }: StepProgress) {
		const other = (prepare === undefined) !== (this.preparing === null);
		this.message = message ?? (other ? undefined : this.message);
		this.preparing = prepare ?? null;
		if (prepare !== undefined) return this.restart(share);
		this.samples = rough ? [] : engine!.sampled(this.samples, this.elapsed, share);
		this.percent = Math.max(this.percent, Math.min(99, Math.floor(share * 100)));
		this.reckon();
		const quarter = Math.floor(this.percent / 25);
		if (!this.shown || quarter <= this.quarter) return;
		this.quarter = quarter;
		if (performance.now() - this.spoke < QUIET) return;
		this.say(`${this.percent}%`, ...(this.minutes === null ? [] : [timeLeftText(this.minutes)]));
	}

	private reckon() {
		if (!engine || this.preparing !== null || this.paused !== null) return;
		const now = this.elapsed;
		const left = engine.timeLeft(this.samples, now, this.estimate !== null);
		this.estimate = engine.steady(this.estimate, left, now);
		this.minutes = this.estimate?.minutes ?? null;
	}

	private see(look: Look | null) {
		const before = this.look;
		if (before?.kind === 'picture') before.picture.close();
		if (look?.kind !== 'words') return void (this.look = look);
		const first = look.lines[0]?.at ?? Infinity;
		const known = before?.kind === 'words' ? before.lines.filter(({ at }) => at < first) : [];
		this.look = { kind: 'words', lines: [...known, ...look.lines].slice(-LINES) };
	}

	/** A sign of life, from the work or the clock. */
	private beat() {
		const now = performance.now();
		const silence = now - this.heard;
		// While it waits, the clock stands still anyway.
		if (silence > ASLEEP && this.paused === null) {
			this.started += silence;
			if (this.idle !== null) this.idle += silence;
		}
		this.heard = now;
		this.reckon();
	}

	private show() {
		this.shown = true;
		this.sayWhere();
	}

	private sayWhere() {
		if (this.queued) return this.say(uiLabel('Waiting for another task to finish…'));
		const [step] = this.at;
		const state = step === undefined ? undefined : this.steps[step];
		if (!state) return;
		this.say(
			...(this.steps.length > 1 && this.at.length === 1
				? [phrase('Step {step} of {count}', { step: step! + 1, count: this.steps.length })]
				: []),
			this.at.length === 1 ? state.title : uiLabel('Working…')
		);
	}

	/** While the person checks something, the clock stands still, and other tasks can have its place. */
	async hold<T>(until: Promise<T>): Promise<T> {
		this.waiting = true;
		this.pause();
		this.task?.rest();
		try {
			return await until;
		} finally {
			this.waiting = false;
			this.go();
			this.restart(this.samples.at(-1)?.share);
		}
	}

	private end(
		status: 'done' | 'error' | 'cancelled',
		error?: { message: UiMessage; technical?: string }
	) {
		clearInterval(this.timer);
		clearTimeout(this.soon);
		this.task?.rest();
		this.controller = null;
		this.durationMs = this.elapsed;
		this.status = status;
		this.waiting = this.queued = this.again = false;
		this.paused = this.idle = null;
		this.see(null);
		if (status === 'done') this.kept = undefined;
		else {
			for (const step of this.steps)
				if (step.phase === 'running') step.phase = status === 'error' ? 'failed' : 'stopped';
			for (const item of this.items) if (item.status === 'running') item.status = 'queued';
		}
		this.error = error?.message ?? null;
		this.technical = error?.technical;
		// A failure is read out where it's shown. After Stop, the keyboard is where it says what is kept.
		this.say(
			uiLabel(status === 'done' ? 'Done' : status === 'error' || this.kept ? '' : 'Stopped')
		);
	}

	private celebrate(steps: PipelineStep[], files: number, opts: RunOptions) {
		this.milestone = recordSuccess({
			tools: steps.map((s) => s.tool),
			files,
			inputBytes: this.inputBytes,
			outputBytes: this.outputBytes,
			compress: steps.some((s) => COMPRESSORS.has(s.tool)),
			recipe: !!opts.recipe
		});
	}

	/** Stops at once, even if the tool needs a moment to notice. */
	cancel(): void {
		if (!this.controller) return;
		this.controller.abort();
		this.end('cancelled');
	}

	reset(): void {
		this.controller?.abort();
		this.task?.rest();
		this.controller = null;
		clearInterval(this.timer);
		clearTimeout(this.soon);
		this.see(null);
		this.status = 'idle';
		this.shown = this.waiting = this.queued = this.again = false;
		this.canRecommend = this.saved = this.counted = this.listed = false;
		this.paused = this.idle = null;
		this.steps = [];
		this.at = [];
		this.items = [];
		this.notes = [];
		this.warnings = {};
		this.said = [];
		this.results = [];
		this.errors = [];
		this.began = [];
		this.message = this.technical = this.kept = this.bell = this.milestone = undefined;
		this.secret = this.told = undefined;
		this.preparing = this.minutes = this.error = null;
		this.files = 1;
		this.percent = this.failed = this.seconds = 0;
		this.inputBytes = this.outputBytes = this.durationMs = 0;
	}
}

/**
 * Record a finished job (local-only stats) and offer install. Returns the milestone to show with the result: the last of
 * those it has reached for the first time, or none in Calm mode.
 */
export function recordSuccess(o: {
	tools: string[];
	files: number;
	inputBytes: number;
	outputBytes: number;
	compress?: boolean;
	recipe?: boolean;
}): string | undefined {
	const fresh = stats.record({ ...o, compress: !!o.compress, recipe: !!o.recipe });
	install.afterSuccess();
	return prefs.calm ? undefined : fresh.at(-1)?.label;
}
