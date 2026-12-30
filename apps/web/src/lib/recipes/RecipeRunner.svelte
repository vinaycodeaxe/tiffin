<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount, tick } from 'svelte';
	import { goto } from '$app/navigation';
	import {
		accepts,
		CancelledError,
		formatBytes,
		type PipelineStep,
		type Recipe,
		type TFile,
		type UiMessage
	} from '@tiffin/core';
	import { withBrandKits } from '@tiffin/tools/lib/brand-kit';
	import type { RecipeInfo } from '#lib/registry.js';
	import { MODEL_PACKS, packTransfer, type Pack } from '#lib/packs.js';
	import { focusFile, holdFocus, keepFocus } from '#lib/focus.js';
	import { link } from '#lib/paths.js';
	import { executor } from '#lib/engine/executor.js';
	import { RunState } from '#lib/engine/run.svelte.js';
	import { holdFiles } from '#lib/storage/held-files.js';
	import { recipes } from '#lib/stores/recipes.svelte.js';
	import { shelf, toTFile } from '#lib/stores/shelf.svelte.js';
	import { ui } from '#lib/stores/ui.svelte.js';
	import { toasts } from '#lib/stores/toasts.svelte.js';
	import { studioDownloads } from '#lib/studios/downloads.js';
	import CameraButton from '#lib/ui/CameraButton.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import FileList from '#lib/ui/FileList.svelte';
	import RunPanel from '#lib/ui/RunPanel.svelte';
	import WorkFeed from '#lib/ui/WorkFeed.svelte';
	import BatchQueue from '#lib/ui/BatchQueue.svelte';
	import Results from '#lib/ui/Results.svelte';
	import TiffinBot from '#lib/ui/TiffinBot.svelte';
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
	let output = $state<HTMLElement>();
	const saves = studioDownloads();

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
			info.download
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
	const activeStep = $derived(
		run.running ? run.step : run.status === 'done' ? recipe.steps.length : -1
	);
	const completed = $derived(run.items.filter((item) => item.status === 'done'));
	const finished = $derived(run.status === 'done' && run.results.length > 0);
	/** How many files there are. The keyboard goes there when the button that added them makes way for them. */
	let count = $state<HTMLElement>();

	$effect(() => holdFiles([...files, ...run.results]));

	onMount(() => {
		if (ui.handoff.length) {
			add(shelf.get(ui.handoff));
			ui.handoff = [];
		}
		return () => {
			revision++;
			preparing = false;
			run.reset();
		};
	});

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
		const steps: PipelineStep[] = recipe.steps.map((s, i) => {
			const extra: Record<string, string> = {};
			for (const a of asks)
				if (a.step === i) extra[a.param] = secrets[`${a.step}.${a.param}`] ?? '';
			return { tool: s.tool, params: { ...s.params, ...extra }, onError: s.onError };
		});
		const job = run;
		const checks: UiMessage[][] = [];
		let zipRequested = false;
		const runner = withBrandKits(steps, {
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
					await waitForZip(hooks.signal);
					zipRequested = true;
				} else if (tool.id === 'archive.zip' && example === 'logo') {
					hooks.signal.throwIfAborted();
					entries = inputs;
				}
				return executor.run(tool, inputs, params, hooks);
			}
		});
		const started = job.start(steps, files, {
			recipe: true,
			recipeName: recipe.name,
			sample,
			executor: runner
		});
		void showRun();
		const ok = await started;
		if (job !== run) return;
		if (run.status === 'error') void showRun();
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

	/** The main button is always in view. What it starts, and why that failed, can be further down. */
	async function showRun() {
		await tick();
		output?.scrollIntoView({ block: 'nearest' });
	}

	function saveCopy() {
		const saved = recipes.save($state.snapshot(recipe));
		toasts.show({
			kind: 'success',
			title: 'Saved to your recipes',
			body: 'Find it on the Recipes page — it stays in this browser.'
		});
		void goto(link(`/recipes/run?id=${saved.id}`), { replace: true });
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
	</div>

	<RunPanel pinned={files.length > 0 && !finished}>
		<section class="card panel" aria-labelledby="steps-h">
			<h2 id="steps-h" class="eyebrow">
				{tr(recipe.steps.length === 1 ? '{count} step' : '{count} steps', {
					count: recipe.steps.length
				})}
			</h2>
			<RecipeSteps steps={info.steps} active={activeStep} />
			{#each downloads as p (p.id)}
				<p class="muted small">
					<Icon name="download" size={14} />
					{tr('{title}: {packTransfer} to download the first time, then it works offline.', {
						title: tr(p.title),
						packTransfer: formatBytes(packTransfer(p))
					})}
				</p>
			{/each}

			{#if required.length}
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
			{#if optional.length}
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

			{#if cost && files.length}
				<p class="muted cost"><Icon name="download" size={16} /> {cost}</p>
			{/if}
		</section>
		{#snippet button()}
			{#if pack}
				<strong>{tr('Review before saving')}</strong>
			{:else}
				<!-- Once there is a result, downloading it is the main action. -->
				<Button
					variant={finished ? 'secondary' : 'primary'}
					size="lg"
					full
					icon={run.running ? undefined : 'play'}
					busy={run.running}
					disabled={!ready}
					onclick={start}
				>
					{run.running
						? tr(run.stepLabel) || tr('Working…')
						: files.length > 1
							? tr('Run on {count} files', { count: files.length })
							: tr('Run recipe')}
				</Button>
			{/if}
			{#if run.running}<Button variant="ghost" full icon="square" onclick={() => run.cancel()}>
					{tr('Cancel')}
				</Button>{/if}
		{/snippet}
		{#snippet after()}
			{#if !savedId}
				<div class="keep">
					<Button variant="ghost" full icon="plus" onclick={saveCopy}>
						{tr('Save to my recipes')}
					</Button>
				</div>
			{/if}
		{/snippet}
	</RunPanel>

	{#if run.status !== 'idle'}
		<div class="col output" bind:this={output}>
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

			{#if run.status === 'error'}
				<section class="card oops" role="alert">
					<TiffinBot mood="oops" size={72} />
					<div>
						<strong>{tr('The recipe stopped')}</strong>
						<p>{tr(run.error)}</p>
						<Button size="sm" icon="refresh-cw" onclick={start}>{tr('Try again')}</Button>
					</div>
				</section>
			{/if}

			{#if run.status === 'done' && run.results.length}
				<Results
					{sample}
					{review}
					replaceSample={sample ? ownFiles : undefined}
					results={run.results}
					inputs={files}
					inputBytes={run.inputBytes}
					outputBytes={run.outputBytes}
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

			{#if !pack}<WorkFeed {run} />{/if}
			{#if run.items.length > 1 && !reduceFirst}
				<BatchQueue items={run.items} steps={info.steps.map((s) => s.title)} />
			{/if}
		</div>
	{/if}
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
	.problems,
	.oops {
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
	.oops div {
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
		align-items: flex-start;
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
