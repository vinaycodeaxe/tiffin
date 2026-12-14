<script lang="ts">
	import { formatBytes } from '@tiffin/core';
	import { link } from '#lib/paths.js';
	import { catalogue, type Catalogue } from '#lib/catalogue.js';
	import { pageTitle, publicUrl, SITE } from '#lib/site.js';
	import { prefs } from '#lib/stores/prefs.svelte.js';
	import { recipes } from '#lib/stores/recipes.svelte.js';
	import { stats } from '#lib/stores/stats.svelte.js';
	import MagicDrop from '#lib/home/MagicDrop.svelte';
	import ToolTile from '#lib/ui/ToolTile.svelte';
	import RecipeCard from '#lib/ui/RecipeCard.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const featured = $derived(data.featured);
	const total = $derived(data.total);
	// Recent tools and the visitor's own recipes live only in this browser; showing them needs the whole
	// catalogue, loaded after the page when there are any.
	let cat = $state.raw<Catalogue | null>(null);
	$effect(() => {
		if (!cat && (stats.data.recentTools.length || recipes.items.length))
			void catalogue()
				.then((c) => (cat = c))
				.catch(() => {});
	});
	const recent = $derived.by(() => {
		if (!cat) return [];
		const { registry, toolCard } = cat;
		return stats.data.recentTools
			.map((id) => registry.get(id))
			.filter((t) => !!t)
			.slice(0, 6)
			.map(toolCard);
	});
	const mine = $derived(
		cat
			? [...recipes.items]
					.sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updated - a.updated)
					.slice(0, 2)
			: []
	);
	const showImpact = $derived(prefs.stats && !prefs.calm && stats.data.runs > 0);
	const description = $derived(
		`${total} free tools and one-click Recipes for PDFs, images, audio and data. Everything runs on your device — no uploads, works offline.`
	);
</script>

<svelte:head>
	<title>{pageTitle()}</title>
	<meta name="description" content={description} />
	<link rel="canonical" href={publicUrl('/')} />
	<meta property="og:title" content="Tiffin — your files never leave your device" />
	<meta property="og:description" content={description} />
</svelte:head>

<section class="hero grid-bg">
	<div class="container inner">
		<p class="eyebrow pill">
			<Icon name="shield-check" size={14} /> 0 bytes uploaded<span class="wide">
				&nbsp;· enforced by your browser
			</span>
		</p>
		<h1>Your files never leave your device.</h1>
		<p class="lede">
			{total} tools for PDFs, images, audio and data — plus <strong>Recipes</strong> that chain them into
			one-click workflows you can share as a link. All running in your browser, even offline.
		</p>
		<MagicDrop />
		<ul class="proof" aria-label="Guarantees">
			<li><Icon name="wifi-off" size={16} /> Works in airplane mode</li>
			<li><Icon name="cpu" size={16} /> AI runs on your device</li>
			<li><Icon name="zap" size={16} /> No limits, no sign-up</li>
			<!-- Only while the source is published (SOURCE_URL). -->
			{#if SITE.source}<li><Icon name="git-branch" size={16} /> Open source</li>{/if}
		</ul>
	</div>
</section>

{#if recent.length}
	<section class="container block" aria-labelledby="continue-h">
		<div class="head">
			<h2 id="continue-h">Continue</h2>
		</div>
		<div class="chips">
			{#each recent as t (t.id)}
				<a class="recent" href={t.href}><Icon name={t.icon} size={16} /> {t.title}</a>
			{/each}
		</div>
	</section>
{/if}

<section class="container block" aria-labelledby="recipes-h">
	<div class="head">
		<div>
			<p class="eyebrow">The Tiffin difference</p>
			<h2 id="recipes-h">Recipes: many steps, one click</h2>
			<p class="muted sub">
				Stack tools into a workflow once — run it on one file or a hundred. Share it as a link; the
				recipe travels, your files never do.
			</p>
		</div>
		<Button href={link('/recipes/new')} icon="plus">New recipe</Button>
	</div>
	<div class="recipes">
		{#each mine as r (r.id)}
			<RecipeCard
				recipe={r}
				steps={cat?.recipeSteps(r) ?? []}
				href={link(`/recipes/run?id=${r.id}`)}
				badge="Yours"
				meta="{r.runs} run{r.runs === 1 ? '' : 's'}"
			/>
		{/each}
		{#each data.starters.slice(0, 6 - mine.length) as r (r.id)}
			<RecipeCard recipe={r} steps={r.steps} href={link(`/recipes/${r.id}`)} meta={r.audience} />
		{/each}
	</div>
	<p class="more">
		<a href={link('/recipes')}>All recipes <Icon name="arrow-right" size={14} /></a>
	</p>
</section>

<section class="container block" aria-labelledby="popular-h">
	<div class="head">
		<h2 id="popular-h">Popular tools</h2>
		<a href={link('/tools')} class="see">All {total} tools <Icon name="arrow-right" size={14} /></a>
	</div>
	<div class="bento">
		{#each featured as t, i (t.id)}
			<ToolTile tool={t} size={i < 2 ? 'lg' : 'sm'} />
		{/each}
	</div>
</section>

<section class="container block" aria-labelledby="cats-h">
	<h2 id="cats-h" class="head">Browse by kind</h2>
	<div class="cats">
		{#each data.categories as c (c.id)}
			<a class="cat card" href={link(`/tools#${c.id}`)}>
				<strong>{c.title}</strong>
				<span class="muted">{c.blurb}</span>
				<span class="mono count">{c.count} tools</span>
			</a>
		{/each}
	</div>
</section>

{#if showImpact}
	<section class="container block" aria-labelledby="impact-h">
		<div class="card impact">
			<h2 id="impact-h">
				Your impact <span class="muted small">· counted only in this browser</span>
			</h2>
			<dl>
				<div>
					<dt>Files handled</dt>
					<dd class="mono">{stats.data.files.toLocaleString()}</dd>
				</div>
				<div>
					<dt>Kept off the cloud</dt>
					<dd class="mono">{formatBytes(stats.data.keptLocal)}</dd>
				</div>
				<div>
					<dt>Space saved</dt>
					<dd class="mono">{formatBytes(stats.data.saved)}</dd>
				</div>
				<div>
					<dt>Recipe runs</dt>
					<dd class="mono">{stats.data.recipeRuns.toLocaleString()}</dd>
				</div>
			</dl>
		</div>
	</section>
{/if}

<section class="container block" aria-labelledby="how-h">
	<div class="card how">
		<div>
			<h2 id="how-h">How can it work without uploading?</h2>
			<p class="muted">
				Tiffin ships the tools to you instead of shipping your files to a server. PDF engines, image
				codecs, OCR and AI models run inside your browser tab using WebAssembly. The site's security
				policy forbids it from connecting anywhere else, and you can watch the live request counter
				in the
				<a href={link('/privacy')}>Privacy center</a>.
			</p>
		</div>
		<Button href={link('/privacy')} icon="shield">See the proof</Button>
	</div>
</section>

<style>
	.hero {
		border-bottom: 1px solid var(--line);
		padding: var(--s-7) 0 var(--s-6);
		background-position: center top;
	}
	.inner {
		display: flex;
		flex-direction: column;
		align-items: center;
		text-align: center;
		gap: var(--s-4);
		max-width: 860px;
	}
	.pill {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 6px 12px;
		border-radius: 999px;
		background: var(--local-soft);
		color: var(--local);
	}
	.wide {
		display: none;
	}
	@media (min-width: 520px) {
		.wide {
			display: inline;
		}
	}
	h1 {
		font-size: clamp(2.1rem, 6vw, var(--fs-48));
		letter-spacing: -0.035em;
		max-width: 16ch;
	}
	.lede {
		font-size: clamp(1rem, 2.2vw, 1.2rem);
		color: var(--muted);
		max-width: 60ch;
	}
	.lede strong {
		color: var(--text);
	}
	.proof {
		list-style: none;
		margin: var(--s-2) 0 0;
		padding: 0;
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: var(--s-2) var(--s-5);
		color: var(--muted);
		font-size: var(--fs-14);
	}
	.proof li {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.block {
		margin-top: var(--s-7);
	}
	.head {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: var(--s-3);
		flex-wrap: wrap;
		margin-bottom: var(--s-4);
	}
	h2 {
		font-size: var(--fs-24);
	}
	.sub {
		max-width: 62ch;
		margin-top: 6px;
	}
	.see,
	.more a {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font-weight: 600;
	}
	.more {
		margin-top: var(--s-3);
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-2);
	}
	.recent {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-height: 40px;
		padding: 0 14px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--tile);
		color: var(--text);
		font-size: var(--fs-14);
		font-weight: 550;
	}
	.recent:hover {
		background: var(--tile-hover);
		text-decoration: none;
	}
	.recipes {
		display: grid;
		gap: var(--s-3);
		grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
	}
	.bento {
		display: grid;
		gap: var(--s-3);
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}
	@media (min-width: 720px) {
		.bento {
			grid-template-columns: repeat(4, minmax(0, 1fr));
		}
	}
	.cats {
		display: grid;
		gap: var(--s-3);
		grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
	}
	.cat {
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: var(--s-4);
		color: var(--text);
		box-shadow: none;
		transition: border-color var(--t-micro) var(--ease);
	}
	.cat:hover {
		border-color: var(--line-strong);
		text-decoration: none;
	}
	.cat .muted {
		font-size: var(--fs-14);
	}
	.count {
		margin-top: 6px;
		font-size: var(--fs-12);
		color: var(--accent);
	}
	.impact {
		padding: var(--s-5);
	}
	.impact h2 {
		font-size: var(--fs-20);
	}
	.small {
		font-size: var(--fs-14);
		font-weight: 500;
	}
	dl {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
		gap: var(--s-4);
		margin: var(--s-4) 0 0;
	}
	dt {
		color: var(--muted);
		font-size: var(--fs-14);
	}
	dd {
		margin: 4px 0 0;
		font-size: var(--fs-24);
		font-weight: 650;
		color: var(--local);
	}
	.how {
		padding: var(--s-5);
		display: flex;
		gap: var(--s-4);
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
	}
	.how > div {
		max-width: 70ch;
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
	}
	@media (pointer: coarse) {
		.see,
		.more a {
			min-height: 44px;
		}
	}
</style>
