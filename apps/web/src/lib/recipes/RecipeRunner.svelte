<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount, untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import {
		accepts,
		applySettings,
		CancelledError,
		formatBytes,
		readSettings,
		startParams,
		writeSettings,
		type Executor,
		type Params,
		type PipelineStep,
		type Recipe,
		type TFile,
		type UiMessage
	} from '@tiffin/core';
	import { withBrandKits } from '@tiffin/tools/lib/brand-kit';
	import type { RecipeInfo } from '#lib/registry.js';
	import { MODEL_PACKS, onDevice, packTransfer, type Pack } from '#lib/packs.js';
	import { focusFile, holdFocus, keepFocus } from '#lib/focus.js';
	import { link } from '#lib/paths.js';
	import { executor } from '#lib/engine/executor.js';
	import { loadEngine, RunState } from '#lib/engine/run.svelte.js';
	import { FileLine, RunGuard, RunView, StopButton } from '#lib/run/screen.js';
	import { holdFiles } from '#lib/storage/held-files.js';
	import { recipes } from '#lib/stores/recipes.svelte.js';
	import { shelf, toTFile } from '#lib/stores/shelf.svelte.js';
	import { ui } from '#lib/stores/ui.svelte.js';
	import { toasts } from '#lib/stores/toasts.svelte.js';
	import { studioDownloads } from '#lib/studios/downloads.js';
	import CameraButton from '#lib/ui/CameraButton.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import FileList from '#lib/ui/FileList.svelte';
	import ParamsForm from '#lib/ui/ParamsForm.svelte';
	import RunPanel from '#lib/ui/RunPanel.svelte';
	import Results from '#lib/ui/Results.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import RecipeSteps from './RecipeSteps.svelte';
	import type { PhotoPack } from './photo-pack.js';
	import type { Example } from './samples.js';

	interface Props {
		recipe: Recipe;
		info: RecipeInfo;
		savedId?: string;
		starterPath?: `/recipes/${string}`;
		sampleLogo?: string;
	}
	let { recipe, info, savedId, starterPath, sampleLogo }: Props = $props();

	let run = $state.raw(new RunState());
	let files = $state<TFile[]>([]);
	let sample = $state(false);
	let preparing = $state(false);
	let reading = $state(0);
	let secrets = $state<Record<string, string>>({});
	let rejected = $state<string[]>([]);
	let revision = 0;
	let entries = $state.raw<TFile[]>([]);
	let reports = $state.raw<UiMessage[][]>([]);
	let photos = $state.raw<PhotoPack>();
	let pack = $state<(() => void) | undefined>();
	let scanChecked = $state(false);
	const saves = studioDownloads();

	/**
	 * What can be chosen here before the run, as one tool's settings, so that a link carries them
	 * (`#language=hindi&size=large`).
	 */
	const offered = $derived({
		kind: 'transform' as const,
		params: info.steps.flatMap((step) => step.choices)
	});
	let chosen = $state<Params>(untrack(() => startParams(offered.params)));
	/** The recipe as it is set now. */
	const tuned = $derived<Recipe>({
		...recipe,
		steps: recipe.steps.map((step, i) => {
			const own = info.steps[i]!.choices.map(({ id }) => [id, chosen[id]!] as const);
			return { ...step, params: { ...step.params, ...Object.fromEntries(own) } };
		})
	});
	const steps = $derived(
		tuned.steps.map(({ tool, params, onError }, i): PipelineStep => {
			const extra: Record<string, string> = {};
			for (const a of asks)
				if (a.step === i) extra[a.param] = secrets[`${a.step}.${a.param}`] ?? '';
			return { tool, params: { ...params, ...extra }, onError };
		})
	);
	/** The steps as they last ran, to tell what changed since. */
	let ran = $state.raw<PipelineStep[]>([]);
	const unchanged = (count: number) =>
		JSON.stringify(ran.slice(0, count)) === JSON.stringify(steps.slice(0, count));
	/** What the last run needs, also to go on: the steps before may have left something in it. */
	let runner: Executor;
	let checks: UiMessage[][] = [];
	let zipRequested = false;
	/** It's in “Your recipes”, set as it is now. */
	let savedAs = $state('');
	const keptRecipe = $derived(savedAs === JSON.stringify(tuned));
	/** What the first run downloads is here already. */
	let here = $state(false);
	/** Another model than the recipe's. Its name says how large it is: “Accurate (76 MB model)”. */
	const otherModel = $derived(chosen.model !== startParams(offered.params).model);

	const example = $derived<Example | undefined>(
		sampleLogo
			? 'logo'
			: starterPath === '/recipes/csv-to-api-json'
				? 'csv'
				: starterPath === '/recipes/product-photo-pack'
					? 'photos'
					: starterPath === '/recipes/scan-to-searchable-pdf'
						? 'pages'
						: undefined
	);
	const cost = $derived(
		[
			example === 'pages' ? tr('Printed English only.') : '',
			info.download && !here && !otherModel
				? tr('The first run downloads {size} once. After that it works offline.', {
						size: formatBytes(info.download)
					})
				: ''
		]
			.filter(Boolean)
			.join(' ')
	);
	const photoLimit = $derived(
		Number(recipe.steps.find((s) => s.tool === 'image.compress')?.params.targetKB)
	);
	const reviewOK = $derived((example !== 'pages' || scanChecked) && !photos?.warnings);
	const first = $derived(info.first);
	const errors = $derived(info.errors);
	const asks = $derived(info.asks);
	const required = $derived(asks.filter((a) => a.required));
	const optional = $derived(asks.filter((a) => !a.required));
	const ready = $derived(
		!errors.length &&
			files.length > 0 &&
			asks.every((a) => !a.required || secrets[`${a.step}.${a.param}`]) &&
			!reading &&
			!preparing &&
			!run.running
	);
	const reduceFirst = $derived(first?.batch === 'reduce');
	/** Large optional downloads (e.g. the Office engine) that steps fetch the first time they run. */
	const downloads = $derived(
		info.packs
			.map((id) => MODEL_PACKS.find((p) => p.id === id && p.optional))
			.filter((p): p is Pack => !!p)
	);
	const completed = $derived(run.items.filter((item) => item.status === 'done'));
	const finished = $derived(run.status === 'done' && run.results.length > 0);
	/** Long enough to show. */
	const working = $derived(run.running && run.shown);
	/** It failed or was stopped. On phones, what to do now comes before the steps, not after them. */
	const ended = $derived(run.status === 'error' || run.status === 'cancelled');
	/** The rest of it still fits what is set now. */
	const canGoOn = $derived(!run.running && !!run.kept && unchanged(run.kept.settled));
	/** How many files there are. The keyboard goes there when the button that added them makes way for them. */
	let count = $state<HTMLElement>();

	$effect(() => holdFiles([...files, ...run.holds]));

	$effect(() => {
		if (files.length) void loadEngine().catch(() => {});
	});

	// A link can bring settings, also while the page is open.
	$effect(() => {
		const given = readSettings(offered, page.url.hash);
		if (!Object.keys(given).length) return;
		untrack(() => {
			if (!run.running) chosen = applySettings(offered, chosen, given);
		});
	});

	onMount(() => {
		if (ui.handoff.length) {
			add(shelf.get(ui.handoff));
			ui.handoff = [];
		}
		void lookForPacks();
		return () => {
			revision++;
			preparing = false;
			run.reset();
		};
	});

	/** For the link to this page, as it is set now. */
	export const settings = () => writeSettings(offered, chosen);
	/** For the recipe builder. */
	export const asSet = () => $state.snapshot(tuned);

	async function lookForPacks() {
		here = info.packs.length > 0 && (await onDevice(info.packs).catch(() => false));
	}

	function resetRun() {
		run.reset();
		// An aborted run can still settle after the next selection.
		run = new RunState();
		saves.reset();
		entries = [];
		reports = [];
		photos = undefined;
		pack = undefined;
		scanChecked = false;
	}

	function clear() {
		revision++;
		files = [];
		sample = false;
		rejected = [];
		secrets = {};
		resetRun();
		void focusFile();
	}

	function add(list: TFile[]) {
		if (!first) return;
		if (run.status !== 'idle') resetRun();
		const ok = list.filter((f) => accepts(first.accepts, f.type));
		rejected = list.filter((f) => !accepts(first.accepts, f.type)).map((f) => f.name);
		files = [...files, ...ok];
	}

	async function onfiles(list: File[]) {
		if (run.running) return;
		if (sample) clear();
		if (preparing) revision++;
		const started = revision;
		reading++;
		try {
			const t = await Promise.all(list.map((f) => toTFile(f)));
			if (started !== revision) return;
			shelf.add(t);
			add(t);
		} catch {
			if (started !== revision) return;
			toasts.show({
				kind: 'error',
				title: "Couldn't read the files",
				body: 'Try choosing them again.'
			});
		} finally {
			reading--;
		}
	}

	async function tryExample() {
		if (!example || preparing || reading || files.length) return;
		const started = revision;
		preparing = true;
		try {
			const { sampleFiles } = await import('./samples.js');
			const inputs = await sampleFiles(example, sampleLogo);
			// A real selection made while an example rendered always takes precedence.
			if (started !== revision || reading || files.length) return;
			add(inputs);
			sample = true;
		} catch {
			if (started !== revision) return;
			toasts.show({
				kind: 'error',
				title: "Couldn't prepare the sample",
				body: 'Try again or choose a file from your device.'
			});
			return;
		} finally {
			preparing = false;
		}
		// Loading sample pages or products is local. Only Run may fetch the model and engine.
		if (example === 'logo' || example === 'csv') await start();
	}

	function remove(index: number) {
		if (files.length === 1) clear();
		else {
			resetRun();
			files = files.filter((_, i) => i !== index);
			// Not the next file's button: people would remove that one, too, without noticing.
			void keepFocus(() => count, { preventScroll: true });
		}
	}

	function move(from: number, to: number) {
		if (to < 0 || to >= files.length || from === to) return;
		resetRun();
		const next = [...files];
		const [m] = next.splice(from, 1);
		next.splice(to, 0, m!);
		files = next;
	}

	function waitForZip(signal: AbortSignal) {
		signal.throwIfAborted();
		return new Promise<void>((resolve, reject) => {
			const cancel = () => reject(new CancelledError());
			signal.addEventListener('abort', cancel, { once: true });
			pack = () => {
				signal.removeEventListener('abort', cancel);
				pack = undefined;
				resolve();
			};
		});
	}

	function save(file: TFile) {
		try {
			saves.save(file);
		} catch {
			toasts.show({
				kind: 'error',
				title: 'Could not start the download. Check the browser’s download settings.'
			});
		}
	}

	async function start() {
		if (!ready) return;
		resetRun();
		checks = [];
		zipRequested = false;
		const job = run;
		runner = withBrandKits(steps, {
			async run(tool, inputs, params, hooks) {
				if (example === 'csv' && hooks.item && tool.id !== 'data.json-format') {
					const report = (checks[hooks.item.index] ??= []);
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
					photos = photoPack(inputs, photoLimit);
					inputs = photos.entries;
					await job.hold(waitForZip(hooks.signal));
					zipRequested = true;
				} else if (tool.id === 'archive.zip' && example === 'logo') {
					hooks.signal.throwIfAborted();
					entries = inputs;
				}
				return executor.run(tool, inputs, params, hooks);
			}
		});
		await follow(job, () => job.start(steps, files, options()));
	}

	/** The rest of a run that failed or was stopped, with what its finished steps made. */
	async function goOn() {
		const job = run;
		if (canGoOn) await follow(job, () => job.resume(steps, files, options()));
	}

	const options = () => ({ recipe: true, sample, executor: runner });

	async function follow(job: RunState, begin: () => Promise<boolean>) {
		ran = $state.snapshot(steps);
		const ok = await begin();
		if (job !== run || run.running) return;
		pack = undefined;
		if (run.status === 'cancelled') {
			saves.reset();
			entries = [];
			photos = undefined;
		}
		if (!ok || !run.results.length) return;
		reports = checks;
		if (!sample) {
			shelf.add(run.results, 'recipe');
			if (savedId) recipes.markRun(savedId);
		}
		if (zipRequested) save(run.results[0]!);
	}

	function saveCopy() {
		const saved = recipes.save(asSet());
		toasts.show({
			kind: 'success',
			title: 'Saved to your recipes',
			body: 'Find it on the Recipes page — it stays in this browser.'
		});
		// What a run made, or kept, is only on this page.
		if (run.status === 'idle') void goto(link(`/recipes/run?id=${saved.id}`), { replace: true });
		else savedAs = JSON.stringify(tuned);
	}
</script>

{#snippet trySample()}
	<Button
		size="lg"
		icon="play"
		onclick={tryExample}
		disabled={preparing || reading > 0}
		busy={preparing}
	>
		{preparing
			? tr('Preparing…')
			: example === 'logo'
				? tr('Try a sample logo')
				: example === 'csv'
					? tr('Try a sample CSV')
					: tr('Load sample files')}
	</Button>
{/snippet}

{#snippet ownFiles()}
	<DropZone
		variant="hero"
		{onfiles}
		accept={first?.accepts ?? []}
		title={tr('Use my own files')}
		paste
		next={() => count}
	>
		{#snippet children(choose)}
			<Button icon="folder-open" onclick={choose}>{tr('Use my own files')}</Button>
		{/snippet}
	</DropZone>
{/snippet}

{#snippet review()}
	{#if example === 'logo'}
		{#await import('./BrandPreview.svelte') then { default: BrandPreview }}
			<BrandPreview {entries} />
		{:catch}
			<p role="alert">{tr('Could not open the results. Check your connection and run again.')}</p>
		{/await}
	{:else if example === 'csv'}
		{#await import('./CsvReview.svelte') then { default: CsvReview }}
			<CsvReview
				inputs={completed.map((item) => files[item.index]!)}
				checks={completed.map((item) => reports[item.index] ?? [])}
				outputs={run.results}
			/>
		{:catch}
			<p role="alert">{tr('Could not open the results. Check your connection and run again.')}</p>
		{/await}
	{:else if example === 'pages'}
		{#await import('./ScanReview.svelte') then { default: ScanReview }}
			<ScanReview file={run.results[0]!} inputs={files} bind:checked={scanChecked} />
		{:catch}
			<p role="alert">{tr('Could not open the results. Check your connection and run again.')}</p>
		{/await}
	{/if}
{/snippet}

{#snippet work()}
	<RunView
		{run}
		inputs={files}
		steps={info.steps.map((step) => step.title)}
		ongoon={canGoOn ? goOn : undefined}
		onagain={start}
	/>
{/snippet}

{#snippet choices(i: number)}
	<ParamsForm
		specs={info.steps[i]!.choices}
		idPrefix="step-{i + 1}"
		bind:values={() => ({ ...recipe.steps[i]!.params, ...chosen }), (values) => (chosen = values)}
	/>
{/snippet}

<RunGuard {run} title={starterPath ? tr(recipe.name) : recipe.name} onended={lookForPacks} />
<div class="runner">
	<div class="col main">
		{#if errors.length}
			<section class="card problems" role="alert">
				<Icon name="triangle-exclamation-point" size={20} />
				<div>
					<strong>{tr("This recipe can't run yet")}</strong>
					<ul>
						{#each errors as e, i (i)}<li>
								{e.step >= 0 ? tr('Step {value}:', { value: e.step + 1 }) + ' ' : ''}{tr(e.message)}
							</li>{/each}
					</ul>
				</div>
			</section>
		{/if}

		{#if !files.length}
			<div class="start" {@attach holdFocus(() => count)}>
				<DropZone
					variant="hero"
					accept={first?.accepts ?? []}
					paste
					{onfiles}
					alternate={example && !errors.length ? trySample : undefined}
					title={tr('Add your files')}
					hint={cost || undefined}
				/>
				{#if example === 'pages'}<CameraButton {onfiles} />{/if}
			</div>
		{:else if working || run.kept}
			<FileLine {files} precious={run.precious} onclear={run.running ? undefined : clear} />
		{:else}
			<section class="card inputs" aria-label={tr('Input files')}>
				<header>
					<strong tabindex="-1" bind:this={count}>
						{sample
							? tr('Sample')
							: tr(files.length === 1 ? '{count} file · {reduce}' : '{count} files · {reduce}', {
									count: files.length,
									reduce: formatBytes(files.reduce((n, f) => n + f.blob.size, 0))
								})}
					</strong>
					<Button size="sm" variant="ghost" icon="trash" onclick={clear}>
						{sample ? tr('Clear sample') : tr('Clear')}
					</Button>
				</header>
				{#if example === 'pages'}
					<strong>{tr('Preview order · {count} pages', { count: files.length })}</strong>
				{/if}
				<FileList
					{files}
					orderable={reduceFirst}
					onremove={sample ? undefined : remove}
					onmove={move}
				/>
				{#if !sample}
					<DropZone
						variant="more"
						{onfiles}
						paste
						accept={first?.accepts ?? []}
						title={tr('Add more')}
					/>
					{#if example === 'pages'}<CameraButton {onfiles} />{/if}
				{:else if run.status !== 'done'}
					{@render ownFiles()}
				{/if}
			</section>
		{/if}

		{#if rejected.length}
			<p class="warn" role="status">
				<Icon name="info" size={16} />
				{tr("The first step ({title}) can't use {value}{value2}.", {
					title: tr(first?.title),
					value: rejected.slice(0, 3).join(', '),
					value2:
						rejected.length > 3 ? ' ' + tr('and {value} more', { value: rejected.length - 3 }) : ''
				})}
			</p>
		{/if}

		{#if ended}{@render work()}{/if}
	</div>

	<RunPanel pinned={files.length > 0 && !finished && !canGoOn} working={working && !run.waiting}>
		<section class="card panel" aria-labelledby="steps-h">
			<h2 id="steps-h" class="eyebrow">
				{tr(recipe.steps.length === 1 ? '{count} step' : '{count} steps', {
					count: recipe.steps.length
				})}
			</h2>
			<RecipeSteps
				steps={info.steps}
				states={run.steps}
				preparing={run.preparing !== null}
				choices={working ? undefined : choices}
			/>
			{#if run.status === 'idle' && !here}
				{#each downloads as p (p.id)}
					<p class="muted small">
						<Icon name="download" size={14} />
						{tr('{title}: {packTransfer} to download the first time, then it works offline.', {
							title: tr(p.title),
							packTransfer: formatBytes(packTransfer(p))
						})}
					</p>
				{/each}
			{/if}

			{#if required.length && !working}
				<div class="secrets">
					<p class="muted small">
						<Icon name="key-round" size={14} />
						{tr('Passwords are never saved in recipes or links — enter them for this run:')}
					</p>
					{#each required as a (`${a.step}.${a.param}`)}
						<label class="field">
							<span>{tr(a.label)}</span>
							<input
								class="input"
								type="password"
								autocomplete="new-password"
								bind:value={secrets[`${a.step}.${a.param}`]}
							/>
						</label>
					{/each}
				</div>
			{/if}
			{#if optional.length && !working}
				<details class="secrets">
					<summary>
						<Icon name="key-round" size={14} />
						{tr('Some files are password-protected?')}
					</summary>
					<p class="muted small">{tr('Only needed to open protected inputs. Never saved.')}</p>
					{#each optional as a (`${a.step}.${a.param}`)}
						<label class="field">
							<span>{tr(a.label)}</span>
							<input
								class="input"
								type="password"
								autocomplete="new-password"
								bind:value={secrets[`${a.step}.${a.param}`]}
							/>
						</label>
					{/each}
				</details>
			{/if}

			{#if cost && files.length && run.status === 'idle'}
				<p class="muted cost"><Icon name="download" size={16} /> {cost}</p>
			{/if}
		</section>
		{#snippet button(free: boolean)}
			{#if working}
				{#if run.waiting}<strong>{tr('Review before saving')}</strong>{/if}
				<StopButton {run} />
			{:else}
				<!-- Once there is a result, or something to go on with, that is the main action. -->
				<Button
					variant={(finished && unchanged(steps.length)) || canGoOn ? 'secondary' : 'primary'}
					size="lg"
					full
					icon="play"
					busy={run.running}
					disabled={!ready || !free}
					onclick={start}
				>
					{run.kept && !run.running
						? tr('Start over')
						: finished
							? tr('Run again')
							: files.length > 1
								? tr('Run on {count} files', { count: files.length })
								: tr('Run recipe')}
				</Button>
			{/if}
		{/snippet}
		{#snippet after()}
			{#if !savedId && !working}
				<div class="keep">
					<Button
						variant="ghost"
						full
						icon={keptRecipe ? 'check' : 'plus'}
						disabled={keptRecipe}
						onclick={saveCopy}
					>
						{keptRecipe ? tr('Saved') : tr('Save to my recipes')}
					</Button>
				</div>
			{/if}
		{/snippet}
	</RunPanel>

	{#if run.status !== 'idle' && !ended}
		<div class="col output">
			{#if photos}
				{#await import('./PhotoReview.svelte') then { default: PhotoReview }}
					<PhotoReview
						{photos}
						inputs={completed.map((item) => files[item.index]!)}
						total={files.length + rejected.length}
						onsave={save}
						{pack}
					/>
				{:catch}
					<p role="alert">
						{tr('Could not open the results. Check your connection and run again.')}
					</p>
					{#if pack}<Button icon="download" onclick={pack}>{tr('Download ZIP')}</Button>{/if}
				{/await}
			{/if}

			{#if run.status === 'done' && run.results.length}
				<Results
					{sample}
					{review}
					outdated={!unchanged(steps.length)}
					replaceSample={sample ? ownFiles : undefined}
					results={run.results}
					inputs={files}
					inputBytes={run.inputBytes}
					outputBytes={run.outputBytes}
					milestone={run.milestone}
					publicPath={run.canRecommend && !rejected.length && reviewOK ? starterPath : undefined}
					zipName="{recipe.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.zip"
				/>
				{#if run.errors.length}
					<p class="warn" role="status">
						{tr('{count} file(s) failed. The batch list below says why.', {
							count: run.errors.length
						})}
					</p>
				{/if}
			{/if}

			{@render work()}
		</div>
	{/if}
	<!-- Only what matters: every tick would drown out the rest. -->
	<p class="visually-hidden" aria-live="polite">
		{run.said.map((text) => tr(text)).join('. ')}
	</p>
</div>

<style>
	.runner {
		display: flex;
		flex-direction: column;
		gap: var(--s-5);
	}
	@media (min-width: 960px) {
		.runner {
			display: grid;
			grid-template-columns: minmax(0, 1fr) 360px;
			grid-template-rows: auto 1fr;
			gap: var(--s-4) var(--s-5);
			align-items: start;
		}
		.output {
			grid-column: 1;
		}
		.keep {
			margin-block-start: calc(-1 * var(--s-2));
			padding: 0 var(--s-4) var(--s-4);
		}
	}
	.col {
		display: grid;
		gap: var(--s-4);
		min-width: 0;
	}
	.start {
		display: contents;
	}
	.inputs,
	.panel {
		padding: var(--s-4);
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
	}
	.inputs header {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: var(--s-2);
	}
	.cost {
		font-size: var(--fs-14);
	}
	.problems {
		display: flex;
		gap: var(--s-3);
		padding: var(--s-4);
		align-items: flex-start;
	}
	.problems {
		color: var(--warning);
	}
	.problems ul {
		margin: 6px 0 0;
		padding-inline-start: 1.1em;
		color: var(--text);
	}
	.warn {
		display: flex;
		gap: 8px;
		color: var(--warning);
		font-size: var(--fs-14);
	}
	.secrets summary {
		display: flex;
		align-items: center;
		gap: 6px;
		min-height: 32px;
		cursor: pointer;
		font-size: var(--fs-14);
		color: var(--muted);
	}
	.secrets[open] summary {
		margin-bottom: var(--s-2);
	}
	.secrets {
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
		padding-top: var(--s-3);
		border-top: 1px solid var(--line);
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 6px;
		font-size: var(--fs-14);
		font-weight: 550;
	}
	.small {
		font-size: var(--fs-12);
	}
	@media (pointer: coarse) {
		.secrets summary {
			min-height: 44px;
		}
	}
</style>
