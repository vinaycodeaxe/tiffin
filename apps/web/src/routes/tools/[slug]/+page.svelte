<script lang="ts">
	import { onMount } from 'svelte';
	import { formatBytes } from '@tiffin/core';
	import packs from '@tiffin/tools/ai/packs.json';
	import { link } from '#lib/paths.js';
	import { CATEGORIES, registry, starterRecipes, toolPath } from '#lib/registry.js';
	import { pageTitle, publicUrl } from '#lib/site.js';
	import { stats } from '#lib/stores/stats.svelte.js';
	import TransformWorkspace from '#lib/tool-ui/TransformWorkspace.svelte';
	import StudioHost from '#lib/studios/StudioHost.svelte';
	import ToolTile from '#lib/ui/ToolTile.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const tool = $derived(registry.get(data.id)!);
	const category = $derived(CATEGORIES.find((c) => c.id === tool.category));
	const packBytes = $derived(
		(tool.packs ?? []).reduce(
			(n, id) =>
				n + (packs.find((p) => p.id === id)?.files.reduce((m, f) => m + (f.bytes || 0), 0) ?? 0),
			0
		)
	);
	const related = $derived.by(() => {
		const next = registry.nextSteps(tool).filter((t) => t.id !== tool.id);
		const same = registry
			.byCategory(tool.category)
			.filter((t) => t.id !== tool.id && !next.includes(t));
		return [...next, ...same].slice(0, 6);
	});
	const inRecipes = $derived(
		starterRecipes.filter((r) => r.steps.some((s) => s.tool === tool.id)).slice(0, 3)
	);

	const FAQ = $derived([
		...(tool.seo.faq ?? []),
		{
			q: `Is ${tool.title} really free and private?`,
			a: 'Yes. It runs entirely in your browser, so your files are never uploaded — there is no server that could see them. No sign-up, no watermarks, no daily limits.'
		},
		{
			q: 'Does it work offline?',
			a: tool.offlineReady
				? 'Yes. Once the page has loaded (or you have installed Tiffin), it keeps working without an internet connection.'
				: 'After the first use downloads its engine, yes — everything is cached on your device.'
		}
	]);

	onMount(() => stats.visitTool(tool.id));
</script>

<svelte:head>
	<title>{pageTitle(`${tool.title} — free, private, works offline`)}</title>
	<meta name="description" content={tool.seo.answer} />
	<link rel="canonical" href={publicUrl(toolPath(tool))} />
	<meta property="og:title" content="{tool.title} — Tiffin" />
	<meta property="og:description" content={tool.seo.answer} />
</svelte:head>

<div class="container page">
	<nav class="crumbs no-print" aria-label="Breadcrumb">
		<a href={link('/tools')}>Tools</a>
		<Icon name="chevron-right" size={14} />
		<a href={link(`/tools#${tool.category}`)}>{category?.title}</a>
	</nav>

	<header class="head">
		<span class="ic" aria-hidden="true"><Icon name={tool.icon} size={28} /></span>
		<div class="titles">
			<h1>{tool.title}</h1>
			<p class="muted">{tool.summary}</p>
		</div>
		<div class="chips no-print">
			<Chip tone="local" icon="shield-check">Runs on your device</Chip>
			{#if tool.offlineReady}<Chip icon="wifi-off">Offline</Chip>{/if}
			{#if tool.packs?.length}<Chip tone="accent" icon="cpu">
					On-device AI{packBytes ? ` · ${formatBytes(packBytes)} once` : ''}
				</Chip>{/if}
		</div>
	</header>

	{#key tool.id}
		{#if tool.kind === 'studio'}
			<StudioHost {tool} />
		{:else}
			<TransformWorkspace {tool} />
		{/if}
	{/key}

	<div class="info no-print">
		<section class="card about" aria-labelledby="how-h">
			<h2 id="how-h">How to use {tool.title}</h2>
			<p>{tool.seo.answer}</p>
			<ol>
				{#each tool.seo.steps as s, i (i)}<li>{s}</li>{/each}
			</ol>
			{#if tool.seo.limits?.length}
				<h3>Good to know</h3>
				<ul>
					{#each tool.seo.limits as l, i (i)}<li>{l}</li>{/each}
				</ul>
			{/if}
		</section>

		<section class="card faq" aria-labelledby="faq-h">
			<h2 id="faq-h">Questions</h2>
			{#each FAQ as f (f.q)}
				<details>
					<summary>{f.q}</summary>
					<p class="muted">{f.a}</p>
				</details>
			{/each}
		</section>
	</div>

	{#if inRecipes.length || tool.kind === 'transform'}
		<section class="block no-print" aria-labelledby="recipes-h">
			<h2 id="recipes-h">Use it in a recipe</h2>
			<div class="recipes">
				{#each inRecipes as r (r.id)}
					<a class="card recipe" href={link(`/recipes/${r.id}`)}>
						<span class="emoji" aria-hidden="true">{r.emoji}</span>
						<span>
							<strong>{r.name}</strong><span class="muted">
								{r.steps.map((s) => registry.get(s.tool)?.title).join(' → ')}
							</span>
						</span>
					</a>
				{/each}
				{#if tool.kind === 'transform'}
					<a class="card recipe new" href={link(`/recipes/new?tool=${tool.id}`)}>
						<span class="emoji" aria-hidden="true">＋</span>
						<span>
							<strong>Build your own</strong><span class="muted">
								Start a recipe with {tool.title}
							</span>
						</span>
					</a>
				{/if}
			</div>
		</section>
	{/if}

	{#if related.length}
		<section class="block no-print" aria-labelledby="related-h">
			<h2 id="related-h">Related tools</h2>
			<div class="grid">
				{#each related as t (t.id)}<ToolTile tool={t} />{/each}
			</div>
		</section>
	{/if}
</div>

<style>
	.page {
		padding-top: var(--s-5);
	}
	.crumbs {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: var(--fs-14);
		color: var(--muted);
	}
	.crumbs a {
		color: var(--muted);
	}
	.head {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--s-3) var(--s-4);
		margin: var(--s-4) 0 var(--s-5);
	}
	.ic {
		display: grid;
		place-items: center;
		width: 56px;
		height: 56px;
		border-radius: 16px;
		background: var(--primary-soft);
		color: var(--accent);
	}
	.titles {
		flex: 1;
		min-width: 240px;
	}
	h1 {
		font-size: clamp(1.75rem, 4vw, var(--fs-40));
	}
	.chips {
		display: flex;
		gap: 6px;
		flex-wrap: wrap;
	}
	.info {
		display: grid;
		gap: var(--s-4);
		margin-top: var(--s-7);
	}
	@media (min-width: 900px) {
		.info {
			grid-template-columns: 3fr 2fr;
			align-items: start;
		}
	}
	.about,
	.faq {
		padding: var(--s-5);
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
		box-shadow: none;
	}
	h2 {
		font-size: var(--fs-20);
	}
	h3 {
		font-size: var(--fs-16);
	}
	ol,
	ul {
		margin: 0;
		padding-left: 1.3em;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	details {
		border-top: 1px solid var(--line);
		padding: var(--s-3) 0 0;
	}
	summary {
		cursor: pointer;
		font-weight: 600;
		min-height: 28px;
	}
	details p {
		margin-top: var(--s-2);
	}
	.block {
		margin-top: var(--s-7);
	}
	.block h2 {
		margin-bottom: var(--s-3);
	}
	.recipes {
		display: grid;
		gap: var(--s-3);
		grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
	}
	.recipe {
		display: flex;
		align-items: center;
		gap: var(--s-3);
		padding: var(--s-4);
		color: var(--text);
		box-shadow: none;
	}
	.recipe:hover {
		border-color: var(--line-strong);
		text-decoration: none;
	}
	.recipe > span:last-child {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}
	.recipe .muted {
		font-size: var(--fs-12);
	}
	.recipe.new {
		border-style: dashed;
	}
	.emoji {
		font-size: 28px;
		width: 36px;
		text-align: center;
	}
	.grid {
		display: grid;
		gap: var(--s-3);
		grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
	}
</style>
