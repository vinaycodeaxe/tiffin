import {
	CancelledError,
	startParams,
	type Executor,
	type Params,
	type PipelineStep,
	type Recipe,
	type TFile,
	type UiMessage
} from '@tiffin/core';
import { withBrandKits } from '@tiffin/tools/lib/brand-kit';
import type { RunState } from '#lib/engine/run.svelte.js';
import { download } from '#lib/files.js';
import { tr } from '#lib/i18n/messages.svelte.js';
import { link } from '#lib/paths.js';
import type { RecipeInfo } from '#lib/registry.js';
import { Task } from '#lib/run/task.svelte.js';
import { recipes } from '#lib/stores/recipes.svelte.js';
import { shelf } from '#lib/stores/shelf.svelte.js';
import { toasts } from '#lib/stores/toasts.svelte.js';
import type { PhotoPack } from './photo-pack.js';
import type { Example } from './samples.js';

/** A recipe as its page has it. */
export interface Source {
	recipe: Recipe;
	info: RecipeInfo;
	icon: string;
	/** Where it can be opened: its own page, or /recipes/run with its ID or its whole code. */
	address: `/${string}`;
	/** It's in “Your recipes”. */
	savedId?: string;
	/** It's one of Tiffin's own. */
	starterPath?: `/recipes/${string}`;
	sampleLogo?: string;
}

const print = ({ name, emoji, description, steps }: Recipe) =>
	JSON.stringify([name, emoji, description, steps]);
/** Whether it's the same recipe, and unchanged. */
export const sameRecipe = (a: Source, b: Source) =>
	a.address === b.address && print(a.recipe) === print(b.recipe);

/**
 * One use of a recipe: all that RecipeRunner.svelte shows. It keeps the recipe the way it was started, whatever becomes of
 * the saved one meanwhile.
 */
export class RecipeTask extends Task {
	readonly icon: string;
	readonly category = undefined;
	/** The settings of the last link that somebody has followed here. */
	link: string | undefined;
	/** Passwords for this run. They are only ever here. */
	secrets = $state<Record<string, string>>({});
	/** The names of files that the first step can't use. */
	rejected = $state.raw<string[]>([]);
	/** What can be chosen here before the run. */
	chosen = $state.raw<Params>({});
	/** What a starter recipe shows next to its result, or before it. */
	entries = $state.raw<TFile[]>([]);
	reports = $state.raw<UiMessage[][]>([]);
	photos = $state.raw<PhotoPack>();
	/** Goes on after the review. */
	pack = $state.raw<() => void>();
	scanChecked = $state(false);
	/** It's in “Your recipes”, set as it was then. */
	savedAs = $state('');

	/** The steps as they last ran, to tell what changed since. */
	ran = $state.raw<PipelineStep[]>([]);
	/** What the last run got. The list can have changed since. */
	given = $state.raw<TFile[]>([]);
	checks: UiMessage[][] = [];
	zipRequested = false;
	/** Links to files are released as soon as those are discarded. */
	private lifetime = new AbortController();

	/** As one tool's settings, so that a link carries them (`#language=hindi&size=large`). */
	readonly offered = $derived.by(() => ({
		kind: 'transform' as const,
		params: this.source.info.steps.flatMap((step) => step.choices)
	}));
	/** The recipe as it is set now. */
	readonly tuned = $derived.by((): Recipe => {
		const { recipe, info } = this.source;
		return {
			...recipe,
			steps: recipe.steps.map((step, i) => {
				const own = info.steps[i]!.choices.map(({ id }) => [id, this.chosen[id]!] as const);
				return { ...step, params: { ...step.params, ...Object.fromEntries(own) } };
			})
		};
	});
	readonly steps = $derived(
		this.tuned.steps.map(({ tool, params, onError }, i): PipelineStep => {
			const extra: Record<string, string> = {};
			for (const a of this.source.info.asks)
				if (a.step === i) extra[a.param] = this.secrets[`${a.step}.${a.param}`] ?? '';
			return { tool, params: { ...params, ...extra }, onError };
		})
	);
	/** Every password that it needs is there. */
	readonly filled = $derived.by(() =>
		this.source.info.asks.every((a) => !a.required || this.secrets[`${a.step}.${a.param}`])
	);
	readonly example = $derived.by((): Example | undefined => {
		const { sampleLogo, starterPath } = this.source;
		if (sampleLogo) return 'logo';
		if (starterPath === '/recipes/csv-to-api-json') return 'csv';
		if (starterPath === '/recipes/product-photo-pack') return 'photos';
		return starterPath === '/recipes/scan-to-searchable-pdf' ? 'pages' : undefined;
	});
	/** The rest of the last run still fits what is set now. */
	readonly canGoOn = $derived(
		!this.running && !!this.run?.kept && this.unchanged(this.run.kept.settled)
	);
	/** It has been saved as it is set now. */
	readonly kept = $derived(this.savedAs === JSON.stringify(this.tuned));

	/** `like`: one whose settings it starts with. */
	constructor(
		readonly source: Source,
		like?: RecipeTask
	) {
		super();
		this.icon = source.icon;
		this.chosen = like?.chosen ?? startParams(this.offered.params);
		this.link = like?.link;
		this.savedAs = like?.savedAs ?? '';
	}

	get title(): string {
		const { recipe, starterPath } = this.source;
		return starterPath ? tr(recipe.name) : recipe.name;
	}
	get inputs(): TFile[] {
		return this.files;
	}
	get unshelved(): boolean {
		return this.sample;
	}
	get until(): AbortSignal {
		return this.lifetime.signal;
	}
	href(): string {
		return link(this.source.address);
	}

	/** Whether its first steps are still as they last ran. */
	unchanged(count = this.steps.length): boolean {
		return JSON.stringify(this.ran.slice(0, count)) === JSON.stringify(this.steps.slice(0, count));
	}

	/** Other files, or the same in another order. What came of them goes. */
	arrange(files: TFile[]): void {
		this.discard();
		this.files = files;
	}
	clear(): void {
		this.files = [];
		this.sample = false;
		this.rejected = [];
		this.secrets = {};
		this.discard();
	}
	private discard() {
		this.release();
		this.reset();
		this.entries = [];
		this.reports = [];
		this.photos = undefined;
		this.pack = undefined;
		this.scanChecked = false;
	}
	private release() {
		this.lifetime.abort();
		this.lifetime = new AbortController();
	}

	/** For “Your recipes”. */
	keep(): string {
		this.savedAs = JSON.stringify(this.tuned);
		return recipes.save($state.snapshot(this.tuned)).id;
	}

	save = (file: TFile): void => {
		try {
			download(file, this.until);
		} catch {
			toasts.show({
				kind: 'error',
				title: 'Could not start the download. Check the browser’s download settings.'
			});
		}
	};

	start = (): Promise<void> => {
		this.discard();
		this.given = this.files;
		this.checks = [];
		this.zipRequested = false;
		return this.follow((run, executor) =>
			run.start(this.steps, this.files, this.options(run, executor))
		);
	};

	/** The rest of a run that failed or was stopped, with what its finished steps made. */
	goOn = async (): Promise<void> => {
		if (!this.canGoOn) return;
		await this.follow(
			(run, executor) => run.resume(this.steps, this.files, this.options(run, executor)),
			this.run
		);
	};

	carryOn = (onEnter: () => void): Promise<void> =>
		this.follow((run, executor) => {
			// The first step tells everything again.
			if (!run.kept) this.checks = [];
			return run.carryOn(this.steps, this.files, { ...this.options(run, executor), onEnter });
		}, this.run);

	private options = (run: RunState, executor: Executor) => ({
		recipe: true,
		sample: this.sample,
		executor: withBrandKits(this.steps, { run: this.step(run, executor) })
	});

	/** Runs a step. Some starter recipes show what goes into the last one, or let people review it first. */
	private step(job: RunState, executor: Executor): Executor['run'] {
		return async (tool, inputs, params, hooks) => {
			const { example } = this;
			if (example === 'csv' && hooks.item && tool.id !== 'data.json-format') {
				const report = (this.checks[hooks.item.index] ??= []);
				return executor.run(tool, inputs, params, {
					...hooks,
					onLog(message) {
						report.push(message);
						hooks.onLog(message);
					}
				});
			}
			if (tool.id === 'archive.zip' && example === 'photos') {
				const { photoPack } = await import('./photo-pack.js');
				hooks.signal.throwIfAborted();
				const shrink = this.source.recipe.steps.find((step) => step.tool === 'image.compress');
				this.photos = photoPack(inputs, Number(shrink?.params.targetKB));
				inputs = this.photos.entries;
				await job.hold(this.review(hooks.signal));
				this.zipRequested = true;
			} else if (tool.id === 'archive.zip' && example === 'logo') {
				hooks.signal.throwIfAborted();
				this.entries = inputs;
			}
			return executor.run(tool, inputs, params, hooks);
		};
	}

	private review(signal: AbortSignal) {
		signal.throwIfAborted();
		return new Promise<void>((resolve, reject) => {
			const cancel = () => reject(new CancelledError());
			signal.addEventListener('abort', cancel, { once: true });
			this.pack = () => {
				signal.removeEventListener('abort', cancel);
				this.pack = undefined;
				resolve();
			};
		});
	}

	/** What happens after a run happens here, whether or not the page still shows it. */
	private async follow(
		work: (run: RunState, executor: Executor) => Promise<boolean>,
		again?: RunState
	) {
		this.ran = $state.snapshot(this.steps);
		const done = await this.begin(work, again);
		if (this.running || !this.run) return;
		this.pack = undefined;
		if (this.run.status === 'cancelled') {
			this.release();
			this.entries = [];
			this.photos = undefined;
		}
		if (!done || !this.run.results.length) return;
		this.reports = this.checks;
		if (!this.sample && !this.run.counted) {
			shelf.add(this.run.results, 'recipe');
			if (this.source.savedId) recipes.markRun(this.source.savedId);
		}
		if (!this.zipRequested) return;
		this.save(this.run.results[0]!);
		this.saved = true;
	}
}
