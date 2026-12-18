<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import {
		decodeRecipe,
		encodeRecipe,
		normalizeRecipe,
		resolveParams,
		validateRecipe,
		messageDetail,
		type Recipe,
		type RecipeStep,
		type ToolMeta
	} from '@tiffin/core';

	import { link, pageUrl } from '#lib/paths.js';
	import { CATEGORIES, registry } from '#lib/registry.js';
	import { pageTitle } from '#lib/site.js';
	import { recipes } from '#lib/stores/recipes.svelte.js';
	import { toasts } from '#lib/stores/toasts.svelte.js';
	import ParamsForm from '#lib/ui/ParamsForm.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';

	const EMOJI = ['🍱', '📧', '🔎', '🖼️', '🗜️', '🔒', '🧾', '🎙️', '📊', '🪪', '✨', '🚀'];

	let defaultName = $state('My recipe');
	let name = $state<string>();
	const displayName = $derived(
		name ?? (defaultName === 'My recipe' ? tr('My recipe') : tr(defaultName))
	);
	let emoji = $state('🍱');
	let description = $state('');
	let steps = $state<RecipeStep[]>([]);
	let editingId = $state<string | undefined>(undefined);
	let picking = $state(true);
	let showAll = $state(false);
	let open = $state(0);

	const recipe = $derived<Recipe>({
		schema: 'recipe/1',
		name: (name ?? defaultName).trim() || 'Untitled recipe',
		emoji,
		description: description.trim() || undefined,
		steps
	});
	const issues = $derived(validateRecipe(recipe, registry));
	const errors = $derived(
		issues.filter((i) => i.level === 'error' && !(i.step === -1 && !steps.length))
	);
	const last = $derived(steps.length ? registry.get(steps[steps.length - 1]!.tool) : undefined);
	const transforms = registry.all().filter((t) => t.kind === 'transform');
	const fits = $derived(last ? registry.nextSteps(last) : transforms);
	const candidates = $derived(showAll || !last ? transforms : fits);
	const grouped = $derived(
		CATEGORIES.map((c) => ({ ...c, tools: candidates.filter((t) => t.category === c.id) })).filter(
			(g) => g.tools.length
		)
	);

	onMount(async () => {
		const params = new URLSearchParams(location.search);
		const id = params.get('id');
		const tool = params.get('tool');
		try {
			if (location.hash.length > 1) {
				load(normalizeRecipe(await decodeRecipe(location.hash.slice(1)), registry));
			} else if (id && recipes.get(id)) {
				load(recipes.get(id)!);
				editingId = id;
			} else if (tool && registry.get(tool)) {
				add(registry.get(tool)!);
			}
		} catch (e) {
			toasts.show({
				kind: 'error',
				title: "Couldn't read that recipe link",
				body: messageDetail(e)
			});
		}
	});

	function load(r: Recipe) {
		name = r.name;
		emoji = r.emoji ?? '🍱';
		description = r.description ?? '';
		steps = r.steps.map((s) => ({ ...s, params: { ...s.params } }));
		picking = false;
		open = -1;
	}

	function add(t: ToolMeta) {
		steps.push({ tool: t.id, v: t.version, params: resolveParams(t.params, {}) });
		open = steps.length - 1;
		picking = false;
		showAll = false;
		if (steps.length === 1 && name === undefined && defaultName === 'My recipe')
			defaultName = t.title;
	}

	function remove(i: number) {
		steps.splice(i, 1);
		open = -1;
		if (!steps.length) picking = true;
	}

	function move(i: number, d: number) {
		const j = i + d;
		if (j < 0 || j >= steps.length) return;
		const [s] = steps.splice(i, 1);
		steps.splice(j, 0, s!);
		open = j;
	}

	function save(): string | null {
		if (errors.length) {
			toasts.show({ kind: 'error', title: 'Fix the highlighted steps first' });
			return null;
		}
		const saved = recipes.save(normalizeRecipe($state.snapshot(recipe), registry), editingId);
		editingId = saved.id;
		return saved.id;
	}

	function saveAndRun() {
		const id = save();
		if (id) void goto(link(`/recipes/run?id=${id}`));
	}

	async function copyLink() {
		if (errors.length) {
			toasts.show({ kind: 'error', title: 'Fix the highlighted steps first' });
			return;
		}
		const url = pageUrl(`/recipes/run#${await encodeRecipe($state.snapshot(recipe), registry)}`);
		try {
			await navigator.clipboard.writeText(url);
			toasts.show({
				kind: 'success',
				title: 'Share link copied',
				body: 'Anyone with it can run this recipe on their own device. Passwords are not included.'
			});
		} catch {
			toasts.show({ kind: 'info', title: 'Share link', body: url });
		}
	}

	const stepIssues = (i: number) => issues.filter((x) => x.step === i);
</script>

<svelte:head>
	<title
		>{pageTitle(editingId ? tr('Edit “{name}”', { name: displayName }) : tr('New recipe'))}</title
	>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="container page">
	<nav class="crumbs" aria-label={tr('Breadcrumb')}>
		<a href={link('/recipes')}>{tr('Recipes')}</a>
	</nav>
	<h1>{editingId ? tr('Edit recipe') : tr('New recipe')}</h1>

	<div class="layout">
		<div class="main">
			<section class="card meta" aria-label={tr('Name and icon')}>
				<div class="emojis" role="radiogroup" aria-label={tr('Icon')}>
					{#each EMOJI as e (e)}
						<button
							type="button"
							role="radio"
							aria-checked={emoji === e}
							onclick={() => (emoji = e)}
						>
							{e}
						</button>
					{/each}
				</div>
				<label class="field">
					<span>{tr('Name')}</span><input
						class="input"
						bind:value={() => displayName, (v) => (name = v)}
						maxlength="60"
					/>
				</label>
				<label class="field">
					<span>{tr("What it's for")} <span class="muted">{tr('(optional)')}</span></span><input
						class="input"
						bind:value={description}
						maxlength="160"
						placeholder={tr('e.g. Shrink scans before emailing them to the bank')}
					/>
				</label>
			</section>

			<ol class="steps" aria-label={tr('Steps')}>
				{#each steps as s, i (i)}
					{@const t = registry.get(s.tool)}
					{@const probs = stepIssues(i)}
					<li class="card step" class:bad={probs.some((p) => p.level === 'error')}>
						<div class="step-head">
							<span class="n mono">{i + 1}</span>
							<span class="ic"><Icon name={t?.icon ?? 'file'} size={18} /></span>
							<button
								type="button"
								class="title"
								aria-expanded={open === i}
								onclick={() => (open = open === i ? -1 : i)}
							>
								<strong>{t ? tr(t.title) : s.tool}</strong>
								<Icon name={open === i ? 'chevron-down' : 'chevron-right'} size={16} />
							</button>
							<div class="tools">
								<Button
									size="sm"
									variant="ghost"
									icon="arrow-up"
									onclick={() => move(i, -1)}
									disabled={i === 0}
									aria-label={tr('Move up')}
								></Button>
								<Button
									size="sm"
									variant="ghost"
									icon="arrow-down"
									onclick={() => move(i, 1)}
									disabled={i === steps.length - 1}
									aria-label={tr('Move down')}
								></Button>
								<Button
									size="sm"
									variant="ghost"
									icon="trash"
									onclick={() => remove(i)}
									aria-label={tr('Remove step')}
								></Button>
							</div>
						</div>
						{#each probs as p, k (k)}
							<p class="issue {p.level}">
								<Icon
									name={p.level === 'error' ? 'triangle-exclamation-point' : 'info'}
									size={14}
								/>
								{tr(p.message)}
							</p>
						{/each}
						{#if open === i && t}
							<div class="params">
								<ParamsForm
									specs={t.params}
									bind:values={s.params}
									hideSecrets
									idPrefix="s{i}"
									compact
								/>
								{#if t.params.some((p) => p.secret)}<p class="muted small">
										<Icon name="key-round" size={14} />
										{tr(
											'Passwords are asked for each time the recipe runs — never stored or shared.'
										)}
									</p>{/if}
								<label class="check">
									<input
										type="checkbox"
										checked={s.onError === 'skip'}
										onchange={(e) => (s.onError = e.currentTarget.checked ? 'skip' : undefined)}
									/>
									{tr('If a file fails here, skip it and keep going')}
								</label>
							</div>
						{/if}
					</li>
				{/each}
			</ol>

			{#if picking}
				<section class="card picker" aria-labelledby="pick-h">
					<div class="pick-head">
						<h2 id="pick-h">
							{steps.length ? tr('Add the next step') : tr('Pick the first step')}
						</h2>
						{#if steps.length}<Button
								size="sm"
								variant="ghost"
								icon="x"
								onclick={() => (picking = false)}
							>
								{tr('Done')}
							</Button>{/if}
					</div>
					{#if last}
						<p class="muted small">
							{tr('Showing tools that can take what “{title}” produces.', {
								title: tr(last.title)
							})}
						</p>
					{/if}
					{#each grouped as g (g.id)}
						<h3 class="eyebrow">{tr(g.title)}</h3>
						<div class="opts">
							{#each g.tools as t (t.id)}
								<button type="button" class="opt" onclick={() => add(t)}>
									<Icon name={t.icon} size={18} />
									<span>
										<strong>{tr(t.title)}</strong><span class="muted">{tr(t.summary)}</span>
									</span>
								</button>
							{/each}
						</div>
					{:else}
						<p class="muted">
							{tr('Nothing can follow “{title}” directly.', { title: tr(last?.title) })}
						</p>
					{/each}
					{#if last && fits.length < transforms.length - 1}
						<label class="check">
							<input type="checkbox" bind:checked={showAll} />
							{tr('Show every tool')}
						</label>
					{/if}
				</section>
			{:else}
				<button type="button" class="add" onclick={() => (picking = true)}>
					<Icon name="plus" size={18} />
					{tr('Add a step')}
				</button>
			{/if}
		</div>

		<aside class="side">
			<section class="card panel">
				<h2 class="eyebrow">{tr('Ready?')}</h2>
				<p class="summary">
					<span aria-hidden="true">{emoji}</span>
					<strong>{displayName || tr('Untitled')}</strong>
					<span class="muted">
						{tr(steps.length === 1 ? '{count} step' : '{count} steps', { count: steps.length })}
					</span>
				</p>
				{#if errors.length}
					<p class="issue error">
						<Icon name="triangle-exclamation-point" size={14} />
						{tr(errors.length === 1 ? '{count} problem to fix' : '{count} problems to fix', {
							count: errors.length
						})}
					</p>
				{/if}
				<Button variant="primary" full icon="play" onclick={saveAndRun} disabled={!steps.length}>
					{tr('Save & run')}
				</Button>
				<Button
					full
					icon="check"
					onclick={() =>
						save() &&
						toasts.show({
							kind: 'success',
							title: 'Recipe saved',
							body: 'It stays in this browser.'
						})}
					disabled={!steps.length}
				>
					{tr('Save')}
				</Button>
				<Button full variant="ghost" icon="link" onclick={copyLink} disabled={!steps.length}>
					{tr('Copy share link')}
				</Button>
				<p class="muted small">
					{tr(
						'Recipes are saved only in this browser. Share links carry steps and settings in the part of the URL after “#”, which browsers never send to any server.'
					)}
				</p>
			</section>
		</aside>
	</div>
</div>

<style>
	.page {
		padding-top: var(--s-5);
	}
	.crumbs {
		font-size: var(--fs-14);
	}
	.crumbs a {
		color: var(--muted);
	}
	h1 {
		font-size: var(--fs-40);
		margin: var(--s-3) 0 var(--s-5);
	}
	.layout {
		display: grid;
		gap: var(--s-5);
		align-items: start;
	}
	@media (min-width: 960px) {
		.layout {
			grid-template-columns: minmax(0, 1fr) 320px;
		}
		.side {
			position: sticky;
			top: calc(var(--header-h) + 16px);
		}
	}
	.main {
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
		min-width: 0;
	}
	.meta,
	.picker,
	.panel {
		padding: var(--s-4);
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
	}
	.emojis {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}
	.emojis button {
		width: 40px;
		height: 40px;
		font-size: 20px;
		border-radius: 10px;
		border: 1px solid transparent;
		background: var(--tile);
		cursor: pointer;
	}
	.emojis button[aria-checked='true'] {
		border-color: var(--primary);
		background: var(--primary-soft);
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 6px;
		font-size: var(--fs-14);
		font-weight: 550;
	}
	.steps {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
	}
	.step {
		padding: var(--s-3);
		box-shadow: none;
	}
	.step.bad {
		border-color: var(--danger);
	}
	.step-head {
		display: flex;
		align-items: center;
		gap: var(--s-2);
	}
	.n {
		display: grid;
		place-items: center;
		width: 24px;
		height: 24px;
		border-radius: 50%;
		background: var(--tile);
		font-size: var(--fs-12);
		color: var(--muted);
		flex: none;
	}
	.ic {
		display: grid;
		place-items: center;
		width: 34px;
		height: 34px;
		border-radius: 10px;
		background: var(--primary-soft);
		color: var(--accent);
		flex: none;
	}
	.title {
		flex: 1;
		display: flex;
		align-items: center;
		gap: 6px;
		min-height: 40px;
		border: 0;
		background: none;
		text-align: start;
		cursor: pointer;
		min-width: 0;
	}
	.tools {
		display: flex;
		gap: 2px;
	}
	.params {
		margin-top: var(--s-3);
		padding-top: var(--s-3);
		border-top: 1px solid var(--line);
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
	}
	.issue {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: var(--fs-14);
		margin-top: 6px;
	}
	.issue.error {
		color: var(--danger);
	}
	.issue.warning {
		color: var(--warning);
	}
	.add {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		min-height: 56px;
		border: 2px dashed var(--line-strong);
		border-radius: var(--r-tile);
		background: none;
		color: var(--muted);
		font-weight: 600;
		cursor: pointer;
	}
	.add:hover {
		color: var(--text);
		border-color: var(--primary);
	}
	.pick-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}
	.picker h2 {
		font-size: var(--fs-20);
	}
	.opts {
		display: grid;
		gap: var(--s-2);
		grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
	}
	.opt {
		display: flex;
		align-items: flex-start;
		gap: 10px;
		padding: var(--s-3);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		background: var(--tile);
		text-align: start;
		cursor: pointer;
		color: var(--accent);
	}
	.opt:hover {
		border-color: var(--line-strong);
		background: var(--tile-hover);
	}
	.opt span {
		display: flex;
		flex-direction: column;
		gap: 2px;
		color: var(--text);
	}
	.opt .muted {
		font-size: var(--fs-12);
	}
	.check {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		font-size: var(--fs-14);
		min-height: 40px;
	}
	.check input {
		width: 18px;
		height: 18px;
		accent-color: var(--primary);
	}
	.summary {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}
	.small {
		font-size: var(--fs-12);
	}
</style>
