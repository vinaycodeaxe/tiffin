import {
	formatBytes,
	phrase,
	ToolError,
	uiLabel,
	type Executor,
	type UiMessage,
	type ItemState,
	type PipelineError,
	type PipelineStep,
	type TFile,
	type ToolRegistry
} from '@tiffin/core';

import { meetsSizeTarget } from '@tiffin/tools/lib/byte-limits';
import { executor } from './executor';
import { catalogue } from '#lib/catalogue.js';
import { loadFailure } from '#lib/offline.js';
import { holdSteps } from '#lib/storage/held-files.js';
import { stats } from '#lib/stores/stats.svelte.js';
import { toasts } from '#lib/stores/toasts.svelte.js';
import { prefs } from '#lib/stores/prefs.svelte.js';
import { install } from '#lib/stores/install.svelte.js';

export type RunStatus = 'idle' | 'running' | 'done' | 'error' | 'cancelled';

const COMPRESSORS = new Set(['pdf.compress', 'image.compress', 'image.resize', 'archive.zip']);
const SENSITIVE = new Set([
	'pdf.unlock',
	'pdf.redact',
	'image.signature',
	'image.passport',
	'image.areas',
	'image.blur-faces'
]);

export class RunState {
	status = $state<RunStatus>('idle');
	progress = $state(0);
	step = $state(0);
	stepLabel = $state<UiMessage>('');
	items = $state<ItemState[]>([]);
	log = $state<{ t: number; text: UiMessage }[]>([]);
	// Replaced wholesale, never mutated: raw state keeps the files plain, so they can go to workers (Download all).
	results = $state.raw<TFile[]>([]);
	canRecommend = $state(false);
	errors = $state<PipelineError[]>([]);
	error = $state<UiMessage | null>(null);
	inputBytes = $state(0);
	outputBytes = $state(0);
	durationMs = $state(0);
	private controller: AbortController | null = null;
	private started = 0;

	get running(): boolean {
		return this.status === 'running';
	}

	private push(text: UiMessage) {
		const t = performance.now() - this.started;
		this.log = [...this.log.slice(-199), { t, text }];
	}

	async start(
		steps: PipelineStep[],
		files: TFile[],
		/** registry: the tools the steps use (default: the whole catalogue, loaded on demand). */
		opts: {
			recipe?: boolean;
			recipeName?: string;
			registry?: ToolRegistry;
			sample?: boolean;
			executor?: Executor;
		} = {}
	): Promise<boolean> {
		// Svelte state proxies can't be structured-cloned into workers — hand the engine plain copies.
		steps = $state.snapshot(steps);
		files = files.map((f) => ({ name: f.name, type: f.type, blob: f.blob }));
		this.reset();
		this.status = 'running';
		this.started = performance.now();
		this.controller = new AbortController();
		const { signal } = this.controller;
		this.items = files.map((f, index) => ({
			index,
			name: f.name,
			status: 'queued',
			step: 0,
			fraction: 0
		}));
		this.inputBytes = files.reduce((n, f) => n + f.blob.size, 0);
		const held = holdSteps();
		const size = formatBytes(this.inputBytes);
		this.push(
			files.length === 1
				? phrase('Working on 1 file ({size}) — on this device, 0 bytes sent', { size })
				: phrase('Working on {count} files ({size}) — on this device, 0 bytes sent', {
						count: files.length,
						size
					})
		);
		try {
			const [{ runPipeline }, { registry }] = await Promise.all([
				import('@tiffin/core/pipeline').catch(() => {
					throw loadFailure();
				}),
				opts.registry ? { registry: opts.registry } : catalogue()
			]);
			let metSizeTargets = true;
			const result = await runPipeline(steps, files, {
				registry,
				executor: {
					// Check each primary output before later recipe steps (e.g. ZIP) change its size.
					async run(tool, inputs, params, hooks) {
						const out = await (opts.executor ?? executor).run(tool, inputs, params, hooks);
						held.step(inputs, out);
						signal.throwIfAborted();
						if (out[0] && !meetsSizeTarget(tool.id, params, out[0].blob.size))
							metSizeTargets = false;
						return out;
					}
				},
				signal,
				concurrency: 2,
				events: {
					onProgress: (p) => (this.progress = Math.max(this.progress, p)),
					onLog: (m) => this.push(m),
					onStep: (i, phase, tool) => {
						if (phase === 'start') {
							this.step = i;
							this.stepLabel =
								steps.length > 1
									? phrase('Step {index}/{count}: {title}', {
											index: i + 1,
											count: steps.length,
											title: phrase(tool.title)
										})
									: tool.title;
						}
					},
					onItem: (s) => {
						if (s.index < this.items.length) {
							const next = [...this.items];
							next[s.index] = s;
							this.items = next;
						}
					}
				}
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
			this.errors = result.errors;
			this.outputBytes = result.outputBytes;
			this.durationMs = result.durationMs;
			this.progress = 1;
			this.status = result.files.length || !result.errors.length ? 'done' : 'error';
			if (this.status === 'error')
				this.error = result.errors[0]?.message ?? uiLabel('Nothing was produced.');
			this.push(phrase('Done in {seconds} s', { seconds: (result.durationMs / 1000).toFixed(1) }));
			if (
				this.status === 'done' &&
				!opts.sample &&
				!opts.registry?.get(steps[0]?.tool ?? '')?.privateWorkspace
			)
				this.celebrate(steps, files.length, opts);
			return this.status === 'done';
		} catch (e) {
			const err = e as Error & { hint?: string };
			if (err?.name === 'AbortError') {
				this.status = 'cancelled';
				this.push('Cancelled');
				return false;
			}
			this.status = 'error';
			this.error = e instanceof ToolError ? e.description : (err?.message ?? String(e));
			this.push(phrase('Error: {reason}', { reason: phrase(this.error) }));
			return false;
		} finally {
			this.controller = null;
			held.end();
		}
	}

	private celebrate(
		steps: PipelineStep[],
		files: number,
		opts: { recipe?: boolean; recipeName?: string }
	) {
		recordSuccess({
			tools: steps.map((s) => s.tool),
			files,
			inputBytes: this.inputBytes,
			outputBytes: this.outputBytes,
			compress: steps.some((s) => COMPRESSORS.has(s.tool)),
			recipe: !!opts.recipe
		});
	}

	cancel(): void {
		this.controller?.abort();
	}

	reset(): void {
		this.controller?.abort();
		this.status = 'idle';
		this.progress = 0;
		this.step = 0;
		this.stepLabel = '';
		this.items = [];
		this.log = [];
		this.results = [];
		this.canRecommend = false;
		this.errors = [];
		this.error = null;
		this.inputBytes = 0;
		this.outputBytes = 0;
		this.durationMs = 0;
	}
}

/** Record a finished job (local-only stats), offer install, and celebrate new milestones unless Calm mode is on. */
export function recordSuccess(o: {
	tools: string[];
	files: number;
	inputBytes: number;
	outputBytes: number;
	compress?: boolean;
	recipe?: boolean;
}): void {
	const fresh = stats.record({ ...o, compress: !!o.compress, recipe: !!o.recipe });
	install.afterSuccess();
	if (prefs.calm) return;
	for (const m of fresh)
		toasts.show({ kind: 'celebrate', title: m.label, body: 'Counted only in this browser.' });
}
