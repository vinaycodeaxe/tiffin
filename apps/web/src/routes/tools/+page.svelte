<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { link } from '#lib/paths.js';
	import { catalogue, type Catalogue } from '#lib/catalogue.js';
	import { pageTitle } from '#lib/site.js';
	import PublicHead from '#lib/ui/PublicHead.svelte';
	import ToolTile from '#lib/ui/ToolTile.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let q = $state('');
	// Searching needs the whole catalogue: loaded when the visitor starts typing.
	let cat = $state.raw<Catalogue | null>(null);
	$effect(() => {
		if (q.trim() && !cat)
			void catalogue()
				.then((c) => (cat = c))
				.catch(() => {});
	});
	const hits = $derived(q.trim() && cat ? cat.searchTools(q, 50, tr).map(cat.toolCard) : null);
	const groups = $derived(data.groups);
	const icons = $derived([...new Set(groups.flatMap((g) => g.tools.map((t) => t.icon)))]);
	const TOOL_COUNT = $derived(data.total);
</script>

<PublicHead
	path="/tools"
	title={pageTitle(tr('All {TOOL_COUNT} file tools and calculators', { TOOL_COUNT }))}
	description="Search for a task like splitting a PDF, resizing a photo or converting audio. Browse free file tools and calculators that run in your browser without uploads."
/>

<div class="container page">
	<!-- Keep one copy of each icon in the document, including while the list is filtered. -->
	<svg width="0" height="0" aria-hidden="true" style="position: absolute">
		<defs>
			{#each icons as name (name)}
				<g id="tile-icon-{name}"><Icon {name} size={24} /></g>
			{/each}
		</defs>
	</svg>
	<header class="head">
		<h1>{tr('All tools')}</h1>
		<p class="muted">
			{tr('{TOOL_COUNT} tools that run entirely in your browser. Combine compatible tools into a', {
				TOOL_COUNT
			})}
			<a href={link('/recipes')}>{tr('recipe')}</a>.
		</p>
		<label class="search">
			<Icon name="search" size={18} />
			<span class="visually-hidden">{tr('Filter tools')}</span>
			<input
				class="input"
				type="search"
				bind:value={q}
				placeholder={tr('What do you need to do? e.g. “shrink a pdf”')}
				autocomplete="off"
			/>
		</label>
		{#if !hits}
			<nav class="jump" aria-label={tr('Categories')}>
				{#each groups as g (g.id)}<a href="#{g.id}">{tr(g.title)}</a>{/each}
			</nav>
		{/if}
	</header>

	{#if hits}
		<section aria-live="polite" aria-label={tr('Search results')}>
			{#if hits.length}
				<div class="grid">
					{#each hits as t (t.id)}<ToolTile tool={t} sharedIcon />{/each}
				</div>
			{:else}
				<p class="muted">
					{tr('No tool matches “{q}”. Try a simpler word like “pdf”, “photo” or “csv”.', { q })}
				</p>
			{/if}
		</section>
	{:else}
		{#each groups as g (g.id)}
			<section class="cat" id={g.id} aria-labelledby="h-{g.id}">
				<div class="cat-head">
					<h2 id="h-{g.id}">{tr(g.title)}</h2>
					<p class="muted">{tr(g.blurb)}</p>
				</div>
				<div class="grid">
					{#each g.tools as t (t.id)}<ToolTile tool={t} sharedIcon />{/each}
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
	.search {
		display: flex;
		align-items: center;
		gap: 10px;
		max-width: 560px;
		color: var(--muted);
	}
	.search .input {
		min-height: 48px;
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
		grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
	}
	@media (pointer: coarse) {
		.jump a {
			display: inline-flex;
			align-items: center;
			min-height: 44px;
		}
	}
</style>
