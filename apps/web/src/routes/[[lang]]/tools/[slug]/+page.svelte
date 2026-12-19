<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { languages } from '#lib/i18n/languages.js';
	import { guideCopy } from '#lib/i18n/guide.js';
	import { untrack } from 'svelte';
	import { formatBytes, phrase, type UiMessage } from '@tiffin/core';
	import { link } from '#lib/paths.js';
	import { pageTitle } from '#lib/site.js';
	import { stats } from '#lib/stores/stats.svelte.js';
	import { toasts } from '#lib/stores/toasts.svelte.js';
	import TransformWorkspace from '#lib/tool-ui/TransformWorkspace.svelte';
	import StudioHost from '#lib/studios/StudioHost.svelte';
	import PublicHead from '#lib/ui/PublicHead.svelte';
	import PublicLink from '#lib/ui/PublicLink.svelte';
	import ToolTile from '#lib/ui/ToolTile.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	// Everything comes from the build-time load (+page.server.ts): this page ships no other tool's metadata.
	const tool = $derived(data.tool);
	const category = $derived(data.category);
	const packBytes = $derived(data.packBytes);
	const related = $derived(data.related);
	const inRecipes = $derived(data.recipes);
	const office = $derived(tool.packs?.includes('office') ?? false);
	const guideSlots = $derived.by(() => {
		const slots = language.messages?.index.guideSlots[tool.id];
		return slots && new Map(guideCopy(tool.seo).map((text, i) => [text, slots[i]]));
	});
	function guide(text: UiMessage) {
		return tr(text, undefined, typeof text === 'string' ? guideSlots?.get(text) : undefined);
	}

	const FAQ = $derived([
		...(tool.seo.faq ?? []),
		{
			q: phrase('Is {title} really free and private?', { title: phrase(tool.title) }),
			a: 'Yes. It runs entirely in your browser, so your files are never uploaded — there is no server that could see them. No sign-up, no watermarks, no daily limits.'
		},
		{
			q: 'Does it work offline?',
			a: 'Yes. Use this tool once online. You can also download code and required packs in Settings → Offline. Optional packs download separately.'
		}
	]);

	const pinned = $derived(stats.data.pinnedTools.includes(tool.id));

	// Navigating between tools reuses this page. Track the tool, not changes to the store.
	$effect(() => {
		const id = tool.id;
		if (!tool.temporary && !tool.privateWorkspace) untrack(() => stats.visitTool(id));
	});

	function togglePin() {
		if (!stats.togglePin(tool.id))
			toasts.show({
				kind: 'error',
				title: "Couldn't save your pins",
				body: 'This change only applies in this tab.'
			});
	}
</script>

<PublicHead
	path={data.path}
	preview={data.preview}
	versions={data.versions}
	title={pageTitle(guide(tool.seo.title ?? tool.title))}
	breadcrumb={{ parent: '/tools', name: tr(tool.title) }}
	description={guide(tool.seo.answer)}
/>

<div class="container page" class:translated={!!data.versions}>
	<div class="toolbar no-print">
		<nav class="crumbs" aria-label={tr('Breadcrumb')}>
			<a href={link('/tools')}>{tr('Tools')}</a>
			<Icon name="chevron-right" size={14} />
			<a href={link(`/tools#${tool.category}`)}>{tr(category?.title)}</a>
		</nav>
		{#if data.versions}
			<nav class="versions" aria-label={tr('Language')} data-sveltekit-preload-data="off">
				{#each data.versions as { lang, path } (lang)}
					{#if path !== data.path}
						<a href={link(path)} {lang} hreflang={lang}>{languages[lang]}</a>
					{/if}
				{/each}
			</nav>
		{/if}
		<div class="shortcuts">
			<PublicLink path={data.path} />
			<Button size="sm" icon={pinned ? 'pin-off' : 'pin'} onclick={togglePin}>
				{pinned ? tr('Unpin from home') : tr('Pin to home')}
			</Button>
		</div>
	</div>

	<header class="head">
		<span class="ic" aria-hidden="true"><Icon name={tool.icon} size={28} /></span>
		<div class="titles">
			<h1>{tr(tool.title)}</h1>
			<p class="muted">{guide(tool.seo.lead ?? tool.summary)}</p>
		</div>
		<div class="chips no-print">
			<Chip tone="local" icon="shield-check">{tr('Runs on your device')}</Chip>
			{#if tool.offlineReady}<Chip icon="wifi-off">{tr('Offline')}</Chip>{/if}
			{#if tool.packs?.length}<Chip tone="accent" icon={office ? 'package' : 'cpu'}>
					{office ? tr('Office engine') : tr('On-device AI')}{packBytes
						? ' ' + tr('· {packBytes} once', { packBytes: formatBytes(packBytes) })
						: ''}
				</Chip>{/if}
		</div>
	</header>

	{#key tool.id}
		{#if tool.kind === 'studio'}
			<StudioHost {tool} />
		{:else}
			<TransformWorkspace {tool} {packBytes} path={data.path} />
		{/if}
	{/key}

	<div class="info no-print">
		<section class="card about" aria-labelledby="how-h">
			<h2 id="how-h">{tr('How to use {title}', { title: tr(tool.title) })}</h2>
			<p>{guide(tool.seo.answer)}</p>
			<ol>
				{#each tool.seo.steps as s, i (i)}<li>{guide(s)}</li>{/each}
			</ol>
			{#if tool.seo.limits?.length}
				<h3>{tr('Good to know')}</h3>
				<ul>
					{#each tool.seo.limits as l, i (i)}<li>{guide(l)}</li>{/each}
				</ul>
			{/if}
			{#if data.guide}
				<p><a href={data.guide.href}>{tr(data.guide.label)}</a></p>
			{/if}
		</section>

		<section class="card faq" aria-labelledby="faq-h">
			<h2 id="faq-h">{tr('Questions')}</h2>
			{#each FAQ as f (f.q)}
				<details>
					<summary>{guide(f.q)}</summary>
					<p class="muted">{guide(f.a)}</p>
				</details>
			{/each}
		</section>
	</div>

	{#if inRecipes.length || tool.kind === 'transform'}
		<section class="block no-print" aria-labelledby="recipes-h">
			<h2 id="recipes-h">{tr('Use it in a recipe')}</h2>
			<div class="recipes">
				{#each inRecipes as r (r.id)}
					<a class="card recipe" href={link(`/recipes/${r.id}`)}>
						<span class="emoji" aria-hidden="true">{r.emoji}</span>
						<span>
							<strong>{tr(r.name)}</strong><span class="muted">
								{r.steps.map((s) => tr(s.title)).join(' → ')}
							</span>
						</span>
					</a>
				{/each}
				{#if tool.kind === 'transform'}
					<a class="card recipe new" href={link(`/recipes/new?tool=${tool.id}`)}>
						<span class="emoji" aria-hidden="true">＋</span>
						<span>
							<strong>{tr('Build your own')}</strong><span class="muted">
								{tr('Start a recipe with {title}', { title: tr(tool.title) })}
							</span>
						</span>
					</a>
				{/if}
			</div>
		</section>
	{/if}

	{#if related.length}
		<section class="block no-print" aria-labelledby="related-h">
			<h2 id="related-h">{tr('Related tools')}</h2>
			<div class="grid">
				{#each related as t (t.id)}<ToolTile tool={t} />{/each}
			</div>
		</section>
	{/if}
</div>

<style>
	.page {
		padding-top: var(--s-4);
	}
	.toolbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-3);
		flex-wrap: wrap;
	}
	.shortcuts {
		display: flex;
		flex-wrap: wrap;
		min-width: 0;
		gap: var(--s-1);
		margin-inline-start: auto;
	}
	.versions {
		display: flex;
		flex-wrap: wrap;
		font:
			var(--fs-14) system-ui,
			sans-serif;
	}
	.versions a {
		display: inline-flex;
		align-items: center;
		padding: 0 var(--s-2);
		min-height: 36px;
		text-decoration: underline;
	}
	@media (pointer: coarse) {
		.versions a {
			min-height: 44px;
		}
	}
	.crumbs {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: var(--fs-14);
		color: var(--muted);
	}
	.crumbs a {
		min-height: 24px;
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
	@media (max-width: 559px) {
		.translated .toolbar {
			gap: 4px;
		}
		.versions a {
			padding-inline: 5px;
		}
		.translated .head {
			margin: var(--s-2) 0 var(--s-4);
			gap: var(--s-2);
		}
		.translated .ic {
			display: none;
		}
		.translated .chips {
			--font-label-mono: var(--font-ui);
		}
	}
	.info {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-4);
		margin-top: var(--s-7);
	}
	@media (min-width: 900px) {
		.info {
			grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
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
		padding-inline-start: 1.3em;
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
	@media (pointer: coarse) {
		summary {
			padding-block: 10px;
		}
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
