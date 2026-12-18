import {
	formatBytes,
	runPipeline,
	type ItemState,
	type PipelineError,
	type PipelineStep,
	type TFile,
	type ToolRegistry
} from '@tiffin/core';
import { meetsSizeTarget } from '@tiffin/tools/lib/byte-limits';
import { executor } from './executor';
import { catalogue } from '#lib/catalogue.js';
import { stats } from '#lib/stores/stats.svelte.js';
import { toasts } from '#lib/stores/toasts.svelte.js';
import { prefs } from '#lib/stores/prefs.svelte.js';
import { install } from '#lib/stores/install.svelte.js';

export type RunStatus = 'idle' | 'running' | 'done' | 'error' | 'cancelled';

const COMPRESSORS = new Set(['pdf.compress', 'image.compress', 'image.resize', 'archive.zip']);

export class RunState {
	status = $state<RunStatus>('idle');
	progress = $state(0);
	stepLabel = $state('');
	items = $state<ItemState[]>([]);
	log = $state<{ t: number; text: string }[]>([]);
	// Replaced wholesale, never mutated: raw state keeps the files plain, so they can go to workers (Download all).
	results = $state.raw<TFile[]>([]);
	metSizeTargets = $state(true);
	errors = $state<PipelineError[]>([]);
	error = $state<string | null>(null);
	inputBytes = $state(0);
	outputBytes = $state(0);
	durationMs = $state(0);
	private controller: AbortController | null = null;
	private started = 0;

	get running(): boolean {
		return this.status === 'running';
	}

	private push(text: string) {
		const t = performance.now() - this.started;
		this.log = [...this.log.slice(-199), { t, text }];
	}

	async start(
		steps: PipelineStep[],
		files: TFile[],
		/** registry: the tools the steps use (default: the whole catalogue, loaded on demand). */
		opts: { recipe?: boolean; recipeName?: string; registry?: ToolRegistry } = {}
	): Promise<boolean> {
		// Svelte state proxies can't be structured-cloned into workers — hand the engine plain copies.
		steps = $state.snapshot(steps);
		files = files.map((f) => ({ name: f.name, type: f.type, blob: f.blob }));
		this.reset();
		this.status = 'running';
		this.started = performance.now();
		this.controller = new AbortController();
		this.items = files.map((f, index) => ({
			index,
			name: f.name,
			status: 'queued',
			step: 0,
			fraction: 0
		}));
		this.inputBytes = files.reduce((n, f) => n + f.blob.size, 0);
		this.push(
			`Working on ${files.length} file${files.length === 1 ? '' : 's'} (${formatBytes(this.inputBytes)}) — on this device, 0 bytes sent`
		);
		try {
			const registry = opts.registry ?? (await catalogue()).registry;
			let metSizeTargets = true;
			const result = await runPipeline(steps, files, {
				registry,
				executor: {
					// Check each primary output before later recipe steps (e.g. ZIP) change its size.
					async run(tool, inputs, params, hooks) {
						const out = await executor.run(tool, inputs, params, hooks);
						if (out[0] && !meetsSizeTarget(tool.id, params, out[0].blob.size))
							metSizeTargets = false;
						return out;
					}
				},
				signal: this.controller.signal,
				concurrency: 2,
				events: {
					onProgress: (p) => (this.progress = Math.max(this.progress, p)),
					onLog: (m) => this.push(m),
					onStep: (i, phase, tool) => {
						if (phase === 'start') {
							this.stepLabel =
								steps.length > 1 ? `Step ${i + 1}/${steps.length}: ${tool.title}` : tool.title;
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
			this.results = result.files;
			this.metSizeTargets = metSizeTargets;
			this.errors = result.errors;
			this.outputBytes = result.outputBytes;
			this.durationMs = result.durationMs;
			this.progress = 1;
			this.status = result.files.length || !result.errors.length ? 'done' : 'error';
			if (this.status === 'error')
				this.error = result.errors[0]?.message ?? 'Nothing was produced.';
			this.push(`Done in ${(result.durationMs / 1000).toFixed(1)} s`);
			if (this.status === 'done' && !opts.registry?.get(steps[0]?.tool ?? '')?.privateWorkspace)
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
			this.error = err?.hint ? `${err.message} ${err.hint}` : (err?.message ?? String(e));
			this.push(`Error: ${this.error}`);
			return false;
		} finally {
			this.controller = null;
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
		this.stepLabel = '';
		this.items = [];
		this.log = [];
		this.results = [];
		this.metSizeTargets = true;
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
		toasts.show({ kind: 'celebrate', title: m.label, body: 'Tracked only in this browser.' });
}
