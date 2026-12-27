<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { languages } from '#lib/i18n/languages.js';
	import { guideCopy } from '#lib/i18n/guide.js';
	import { untrack } from 'svelte';
	import { formatBytes, phrase, type MessageValues, type UiMessage } from '@tiffin/core';
	import { link } from '#lib/paths.js';
	import { pageTitle } from '#lib/site.js';
	import { stats } from '#lib/stores/stats.svelte.js';
	import { toasts } from '#lib/stores/toasts.svelte.js';
	import TransformWorkspace from '#lib/tool-ui/TransformWorkspace.svelte';
	import StudioHost from '#lib/studios/StudioHost.svelte';
	import Menu from '#lib/ui/Menu.svelte';
	import PrivacyLine from '#lib/ui/PrivacyLine.svelte';
	import PublicHead from '#lib/ui/PublicHead.svelte';
	import PublicLink from '#lib/ui/PublicLink.svelte';
	import ToolList from '#lib/ui/ToolList.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	// Everything comes from the build-time load (+page.server.ts): this page ships no other tool's metadata.
	const tool = $derived(data.tool);
	const category = $derived(data.category);
	const related = $derived(data.related);
	const inRecipes = $derived(
		data.recipes.map(({ id, name, description = '', icon, steps }) => ({
			id,
			title: name,
			summary: description,
			icon,
			href: link(`/recipes/${id}`),
			note: tr(steps.length === 1 ? '{count} step' : '{count} steps', { count: steps.length })
		}))
	);
	/** Models and engines a first run downloads. Tools with their own download button say it there. */
	const download = $derived(
		tool.packs?.some((id) => id === 'office' || id === 'engine-grammar') ? 0 : data.download
	);
	const guideSlots = $derived.by(() => {
		const slots = language.messages?.index.guideSlots[tool.id];
		return slots && new Map(guideCopy(tool.seo).map((text, i) => [text, slots[i]]));
	});
	function guide(text: UiMessage, values?: MessageValues) {
		return tr(text, values, typeof text === 'string' ? guideSlots?.get(text) : undefined);
	}
	/** Steps say “{tool}” for the main button, which shows the tool's title. */
	const button = $derived({ tool: phrase(tool.title) });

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
	let workspace = $state<{ settings(): string }>();
	const settings = $derived(workspace?.settings());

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
	breadcrumb={{
		parent: '/tools',
		category: { path: category.path, name: tr(category.title) },
		name: tr(tool.title)
	}}
	description={guide(tool.seo.answer)}
/>

<div class="container page" class:translated={!!data.versions}>
	<div class="toolbar no-print">
		<nav class="crumbs" aria-label={tr('Breadcrumb')}>
			<a href={link('/tools')}>{tr('Tools')}</a>
			<Icon name="chevron-right" size={14} />
			<a href={link(category.path)}>{tr(category.title)}</a>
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
		<Menu label={tr('Tool options')}>
			<Button variant="ghost" icon={pinned ? 'pin-off' : 'pin'} onclick={togglePin}>
				{pinned ? tr('Unpin from home') : tr('Pin to home')}
			</Button>
			<PublicLink path={data.path} />
			{#if settings}<PublicLink path={data.path} {settings} />{/if}
		</Menu>
	</div>

	<header class="head" data-cat={tool.category}>
		<span class="symbol"><Icon name={tool.icon} size={26} /></span>
		<h1>{tr(tool.title)}</h1>
		<p class="lead muted">{guide(tool.seo.lead ?? tool.summary)}</p>
		<div class="privacy"><PrivacyLine /></div>
		{#if download}
			<p class="download no-print">
				<Icon name="download" size={16} />
				{tr('The first run downloads {size} once. After that it works offline.', {
					size: formatBytes(download, download < 10_000_000 ? 1 : 0)
				})}
			</p>
		{/if}
	</header>

	{#key tool.id}
		{#if tool.kind === 'studio'}
			<StudioHost {tool} code={data.code} heights={data.heights} about={guide(tool.seo.answer)} />
		{:else}
			<TransformWorkspace bind:this={workspace} {tool} path={data.path} office={data.office} />
		{/if}
	{/key}

	<div class="info no-print">
		<section class="card about" aria-labelledby="how-h">
			<h2 id="how-h">{tr('How to use {title}', { title: tr(tool.title) })}</h2>
			<p>{guide(tool.seo.answer)}</p>
			<ol>
				{#each tool.seo.steps as s, i (i)}<li>{guide(s, button)}</li>{/each}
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
			<div class="section-head">
				<h2 id="recipes-h">{tr('Use it in a recipe')}</h2>
				{#if tool.kind === 'transform'}
					<a class="see-all" href={link(`/recipes/new?tool=${tool.id}`)}>
						<Icon name="plus" size={16} />{tr('Build your own')}
					</a>
				{/if}
			</div>
			{#if inRecipes.length}
				<ToolList tools={inRecipes} brief />
			{:else}
				<p class="muted">{tr('Start a recipe with {title}', { title: tr(tool.title) })}</p>
			{/if}
		</section>
	{/if}

	{#if related.length}
		<section class="block no-print" aria-labelledby="related-h">
			<div class="section-head"><h2 id="related-h">{tr('Related tools')}</h2></div>
			<ToolList tools={related} brief />
		</section>
	{/if}
</div>

<style>
	.page {
		padding-top: var(--s-3);
	}
	.toolbar {
		display: flex;
		align-items: center;
		gap: var(--s-2);
	}
	.versions {
		display: flex;
		flex: none;
		margin-inline-start: auto;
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
	.crumbs + :global(details) {
		margin-inline-start: auto;
	}
	@media (pointer: coarse) {
		.versions a {
			min-height: 44px;
		}
	}
	.crumbs {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 0 6px;
		font-size: var(--fs-14);
		color: var(--muted);
	}
	.crumbs a {
		min-height: 24px;
		color: var(--muted);
	}
	.head {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		align-items: center;
		gap: 0 var(--s-3);
		margin: var(--s-2) 0 var(--s-4);
	}
	h1 {
		font-size: clamp(1.625rem, 4vw, var(--fs-40));
	}
	.lead,
	.privacy,
	.download {
		grid-column: 1 / -1;
	}
	.lead {
		margin-block-start: var(--s-2);
		max-inline-size: 72ch;
	}
	.privacy,
	.download {
		margin-block-start: 6px;
	}
	.download {
		display: flex;
		align-items: baseline;
		gap: 7px;
		color: var(--muted);
		font-size: var(--fs-14);
	}
	.download > :global(svg) {
		flex: none;
		translate: 0 3px;
	}
	@media (width >= 720px) {
		.head {
			gap: 0 var(--s-4);
			margin: var(--s-3) 0 var(--s-5);
		}
		.head .symbol {
			grid-row: 1 / span 4;
			align-self: start;
			inline-size: 56px;
			block-size: 56px;
			border-radius: var(--r-tile);
		}
		h1,
		.lead,
		.privacy,
		.download {
			grid-column: 2;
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
	.info h2 {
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
	.faq details {
		border-top: 1px solid var(--line);
		padding: var(--s-3) 0 0;
	}
	.faq summary {
		cursor: pointer;
		font-weight: 600;
		min-height: 28px;
	}
	@media (pointer: coarse) {
		.faq summary {
			padding-block: 10px;
		}
	}
	.faq details p {
		margin-top: var(--s-2);
	}
	.block {
		margin-top: var(--s-7);
	}
	@media (width < 600px) {
		.about,
		.faq {
			padding: var(--s-4);
		}
		.info,
		.block {
			margin-top: var(--s-6);
		}
	}
</style>
