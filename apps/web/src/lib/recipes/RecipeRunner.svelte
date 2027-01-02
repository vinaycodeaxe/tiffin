<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount, untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { accepts, applySettings, formatBytes, readSettings, type TFile } from '@tiffin/core';
	import { MODEL_PACKS, onDevice, packTransfer, type Pack } from '#lib/packs.js';
	import { focusFile, holdFocus, keepFocus } from '#lib/focus.js';
	import { link } from '#lib/paths.js';
	import { FileLine, RunTitle, RunView, StopButton } from '#lib/run/screen.js';
	import { loadRuntime } from '#lib/run/task.svelte.js';
	import { shelf, toTFile } from '#lib/stores/shelf.svelte.js';
	import { ui } from '#lib/stores/ui.svelte.js';
	import { toasts } from '#lib/stores/toasts.svelte.js';
	import CameraButton from '#lib/ui/CameraButton.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import FileList from '#lib/ui/FileList.svelte';
	import ParamsForm from '#lib/ui/ParamsForm.svelte';
	import RunPanel from '#lib/ui/RunPanel.svelte';
	import Results from '#lib/ui/Results.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import RecipeSteps from './RecipeSteps.svelte';
	import type { RecipeTask } from './recipe-task.svelte.js';

	interface Props {
		/** What is shown here. It can be at work or over already. */
		task: RecipeTask;
		/** Frees the page for another task. */
		onanother: () => void;
	}
	let { task, onanother }: Props = $props();
	const { recipe, info, savedId, starterPath, sampleLogo } = untrack(() => task.source);
	const { asks, errors, first } = info;

	const run = $derived(task.run);
	const files = $derived(task.files);
	const { canGoOn, example, sample } = $derived(task);
	let preparing = $state(false);
	let reading = $state(0);
	let revision = 0;
	/** What the first run downloads is here already. */
	let here = $state(false);

	const cost = $derived(
		[
			example === 'pages' ? tr('Printed English only.') : '',
			info.download && !here
				? tr('The first run downloads {size} once. After that it works offline.', {
						size: formatBytes(info.download)
					})
				: ''
		]
			.filter(Boolean)
			.join(' ')
	);
	const reviewOK = $derived((example !== 'pages' || task.scanChecked) && !task.photos?.warnings);
	const required = asks.filter((a) => a.required);
	const optional = asks.filter((a) => !a.required);
	const ready = $derived(
		!errors.length && files.length > 0 && task.filled && !reading && !preparing && !task.running
	);
	const reduceFirst = first?.batch === 'reduce';
	/** Large optional downloads (e.g. the Office engine) that steps fetch the first time they run. */
	const downloads = info.packs
		.map((id) => MODEL_PACKS.find((p) => p.id === id && p.optional))
		.filter((p): p is Pack => !!p);
	const completed = $derived(
		(run?.items ?? [])
			.filter((item) => item.status === 'done')
			.map((item) => ({ index: item.index, file: task.given[item.index]! }))
	);
	const finished = $derived(run?.status === 'done' && run.results.length > 0);
	/** Long enough to show. */
	const working = $derived(!!run?.running && run.shown);
	/** It failed or was stopped. On phones, what to do now comes before the steps, not after them. */
	const ended = $derived(run?.status === 'error' || run?.status === 'cancelled');
	/** How many files there are. The keyboard goes there when the button that added them makes way for them. */
	let count = $state<HTMLElement>();

	$effect(() => {
		if (files.length) void loadRuntime().catch(() => {});
	});

	// A link can bring settings, also while the page is open.
	$effect(() => {
		const { hash } = page.url;
		if (!hash || hash === task.link) return;
		task.link = hash;
		const given = readSettings(task.offered, hash);
		if (!Object.keys(given).length) return;
		untrack(() => {
			if (!task.running) task.chosen = applySettings(task.offered, task.chosen, given);
		});
	});

	onMount(() => {
		if (ui.handoff.length) {
			add(shelf.get(ui.handoff));
			ui.handoff = [];
		}
		return () => {
			revision++;
			preparing = false;
		};
	});

	// Again after a run, which may have brought it.
	$effect(() => {
		if (!task.running) void lookForPacks();
	});
	async function lookForPacks() {
		here = info.packs.length > 0 && (await onDevice(info.packs).catch(() => false));
	}

	function clear() {
		revision++;
		task.clear();
		void focusFile();
	}

	function add(list: TFile[]) {
		if (!first) return;
		const ok = list.filter((f) => accepts(first.accepts, f.type));
		task.rejected = list.filter((f) => !accepts(first.accepts, f.type)).map((f) => f.name);
		task.arrange([...files, ...ok]);
	}

	async function onfiles(list: File[]) {
		if (task.running) return;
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
			task.sample = true;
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
		if (files.length === 1) return clear();
		task.arrange(files.filter((_, i) => i !== index));
		// Not the next file's button: people would remove that one, too, without noticing.
		void keepFocus(() => count, { preventScroll: true });
	}

	function move(from: number, to: number) {
		if (to < 0 || to >= files.length || from === to) return;
		const next = [...files];
		const [m] = next.splice(from, 1);
		next.splice(to, 0, m!);
		task.arrange(next);
	}

	async function start() {
		if (ready) await task.start();
	}

	function saveCopy() {
		const id = task.keep();
		toasts.show({
			kind: 'success',
			title: 'Saved to your recipes',
			body: 'Find it on the Recipes page — it stays in this browser.'
		});
		// Files, and what a run made of them, are only on this page.
		if (!run && !files.length) void goto(link(`/recipes/run?id=${id}`), { replace: true });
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
			<BrandPreview entries={task.entries} />
		{:catch}
			<p role="alert">{tr('Could not open the results. Check your connection and run again.')}</p>
		{/await}
	{:else if example === 'csv'}
		{#await import('./CsvReview.svelte') then { default: CsvReview }}
			<CsvReview
				inputs={completed.map(({ file }) => file)}
				checks={completed.map(({ index }) => task.reports[index] ?? [])}
				outputs={run!.results}
			/>
		{:catch}
			<p role="alert">{tr('Could not open the results. Check your connection and run again.')}</p>
		{/await}
	{:else if example === 'pages'}
		{#await import('./ScanReview.svelte') then { default: ScanReview }}
			<ScanReview file={run!.results[0]!} inputs={task.given} bind:checked={task.scanChecked} />
		{:catch}
			<p role="alert">{tr('Could not open the results. Check your connection and run again.')}</p>
		{/await}
	{/if}
{/snippet}

{#snippet work()}
	{#if run}
		<RunView
			{run}
			inputs={task.given}
			steps={info.steps.map((step) => step.title)}
			ongoon={canGoOn ? task.goOn : undefined}
			onagain={start}
			onanother={sample ? undefined : onanother}
		/>
	{/if}
{/snippet}

{#snippet choices(i: number)}
	<ParamsForm
		specs={info.steps[i]!.choices}
		idPrefix="step-{i + 1}"
		bind:values={
			() => ({ ...recipe.steps[i]!.params, ...task.chosen }), (values) => (task.chosen = values)
		}
	/>
{/snippet}

{#if run}<RunTitle {run} />{/if}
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
		{:else if run && (working || run.kept)}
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
				{:else if run?.status !== 'done'}
					{@render ownFiles()}
				{/if}
			</section>
		{/if}

		{#if task.rejected.length}
			{@const { length } = task.rejected}
			<p class="warn" role="status">
				<Icon name="info" size={16} />
				{tr("The first step ({title}) can't use {value}{value2}.", {
					title: tr(first?.title),
					value: task.rejected.slice(0, 3).join(', '),
					value2: length > 3 ? ' ' + tr('and {value} more', { value: length - 3 }) : ''
				})}
			</p>
		{/if}

		{#if ended}{@render work()}{/if}
		{#if task.problem}<p role="alert">{tr(task.problem)}</p>{/if}
	</div>

	<RunPanel pinned={files.length > 0 && !finished && !canGoOn} working={working && !run?.waiting}>
		<section class="card panel" aria-labelledby="steps-h">
			<h2 id="steps-h" class="eyebrow">
				{tr(recipe.steps.length === 1 ? '{count} step' : '{count} steps', {
					count: recipe.steps.length
				})}
			</h2>
			<RecipeSteps
				steps={info.steps}
				states={run?.steps}
				preparing={!!run && run.preparing !== null}
				queued={run?.queued}
				choices={working ? undefined : choices}
			/>
			{#if !run && !here}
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
								bind:value={task.secrets[`${a.step}.${a.param}`]}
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
								bind:value={task.secrets[`${a.step}.${a.param}`]}
							/>
						</label>
					{/each}
				</details>
			{/if}

			{#if cost && files.length && !run}
				<p class="muted cost"><Icon name="download" size={16} /> {cost}</p>
			{/if}
		</section>
		{#snippet button(free: boolean)}
			{#if run && working}
				{#if run.waiting}<strong>{tr('Review before saving')}</strong>{/if}
				<StopButton {run} />
			{:else}
				<!-- Once there is a result, or something to go on with, that is the main action. -->
				<Button
					variant={(finished && task.unchanged()) || canGoOn ? 'secondary' : 'primary'}
					size="lg"
					full
					icon="play"
					busy={task.running}
					disabled={!ready || !free}
					onclick={start}
				>
					{run?.kept && !run.running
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
						icon={task.kept ? 'check' : 'plus'}
						disabled={task.kept}
						onclick={saveCopy}
					>
						{task.kept ? tr('Saved') : tr('Save to my recipes')}
					</Button>
				</div>
			{/if}
		{/snippet}
	</RunPanel>

	{#if run && !ended}
		<div class="col output">
			{#if task.photos}
				{#await import('./PhotoReview.svelte') then { default: PhotoReview }}
					<PhotoReview
						photos={task.photos}
						inputs={completed.map(({ file }) => file)}
						total={files.length + task.rejected.length}
						onsave={task.save}
						pack={task.pack}
					/>
				{:catch}
					<p role="alert">
						{tr('Could not open the results. Check your connection and run again.')}
					</p>
					{#if task.pack}<Button icon="download" onclick={task.pack}>
							{tr('Download ZIP')}
						</Button>{/if}
				{/await}
			{/if}

			{#if run.status === 'done' && run.results.length}
				<Results
					{sample}
					{review}
					outdated={!task.unchanged()}
					replaceSample={sample ? ownFiles : undefined}
					results={run.results}
					inputs={task.given}
					inputBytes={run.inputBytes}
					outputBytes={run.outputBytes}
					warnings={Object.values(run.warnings)}
					milestone={run.milestone}
					publicPath={run.canRecommend && !task.rejected.length && reviewOK
						? starterPath
						: undefined}
					zipName="{recipe.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.zip"
					until={sample ? task.until : undefined}
					onsaved={() => (task.saved = true)}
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
		{run?.said.map((text) => tr(text)).join('. ')}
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
