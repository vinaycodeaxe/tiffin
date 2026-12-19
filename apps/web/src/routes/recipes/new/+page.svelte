<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onMount, tick } from 'svelte';
	import { goto } from '$app/navigation';
	import {
		decodeRecipe,
		encodeRecipe,
		extFromMime,
		messageDetail,
		normalizeRecipe,
		phrase,
		resolveParams,
		stripSecrets,
		ToolError,
		validateRecipe,
		type Recipe,
		type RecipeStep,
		type ToolMeta
	} from '@tiffin/core';

	import { link, pageUrl } from '#lib/paths.js';
	import { CATEGORIES, FEATURED, registry, searchTools } from '#lib/registry.js';
	import { pageTitle } from '#lib/site.js';
	import { recipes } from '#lib/stores/recipes.svelte.js';
	import { toasts } from '#lib/stores/toasts.svelte.js';
	import ParamsForm from '#lib/ui/ParamsForm.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';

	const EMOJI = ['🍱', '📧', '🔎', '🖼️', '🗜️', '🔒', '🧾', '🎙️', '📊', '🪪', '✨', '🚀'];

	let name = $state<string>();
	let emoji = $state('🍱');
	let description = $state('');
	let steps = $state<RecipeStep[]>([]);
	let editingId = $state<string>();
	let open = $state(-1);
	let picking = $state(false);
	let query = $state('');
	let showAll = $state(false);
	let pickHeading = $state<HTMLHeadingElement>();
	let search = $state<HTMLInputElement>();
	let options = $state<HTMLDivElement>();
	let addButton = $state<HTMLButtonElement>();
	const stepTitles: HTMLButtonElement[] = [];

	const first = $derived(registry.get(steps[0]?.tool ?? ''));
	const last = $derived(registry.get(steps.at(-1)?.tool ?? ''));
	const displayName = $derived(name ?? (first ? tr(first.title) : tr('My recipe')));
	const stepCount = $derived(
		tr(steps.length === 1 ? '{count} step' : '{count} steps', { count: steps.length })
	);
	const recipe = $derived<Recipe>({
		schema: 'recipe/1',
		name: (name ?? first?.title ?? 'My recipe').trim() || 'Untitled recipe',
		emoji,
		description: description.trim() || undefined,
		steps
	});
	const issues = $derived(validateRecipe(recipe, registry));
	const errors = $derived(
		issues.filter((i) => i.level === 'error' && !(i.step === -1 && !steps.length))
	);
	const tools = [...new Set([...FEATURED.map((id) => registry.require(id)), ...registry.all()])];
	const transforms = tools.filter((t) => t.kind === 'transform');
	const previous = $derived(last?.kind === 'transform' ? last : undefined);
	const fits = $derived(previous ? registry.nextSteps(previous) : transforms);
	const candidates = $derived(new Set(showAll ? transforms : fits));
	// A compatible result can rank below many studios or tools for other file types.
	const matches = $derived(
		query.trim()
			? searchTools(query, tools.length, language.messages?.lookup).filter((t) => candidates.has(t))
			: null
	);
	const grouped = $derived(
		CATEGORIES.map((c) => ({
			...c,
			tools: transforms.filter((t) => t.category === c.id && candidates.has(t))
		})).filter((g) => g.tools.length)
	);

	function format(type: string) {
		if (type === '*/*') return tr('Any file type');
		if (type === 'image/*') return tr('Images');
		if (type === 'video/*') return tr('video');
		if (type === 'audio/*') return tr('audio');
		const ext = type.startsWith('.') ? type.slice(1) : extFromMime(type);
		return ext === 'bin' ? '' : ext === 'webp' ? 'WebP' : ext.toUpperCase();
	}

	function formats(types: string[]) {
		const names = [...new Set(types.map(format))];
		const shown = names.filter(Boolean).slice(0, 4);
		if (!shown.length) return tr('Depends on the input');
		return shown.join(', ') + (shown.length < names.length ? '…' : '');
	}

	function inputs(tool: ToolMeta) {
		const types = formats(tool.accepts);
		const { minFiles: min, maxFiles: max } = tool;
		if (!min || min <= 1) return types;
		const count = tr('{count} files', { count: max && max !== min ? `${min}–${max}` : min });
		return `${types} · ${max ? count : tr('at least {lo}', { lo: count })}`;
	}

	onMount(async () => {
		const params = new URLSearchParams(location.search);
		const id = params.get('id');
		const tool = params.get('tool');
		try {
			if (location.hash.length > 1) {
				load(normalizeRecipe(await decodeRecipe(location.hash.slice(1)), registry));
			} else if (id) {
				const saved = recipes.get(id);
				if (!saved)
					throw new Error(
						"This recipe isn't saved in this browser. Recipes live on the device where they were made — ask for a share link instead."
					);
				load(saved);
				editingId = id;
			} else if (tool) {
				const t = registry.get(tool);
				if (!t) throw new Error('Tool not found');
				if (t.kind !== 'transform')
					throw new ToolError(
						phrase("{title} is interactive and can't run inside a recipe.", {
							title: phrase(t.title)
						})
					);
				add(t, false);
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
		steps = r.steps.map((s) => ({ ...s, params: { ...s.params } }));
		name = r.name;
		emoji = r.emoji ?? '🍱';
		description = r.description ?? '';
		open = -1;
		resetPicker();
	}

	function resetPicker() {
		picking = false;
		query = '';
		showAll = false;
	}

	async function pick(event: MouseEvent) {
		const focusSearch = event.detail === 0 || !matchMedia('(pointer: coarse)').matches;
		picking = true;
		await tick();
		(focusSearch ? search : pickHeading)?.focus({ preventScroll: true });
		pickHeading?.scrollIntoView({ block: 'start', behavior: 'instant' });
	}

	async function done() {
		resetPicker();
		await tick();
		addButton?.focus({ preventScroll: true });
		addButton?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
	}

	function clearSearch() {
		query = '';
		search?.focus();
	}

	function searchKey(event: KeyboardEvent) {
		if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey)
			return;
		if (event.key === 'Escape' && (query || steps.length)) {
			event.preventDefault();
			if (query) clearSearch();
			else void done();
		} else if (event.key === 'Enter' && matches?.[0]) {
			event.preventDefault();
			add(matches[0]);
		} else if (event.key === 'ArrowDown') {
			event.preventDefault();
			options?.querySelector('button')?.focus();
		}
	}

	async function focusStep(index: number) {
		await tick();
		const target = index < 0 ? pickHeading : stepTitles[index];
		target?.focus({ preventScroll: true });
		target?.scrollIntoView({ block: 'center', behavior: 'instant' });
	}

	function add(t: ToolMeta, focus = true) {
		steps.push({ tool: t.id, v: t.version, params: resolveParams(t.params, {}) });
		open = steps.length - 1;
		resetPicker();
		if (focus) void focusStep(open);
	}

	function remove(i: number) {
		steps.splice(i, 1);
		open = -1;
		resetPicker();
		void focusStep(Math.min(i, steps.length - 1));
	}

	function move(i: number, d: number) {
		const j = i + d;
		if (j < 0 || j >= steps.length) return;
		const [s] = steps.splice(i, 1);
		steps.splice(j, 0, s!);
		open = j;
		resetPicker();
		void focusStep(j);
	}

	function save(): string | null {
		if (errors.length) {
			toasts.show({ kind: 'error', title: 'Fix the highlighted steps first' });
			return null;
		}
		const normalized = normalizeRecipe($state.snapshot(recipe), registry);
		const saved = recipes.save(stripSecrets(normalized, registry), editingId);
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
		let url: string;
		try {
			url = pageUrl(`/recipes/run#${await encodeRecipe($state.snapshot(recipe), registry)}`);
		} catch {
			toasts.show({ kind: 'error', title: "Couldn't create a share link for this recipe" });
			return;
		}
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

{#snippet toolOptions(list: ToolMeta[])}
	<div class="opts">
		{#each list as t (t.id)}
			<button type="button" class="opt" onclick={() => add(t)}>
				<Icon name={t.icon} size={18} />
				<span>
					<strong>{tr(t.title)}</strong><span class="muted">{tr(t.summary)}</span>
				</span>
			</button>
		{/each}
	</div>
{/snippet}

<div class="container page">
	<nav class="crumbs" aria-label={tr('Breadcrumb')}>
		<a href={link('/recipes')}>{tr('Recipes')}</a>
	</nav>
	<h1>{editingId ? tr('Edit recipe') : tr('New recipe')}</h1>

	<div class="layout">
		<div class="main">
			{#if first && last && !issues.length}
				<div class="flow card" role="status">
					<div>
						<span class="muted">{tr('Input files')}</span>
						<strong><bdi>{inputs(first)}</bdi></strong>
					</div>
					<div class="through muted small">
						{stepCount}
						<Icon name="arrow-right" size={20} />
					</div>
					<div>
						<span class="muted">{tr('Possible output')}</span>
						<strong>
							<bdi>
								{last.produces.includes('*/*')
									? tr('Depends on the input')
									: formats(last.produces)}
							</bdi>
						</strong>
					</div>
				</div>
			{/if}

			{#each errors.filter((issue) => issue.step === -1) as issue, i (i)}
				<p class="issue {issue.level}" role="alert">{tr(issue.message)}</p>
			{/each}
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
								bind:this={stepTitles[i]}
								aria-expanded={open === i}
								aria-describedby={probs.length ? `issues-${i}` : undefined}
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
						{#if probs.length}
							<div id="issues-{i}">
								{#each probs as p, k (k)}
									<p class="issue {p.level}">
										<Icon
											name={p.level === 'error' ? 'triangle-exclamation-point' : 'info'}
											size={14}
										/>
										{tr(p.message)}
									</p>
								{/each}
							</div>
						{/if}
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

			{#if !steps.length || picking}
				<section class="card picker" aria-labelledby="pick-h">
					<div class="pick-head">
						<h2 id="pick-h" tabindex="-1" bind:this={pickHeading}>
							{steps.length ? tr('Add the next step') : tr('What should happen first?')}
						</h2>
						{#if steps.length}
							<Button size="sm" variant="ghost" icon="x" onclick={done}>
								{tr('Done')}
							</Button>
						{/if}
					</div>
					<div class="search">
						<Icon name="search" size={18} />
						<input
							type="search"
							dir="auto"
							bind:this={search}
							bind:value={query}
							aria-label={tr('Search steps')}
							aria-controls="step-options"
							aria-describedby={previous ? 'pick-note' : undefined}
							placeholder={tr('Search steps')}
							autocomplete="off"
							autocapitalize="off"
							autocorrect="off"
							spellcheck="false"
							onkeydown={searchKey}
						/>
						{#if query}
							<Button
								variant="ghost"
								icon="x"
								aria-label={tr('Clear search')}
								onclick={clearSearch}
							/>
						{/if}
					</div>
					{#if previous}
						<div class="compatibility">
							<p class="muted small" id="pick-note">
								{showAll
									? tr('Incompatible files pass through unchanged.')
									: tr('Showing tools that can take what “{title}” produces.', {
											title: tr(previous.title)
										})}
							</p>
							{#if fits.length < transforms.length - 1}
								<label class="check">
									<input type="checkbox" bind:checked={showAll} />
									{tr('Show every tool')}
								</label>
							{/if}
						</div>
					{/if}
					<p
						role="status"
						class="muted"
						class:visually-hidden={!matches}
						class:eyebrow={matches?.length}
					>
						{#if matches?.length}
							{tr('Search results')} · {matches.length}
							<span class="visually-hidden"> · {tr(matches[0]?.title)}</span>
						{:else if matches}
							{tr('No matching steps. Try another search.')}
						{/if}
					</p>
					<div id="step-options" bind:this={options}>
						{#if matches}
							{#if matches.length}{@render toolOptions(matches)}{/if}
						{:else}
							{#each grouped as g (g.id)}
								<h3 class="eyebrow">{tr(g.title)}</h3>
								{@render toolOptions(g.tools)}
							{:else}
								<p class="muted">
									{tr('Nothing can follow “{title}” directly.', { title: tr(previous?.title) })}
								</p>
							{/each}
						{/if}
					</div>
				</section>
			{:else}
				<button type="button" class="add" bind:this={addButton} onclick={pick}>
					<Icon name="plus" size={18} />
					{tr('Add a step')}
				</button>
			{/if}

			{#if steps.length}
				<section class="card meta" aria-label={tr('Name and icon')}>
					<label class="field">
						<span>{tr('Name')}</span><input
							class="input"
							dir="auto"
							bind:value={() => displayName, (v) => (name = v)}
							maxlength="60"
						/>
					</label>
					<div class="emojis" role="radiogroup" aria-label={tr('Icon')}>
						{#each EMOJI as e (e)}
							<label>
								<input type="radio" name="recipe-icon" value={e} bind:group={emoji} />
								<span>{e}</span>
							</label>
						{/each}
					</div>
					<label class="field">
						<span>{tr("What it's for")} <span class="muted">{tr('(optional)')}</span></span><input
							class="input"
							dir="auto"
							bind:value={description}
							maxlength="160"
							placeholder={tr('e.g. Shrink scans before emailing them to the bank')}
						/>
					</label>
				</section>
			{/if}
		</div>

		<aside class="side">
			<section class="card panel">
				<h2 class="eyebrow">{tr('Ready?')}</h2>
				<p class="summary">
					<span aria-hidden="true">{emoji}</span>
					<strong><bdi>{displayName.trim() || tr('Untitled')}</bdi></strong>
					<span class="muted">{stepCount}</span>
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
		grid-template-columns: minmax(0, 1fr);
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
	.emojis label {
		position: relative;
	}
	.emojis input {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		margin: 0;
		opacity: 0;
		cursor: pointer;
	}
	.emojis span {
		display: grid;
		place-items: center;
		width: 44px;
		height: 44px;
		font-size: 20px;
		border-radius: 10px;
		border: 1px solid transparent;
		background: var(--tile);
	}
	.emojis input:checked + span {
		border-color: var(--primary);
		background: var(--primary-soft);
	}
	.emojis input:focus-visible + span {
		outline: 2px solid var(--focus);
		outline-offset: 2px;
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 6px;
		font-size: var(--fs-14);
		font-weight: 550;
	}
	.field .input {
		font-size: var(--fs-16);
	}
	.flow {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
		align-items: center;
		gap: var(--s-3);
		padding: var(--s-3) var(--s-4);
		font-size: var(--fs-14);
	}
	.flow strong {
		display: block;
	}
	.through {
		display: grid;
		justify-items: center;
		text-align: center;
	}
	.flow :global(svg) {
		color: var(--accent);
	}
	.flow:dir(rtl) :global(svg),
	.title:dir(rtl) :global(.lucide-chevron-right) {
		scale: -1 1;
	}
	.steps {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
	}
	.steps:empty {
		display: none;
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
		flex-wrap: wrap;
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
		flex: 1 1 128px;
		display: flex;
		align-items: center;
		gap: 6px;
		min-height: 44px;
		padding: 0;
		border: 0;
		background: none;
		text-align: start;
		cursor: pointer;
		min-width: 0;
	}
	.tools {
		display: flex;
		gap: 2px;
		margin-inline-start: auto;
	}
	@media (width < 440px) {
		.ic {
			display: none;
		}
	}
	.params {
		margin-top: var(--s-3);
		padding-top: var(--s-3);
		border-top: 1px solid var(--line);
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
	}
	.params .small,
	.issue {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.issue {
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
	.pick-head,
	.compatibility {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-2);
	}
	.compatibility {
		flex-wrap: wrap;
		row-gap: 0;
	}
	.picker h2 {
		font-size: var(--fs-20);
		scroll-margin-block-start: var(--s-6);
	}
	.search {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		padding-inline-start: var(--s-3);
		background: var(--tile);
		border: 1px solid var(--line-strong);
		border-radius: var(--r-input);
		color: var(--muted);
	}
	.search:focus-within {
		border-color: var(--focus);
		box-shadow: 0 0 0 3px color-mix(in srgb, var(--focus) 25%, transparent);
	}
	.search input {
		flex: 1;
		min-width: 0;
		min-height: 46px;
		background: none;
		color: var(--text);
		border: 0;
		outline: none;
		appearance: none;
	}
	.search input::placeholder {
		color: var(--muted);
	}
	.search input::-webkit-search-cancel-button {
		display: none;
	}
	#step-options {
		display: grid;
		gap: var(--s-3);
	}
	.opts {
		display: grid;
		gap: var(--s-2);
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 240px), 1fr));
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
	.opt > span {
		display: flex;
		flex-direction: column;
		min-width: 0;
		gap: 2px;
		color: var(--text);
	}
	.opt :global(svg),
	.params :global(svg),
	.issue :global(svg),
	.title :global(svg) {
		flex: none;
	}
	.opt .muted {
		font-size: var(--fs-12);
	}
	.check {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		font-size: var(--fs-14);
		min-height: 44px;
	}
	.check input {
		flex: none;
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
