<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { link } from '#lib/paths.js';
	import { catalogue, type Catalogue } from '#lib/catalogue.js';
	import { pageTitle } from '#lib/site.js';
	import PublicHead from '#lib/ui/PublicHead.svelte';
	import Button from '#lib/ui/Button.svelte';
	import SearchField from '#lib/ui/SearchField.svelte';
	import TaskLinks from '#lib/ui/TaskLinks.svelte';
	import ToolTile from '#lib/ui/ToolTile.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let q = $state('');
	// Searching needs the whole catalogue: loaded when the visitor starts typing.
	let cat = $state.raw<Catalogue | null>(null);
	let failed = $state(false);
	function load() {
		failed = false;
		void catalogue().then(
			(c) => (cat = c),
			() => (failed = true)
		);
	}
	$effect(() => {
		if (q.trim() && !cat) load();
	});
	const hits = $derived(
		q.trim() && cat ? cat.searchCatalogue(q, 50, language.messages?.lookup) : null
	);
	const groups = $derived(data.groups);
	const TOOL_COUNT = $derived(data.total);
</script>

<PublicHead
	path="/tools"
	title={pageTitle(tr('All {TOOL_COUNT} file tools and calculators', { TOOL_COUNT }))}
	description="Search for a task like splitting a PDF, resizing a photo or converting audio. Browse free file tools and calculators that run in your browser without uploads."
/>

<div class="container page">
	<header class="head">
		<h1>{tr('All tools')}</h1>
		<p class="muted">
			{tr('{TOOL_COUNT} tools that run entirely in your browser. Combine compatible tools into a', {
				TOOL_COUNT
			})}
			<a href={link('/recipes')}>{tr('recipe')}</a>.
		</p>
		<SearchField
			bind:value={q}
			label={tr('Filter tools')}
			placeholder={tr('Search tools and recipes')}
			hint={tr('What do you need to do? e.g. “shrink a pdf”')}
		/>
		{#if !q.trim()}
			<TaskLinks tasks={data.tasks} />
			<nav class="jump" aria-label={tr('Categories')}>
				{#each groups as g (g.id)}<a href="#{g.id}">{tr(g.title)}</a>{/each}
			</nav>
		{/if}
	</header>

	{#if q.trim() && !cat}
		<p role="status" class="muted">
			{#if failed}
				{tr("Couldn't load the suggestions.")}
				<Button onclick={load}>{tr('Try again')}</Button>
			{:else}
				{tr('Loading tools…')}
			{/if}
		</p>
	{:else if hits && cat}
		<section aria-live="polite" aria-label={tr('Search results')}>
			{#if hits.length}
				<div class="grid">
					{#each hits as hit (hit.kind === 'tool' ? hit.tool.id : hit.recipe.id)}
						{#if hit.kind === 'tool'}
							<ToolTile tool={cat.toolCard(hit.tool)} />
						{:else}
							{@const r = hit.recipe}
							<a class="card workflow" href={link(`/recipes/${r.id}`)}>
								<span class="kind">
									<Icon name="layers" size={16} />{tr('recipe')} ·
									{tr(r.steps.length === 1 ? '{count} step' : '{count} steps', {
										count: r.steps.length
									})}
								</span>
								<strong>{tr(r.name)}</strong>
								<span class="muted">{r.steps.map((s) => tr(s.title)).join(' · ')}</span>
							</a>
						{/if}
					{/each}
				</div>
			{:else}
				<p class="muted">
					{tr('No tool matches “{q}”. Try a simpler word like “pdf”, “photo” or “csv”.', { q })}
				</p>
			{/if}
		</section>
		{#if !hits.length}
			<TaskLinks tasks={data.tasks} />
		{/if}
	{:else}
		{#each groups as g (g.id)}
			<section class="cat" id={g.id} aria-labelledby="h-{g.id}">
				<div class="cat-head">
					<h2 id="h-{g.id}">{tr(g.title)}</h2>
					<p class="muted">{tr(g.blurb)}</p>
				</div>
				<div class="grid">
					{#each g.tools as t (t.id)}<ToolTile tool={t} />{/each}
				</div>
			</section>
		{/each}
	{/if}
</div>

<style>
	.page {
		padding-top: var(--s-6);
	}
	.head {
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
		margin-bottom: var(--s-6);
	}
	h1 {
		font-size: var(--fs-40);
	}
	.workflow {
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
		padding: var(--s-4);
		color: var(--text);
		font-size: var(--fs-14);
		box-shadow: none;
	}
	.workflow:hover {
		background: var(--tile);
		border-color: var(--line-strong);
		text-decoration: none;
	}
	.kind {
		display: flex;
		align-items: center;
		gap: 6px;
		color: var(--accent);
		font-size: var(--fs-12);
	}
	.workflow strong {
		font-size: var(--fs-16);
	}
	.jump {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.jump a {
		padding: 6px 12px;
		border-radius: 999px;
		border: 1px solid var(--line);
		color: var(--muted);
		font-size: var(--fs-14);
	}
	.jump a:hover {
		color: var(--text);
		text-decoration: none;
		border-color: var(--line-strong);
	}
	.cat {
		margin-bottom: var(--s-7);
		scroll-margin-top: calc(var(--header-h) + 16px);
	}
	.cat-head {
		display: flex;
		align-items: baseline;
		gap: var(--s-3);
		flex-wrap: wrap;
		margin-bottom: var(--s-3);
	}
	h2 {
		font-size: var(--fs-24);
	}
	.grid {
		display: grid;
		gap: var(--s-3);
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 240px), 1fr));
	}
	@media (pointer: coarse) {
		.jump a {
			display: inline-flex;
			align-items: center;
			min-height: 44px;
		}
	}
</style>
