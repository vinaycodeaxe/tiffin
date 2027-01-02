<script lang="ts">
	import { formatBytes } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { link } from '#lib/paths.js';
	import { pageTitle } from '#lib/site.js';
	import CategoryBar from '#lib/ui/CategoryBar.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import PublicHead from '#lib/ui/PublicHead.svelte';
	import RecipeCard from '#lib/ui/RecipeCard.svelte';
	import ToolList from '#lib/ui/ToolList.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<PublicHead
	path={data.path}
	title={pageTitle(`${tr(data.guide.title)} — ${tr(data.blurb)}`)}
	breadcrumb={{ parent: '/tools', name: tr(data.title) }}
	description={data.guide.description ?? tr(data.guide.summary)}
/>

<CategoryBar items={data.bar} current={data.id} />

<div class="container page">
	<nav class="crumbs" aria-label={tr('Breadcrumb')}>
		<a href={link('/tools')}>{tr('Tools')}</a>
	</nav>
	<header class="head" data-cat={data.id}>
		<span class="symbol"><Icon name={data.icon} size={26} /></span>
		<h1>{tr(data.guide.title)}</h1>
		<p class="muted">{tr(data.guide.summary)}</p>
	</header>

	<section aria-labelledby="jobs-h">
		<h2 id="jobs-h">{tr('What do you need to do?')}</h2>
		<ul class="jobs links">
			{#each data.jobs as job (job.label)}
				<li>
					<a href={job.href} data-cat={job.category}>
						<Icon name={job.icon} size={18} />
						<span><strong>{tr(job.label)}</strong><span class="muted">{tr(job.title)}</span></span>
					</a>
				</li>
			{/each}
		</ul>
	</section>

	<section aria-labelledby="all-h">
		<h2 id="all-h">{tr('All {count} tools', { count: data.count })}</h2>
		{#if data.shared}
			<p class="note muted">
				<Icon name="download" size={16} />
				{tr(
					'The converters share one engine: {size}, downloaded the first time you convert a file. After that it works offline.',
					{ size: formatBytes(data.shared, 0) }
				)}
			</p>
		{/if}
		{#if data.groups.length}
			<nav aria-labelledby="all-h">
				<ul class="groups links">
					{#each data.groups as { id, title } (id)}
						<li><a href="#{id}">{tr(title)}</a></li>
					{/each}
				</ul>
			</nav>
			{#each data.groups as { id, title, tools } (id)}
				<h3 {id}>{tr(title)}</h3>
				<ToolList {tools} columns={4} label={!data.shared} />
			{/each}
		{:else}
			<ToolList tools={data.tools} label={!data.shared} />
		{/if}
	</section>

	<section class="card know" aria-labelledby="know-h">
		<h2 id="know-h">{tr('Good to know')}</h2>
		<ul>
			{#each data.guide.notes as note (note)}<li>{tr(note)}</li>{/each}
		</ul>
	</section>

	{#if data.recipes.length}
		<section aria-labelledby="recipes-h">
			<div class="section-head">
				<h2 id="recipes-h">{tr('Several steps in one click')}</h2>
				<a class="see-all" href={link('/recipes')}>
					{tr('All recipes')}<Icon name="arrow-right" size={16} />
				</a>
			</div>
			<div class="recipe-grid three">
				{#each data.recipes as r (r.id)}
					<RecipeCard
						starter
						recipe={r}
						icon={r.icon}
						steps={r.steps}
						href={link(`/recipes/${r.id}`)}
						meta={tr(r.audience)}
					/>
				{/each}
			</div>
		</section>
	{/if}
</div>

<style>
	.page {
		padding-block-start: var(--s-4);
	}
	.crumbs {
		font-size: var(--fs-14);
	}
	.crumbs a {
		color: var(--muted);
	}
	.head {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		align-items: center;
		gap: var(--s-2) var(--s-3);
		margin-block-start: var(--s-3);
	}
	h1 {
		font-size: clamp(1.625rem, 5vw, var(--fs-40));
	}
	.head p {
		grid-column: 1 / -1;
		max-inline-size: 68ch;
	}
	section {
		margin-block-start: var(--s-6);
	}
	h2 {
		margin-block-end: var(--s-3);
		font-size: clamp(var(--fs-20), 3vw, var(--fs-24));
	}
	.section-head h2 {
		margin: 0;
	}
	h3 {
		margin-block: var(--s-5) var(--s-3);
		font-size: 1.125rem;
		/* The category bar, on top of the header's own share (app.css), and some room. */
		scroll-margin-block-start: 60px;
	}
	/* The bar has two rows here. */
	@media (800px <= width < 1180px) {
		h3 {
			scroll-margin-block-start: 98px;
		}
	}
	ul {
		margin: 0;
		padding: 0;
	}
	.jobs {
		display: grid;
		gap: var(--s-2);
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr));
		list-style: none;
	}
	.jobs a {
		display: flex;
		align-items: center;
		gap: var(--s-3);
		block-size: 100%;
		padding: 10px var(--s-3);
		border-radius: var(--r-btn);
		background: color-mix(in srgb, var(--cat) calc(var(--tint) / 2), var(--bg));
		color: var(--text);
	}
	.jobs a:hover {
		background: color-mix(in srgb, var(--cat) var(--tint), var(--bg));
		text-decoration: none;
	}
	.jobs :global(svg) {
		flex: none;
		color: var(--cat);
	}
	.jobs span {
		display: grid;
		min-inline-size: 0;
		line-height: var(--lines, 1.35);
	}
	.jobs strong {
		font-size: 0.9375rem;
		font-weight: 600;
	}
	.jobs .muted {
		font-size: 0.8125rem;
	}
	.groups {
		display: grid;
		gap: var(--s-2);
		grid-template-columns: repeat(2, minmax(0, 1fr));
		list-style: none;
	}
	.groups a {
		display: flex;
		align-items: center;
		block-size: 100%;
		min-block-size: 44px;
		padding: 6px var(--s-3);
		border: 1px solid var(--line);
		border-radius: var(--r-btn);
		background: var(--surface);
		color: var(--text);
		font-size: var(--fs-14);
		font-weight: 550;
		line-height: var(--lines, 1.25);
	}
	.groups a:hover {
		background: var(--tile);
		text-decoration: none;
	}
	@media (width >= 640px) {
		.groups {
			display: flex;
			flex-wrap: wrap;
		}
		.groups a {
			padding-inline: 10px;
			font-size: 0.8125rem;
		}
		h3 {
			margin-block-start: var(--s-6);
		}
	}
	@media (pointer: fine) {
		.groups a {
			min-block-size: 38px;
		}
	}
	.note {
		display: flex;
		align-items: baseline;
		gap: var(--s-2);
		margin: calc(-1 * var(--s-1)) 0 var(--s-3);
		font-size: var(--fs-14);
	}
	.note :global(svg) {
		flex: none;
		translate: 0 3px;
	}
	.know {
		padding: var(--s-4) var(--s-5);
		box-shadow: none;
	}
	.know h2 {
		font-size: var(--fs-20);
	}
	.know ul {
		display: grid;
		gap: var(--s-2);
		padding-inline-start: 1.2em;
	}
	.know li {
		max-inline-size: 80ch;
	}
</style>
