<script lang="ts">
	import { formatBytes } from '@tiffin/core';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { link } from '#lib/paths.js';
	import { catalogue, type Catalogue } from '#lib/catalogue.js';
	import { pageTitle } from '#lib/site.js';
	import PublicHead from '#lib/ui/PublicHead.svelte';
	import Button from '#lib/ui/Button.svelte';
	import CategoryBar from '#lib/ui/CategoryBar.svelte';
	import SearchField from '#lib/ui/SearchField.svelte';
	import TaskLinks from '#lib/ui/TaskLinks.svelte';
	import ToolList from '#lib/ui/ToolList.svelte';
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
	const hits = $derived.by(() => {
		const found = cat;
		if (!q.trim() || !found) return null;
		return found.searchCatalogue(q, 50, language.messages?.lookup).map((hit) => {
			if (hit.kind === 'tool') return found.toolCard(hit.tool);
			const { id, name, icon, steps } = hit.recipe;
			const count = tr(steps.length === 1 ? '{count} step' : '{count} steps', {
				count: steps.length
			});
			return {
				id,
				title: name,
				summary: steps.map((s) => tr(s.title)).join(' · '),
				icon,
				href: link(`/recipes/${id}`),
				note: `${tr('recipe')} · ${count}`
			};
		});
	});
	const TOOL_COUNT = $derived(data.total);
	const bar = $derived([
		{ id: 'popular', title: 'Popular', icon: 'star', href: '#popular' },
		...data.groups.map(({ id, title, icon }) => ({ id, title, icon, href: `#${id}` }))
	]);
	// In the order of the language being read.
	const all = $derived(
		data.all
			.map(({ title, href }) => ({ title: tr(title), href }))
			.sort((a, b) => a.title.localeCompare(b.title, language.current))
	);
</script>

<PublicHead
	path="/tools"
	title={pageTitle(tr('All {TOOL_COUNT} file tools and calculators', { TOOL_COUNT }))}
	description="Search for a task like splitting a PDF, resizing a photo or converting audio. Browse free file tools and calculators that run in your browser without uploads."
/>

<header class="container head">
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
</header>

{#if q.trim()}
	<div class="container results">
		{#if !cat}
			<p role="status" class="muted">
				{#if failed}
					{tr("Couldn't load the suggestions.")}
					<Button onclick={load}>{tr('Try again')}</Button>
				{:else}
					{tr('Loading tools…')}
				{/if}
			</p>
		{:else if hits}
			<section aria-live="polite" aria-label={tr('Search results')}>
				{#if hits.length}
					<ToolList tools={hits} />
				{:else}
					<p class="muted">
						{tr('No tool matches “{q}”. Try a simpler word like “pdf”, “photo” or “csv”.', { q })}
					</p>
				{/if}
			</section>
			{#if !hits.length}
				<TaskLinks tasks={data.tasks} />
			{/if}
		{/if}
	</div>
{:else}
	<CategoryBar items={bar} spy />
	<div class="container">
		<section id="popular" aria-labelledby="h-popular">
			<div class="section-head">
				<h2 id="h-popular">
					<span class="symbol"><Icon name="star" size={18} /></span>{tr('Popular tools')}
				</h2>
			</div>
			<ToolList tools={data.popular} brief columns={4} />
		</section>
		{#each data.groups as g (g.id)}
			<section id={g.id} data-cat={g.id} aria-labelledby="h-{g.id}">
				<div class="section-head">
					<h2 id="h-{g.id}">
						<span class="symbol"><Icon name={g.icon} size={18} /></span>{tr(g.title)}
					</h2>
					<a
						class="see-all"
						href={g.href}
						aria-label="{tr('See all {count}', { count: g.count })} · {tr(g.title)}"
					>
						{tr('See all {count}', { count: g.count })}<Icon name="arrow-right" size={16} />
					</a>
				</div>
				<p class="blurb muted">
					<span class="about">{tr(g.blurb)}</span>
					{#if g.shared}<span>
							{tr('One {size} download runs all the converters.', {
								size: formatBytes(g.shared, 0)
							})}
						</span>{/if}
				</p>
				<ToolList tools={g.tools} brief label={!g.shared} />
			</section>
		{/each}
		<!-- Closed, but in the page: one plain link to every tool and size, for find-in-page and search engines. -->
		<details class="card">
			<summary><Icon name="list" size={18} />{tr('Every tool from A to Z')}</summary>
			<ul class="links">
				{#each all as t (t.href)}<li><a href={t.href}>{t.title}</a></li>{/each}
			</ul>
		</details>
	</div>
{/if}

<style>
	.head {
		display: grid;
		justify-items: start;
		gap: var(--s-3);
		padding-block: var(--s-5) var(--s-4);
	}
	.head :global(.search) {
		inline-size: 100%;
	}
	h1 {
		font-size: clamp(1.75rem, 5vw, var(--fs-40));
	}
	.results {
		padding-block-start: var(--s-2);
	}
	section {
		padding-block-start: var(--s-5);
		/* The category bar, on top of the header's own share (app.css). */
		scroll-margin-block-start: 42px;
	}
	.results section {
		padding: 0;
	}
	.section-head {
		margin-block-end: var(--s-2);
	}
	h2 {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	h2 .symbol {
		inline-size: 34px;
		block-size: 34px;
		border-radius: 10px;
	}
	.blurb {
		display: flex;
		flex-wrap: wrap;
		gap: 0 var(--s-3);
		margin-block-end: var(--s-3);
		font-size: var(--fs-14);
	}
	@media (width < 640px) {
		.blurb {
			margin-block-end: var(--s-2);
		}
		/* The rows below say as much. */
		.about {
			display: none;
		}
	}
	@media (width >= 640px) {
		section {
			padding-block-start: var(--s-6);
		}
	}
	/* The bar has two rows here. */
	@media (800px <= width < 1180px) {
		section {
			scroll-margin-block-start: 80px;
		}
	}
	details {
		margin-block-start: var(--s-6);
		box-shadow: none;
	}
	summary {
		display: flex;
		align-items: center;
		gap: 10px;
		min-block-size: 56px;
		padding-inline: var(--s-4);
		border-radius: inherit;
		font-weight: 600;
		cursor: pointer;
	}
	summary::after {
		content: '';
		inline-size: 8px;
		block-size: 8px;
		margin-inline: auto 4px;
		border: solid var(--muted);
		border-width: 0 2px 2px 0;
		rotate: 45deg;
		translate: 0 -2px;
	}
	details[open] summary::after {
		rotate: 225deg;
		translate: 0 2px;
	}
	summary::-webkit-details-marker {
		display: none;
	}
	ul {
		columns: 210px;
		column-gap: var(--s-5);
		list-style: none;
		margin: 0;
		padding: 0 var(--s-4) var(--s-4);
	}
	li {
		break-inside: avoid;
	}
	li a {
		display: flex;
		align-items: center;
		min-block-size: 32px;
		padding-block: 4px;
		color: var(--text);
		font-size: var(--fs-14);
		line-height: var(--lines, 1.35);
	}
	li a:hover {
		color: var(--accent);
		text-decoration: underline;
	}
	@media (pointer: coarse) {
		li a {
			min-block-size: 44px;
		}
	}
</style>
