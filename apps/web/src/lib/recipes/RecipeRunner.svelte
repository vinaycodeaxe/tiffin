<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { accepts, formatBytes, type PipelineStep, type Recipe, type TFile } from '@tiffin/core';
	import type { RecipeInfo } from '#lib/registry.js';
	import { MODEL_PACKS, packTransfer, type Pack } from '#lib/packs.js';
	import { link } from '#lib/paths.js';
	import { RunState } from '#lib/engine/run.svelte.js';
	import { recipes } from '#lib/stores/recipes.svelte.js';
	import { shelf, toTFile } from '#lib/stores/shelf.svelte.js';
	import { ui } from '#lib/stores/ui.svelte.js';
	import { toasts } from '#lib/stores/toasts.svelte.js';
	import DropZone from '#lib/ui/DropZone.svelte';
	import FileList from '#lib/ui/FileList.svelte';
	import WorkFeed from '#lib/ui/WorkFeed.svelte';
	import BatchQueue from '#lib/ui/BatchQueue.svelte';
	import Results from '#lib/ui/Results.svelte';
	import TiffinBot from '#lib/ui/TiffinBot.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import RecipeSteps from './RecipeSteps.svelte';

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

	const first = $derived(info.first);
	const errors = $derived(info.errors);
	const asks = $derived(info.asks);
	const required = $derived(asks.filter((a) => a.required));
	const optional = $derived(asks.filter((a) => !a.required));
	const ready = $derived(
		!errors.length &&
			files.length > 0 &&
			asks.every((a) => !a.required || secrets[`${a.step}.${a.param}`]) &&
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

	onMount(() => {
		if (ui.handoff.length) {
			add(shelf.get(ui.handoff));
			ui.handoff = [];
		}
		return () => {
			preparing = false;
			if (sample) run.reset();
		};
	});

	function clear() {
		files = [];
		sample = false;
		rejected = [];
		run.reset();
		// An aborted run can still settle after the next selection.
		run = new RunState();
	}

	function add(list: TFile[]) {
		if (!first) return;
		const ok = list.filter((f) => accepts(first.accepts, f.type));
		rejected = list.filter((f) => !accepts(first.accepts, f.type)).map((f) => f.name);
		files = [...files, ...ok];
		if (!run.running && run.status !== 'idle') run.reset();
	}

	async function onfiles(list: File[]) {
		reading++;
		try {
			const t = await Promise.all(list.map((f) => toTFile(f)));
			if (sample) clear();
			shelf.add(t);
			add(t);
		} catch {
			toasts.show({
				kind: 'error',
				title: "Couldn't read the files",
				body: 'Try choosing them again.'
			});
		} finally {
			reading--;
		}
	}

	async function tryLogo() {
		if (!sampleLogo || preparing || reading || files.length) return;
		const job = run;
		preparing = true;
		try {
			const image = new Image();
			image.src = sampleLogo;
			await image.decode();
			const canvas = new OffscreenCanvas(image.naturalWidth, image.naturalHeight);
			const ctx = canvas.getContext('2d');
			if (!ctx) throw new Error('Canvas unavailable');
			ctx.drawImage(image, 0, 0);
			const blob = await canvas.convertToBlob({ type: 'image/png' });
			// A real selection made while the logo rendered always takes precedence.
			if (!preparing || job !== run || reading || files.length) return;
			add([{ name: 'sample-logo.png', type: blob.type, blob }]);
			sample = true;
		} catch {
			toasts.show({
				kind: 'error',
				title: "Couldn't create the sample image",
				body: 'Try again or choose a file from your device.'
			});
			return;
		} finally {
			preparing = false;
		}
		await start();
	}

	function remove(index: number) {
		if (files.length === 1) clear();
		else files = files.filter((_, i) => i !== index);
	}

	function move(from: number, to: number) {
		if (to < 0 || to >= files.length) return;
		const next = [...files];
		const [m] = next.splice(from, 1);
		next.splice(to, 0, m!);
		files = next;
	}

	async function start() {
		const steps: PipelineStep[] = recipe.steps.map((s, i) => {
			const extra: Record<string, string> = {};
			for (const a of asks)
				if (a.step === i) extra[a.param] = secrets[`${a.step}.${a.param}`] ?? '';
			return { tool: s.tool, params: { ...s.params, ...extra }, onError: s.onError };
		});
		const job = run;
		const ok = await job.start(steps, files, { recipe: true, recipeName: recipe.name, sample });
		if (job === run && !sample && ok && run.results.length) {
			shelf.add(run.results, 'recipe');
			if (savedId) recipes.markRun(savedId);
		}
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
		onclick={tryLogo}
		disabled={preparing || reading > 0}
		busy={preparing}
	>
		{preparing ? tr('Preparing…') : tr('Try a sample logo')}
	</Button>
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
			<DropZone
				variant="hero"
				accept={first?.accepts ?? []}
				paste
				{onfiles}
				alternate={sampleLogo && !errors.length ? trySample : undefined}
				title={tr('Drop files to run “{name}”', {
					name: starterPath ? tr(recipe.name) : recipe.name
				})}
				hint={tr('Runs every step on this device · nothing is uploaded')}
			/>
		{:else}
			<section class="card inputs" aria-label={tr('Input files')}>
				<header>
					<strong>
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
				<FileList
					{files}
					orderable={reduceFirst}
					onremove={sample ? undefined : remove}
					onmove={move}
				/>
				{#if !sample}
					<DropZone
						{onfiles}
						accept={first?.accepts ?? []}
						title={tr('Add more')}
						hint={tr('Drop or choose')}
					/>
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

		{#if run.status !== 'idle'}
			<WorkFeed {run} />
			{#if run.items.length > 1 && !reduceFirst}
				<BatchQueue items={run.items} steps={info.steps.map((s) => s.title)} />
			{/if}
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
				results={run.results}
				inputs={files}
				inputBytes={run.inputBytes}
				outputBytes={run.outputBytes}
				publicPath={run.canRecommend && !rejected.length ? starterPath : undefined}
				zipName="{recipe.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.zip"
			/>
		{/if}
	</div>

	<aside class="col side">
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

			<Button
				variant="primary"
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
			{#if run.running}<Button variant="ghost" full icon="square" onclick={() => run.cancel()}>
					{tr('Cancel')}
				</Button>{/if}
			{#if !savedId}
				<Button variant="ghost" full icon="plus" onclick={saveCopy}>
					{tr('Save to my recipes')}
				</Button>
			{/if}
		</section>
	</aside>
</div>

<style>
	.runner {
		display: grid;
		gap: var(--s-5);
		align-items: start;
	}
	@media (min-width: 960px) {
		.runner {
			grid-template-columns: minmax(0, 1fr) 360px;
		}
		.side {
			position: sticky;
			top: calc(var(--header-h) + 16px);
		}
	}
	.col {
		display: grid;
		gap: var(--s-4);
		min-width: 0;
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
		justify-content: space-between;
		align-items: center;
		gap: var(--s-2);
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
