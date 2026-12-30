<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { versions as toolVersions } from '#lib/i18n/tool-pages.js';
	import { link } from '#lib/paths.js';
	import { tabTitle } from '#lib/run/tab.svelte.js';
	import { publicUrl, SITE } from '#lib/site.js';

	let {
		path,
		title,
		description,
		socialTitle,
		preview,
		versions,
		breadcrumb
	}: {
		path: `/${string}`;
		title: string;
		description: string;
		socialTitle?: string;
		preview?: { path: `/${string}`; alt: string };
		versions?: ReturnType<typeof toolVersions>;
		breadcrumb?: {
			parent: '/tools' | '/recipes';
			category?: { path: `/${string}`; name: string };
			tool?: { path: `/${string}`; name: string };
			name: string;
		};
	} = $props();

	const url = $derived(publicUrl(path));
	const crumbs = $derived(
		breadcrumb && [
			{
				path: breadcrumb.parent,
				name: breadcrumb.parent === '/tools' ? tr('Tools') : tr('Recipes')
			},
			...[breadcrumb.category, breadcrumb.tool].filter((crumb) => !!crumb),
			{ path, name: breadcrumb.name }
		]
	);
	const locales = { en: 'en_US', hi: 'hi_IN', es: 'es_ES' };
	const image = $derived(publicUrl(preview?.path ?? '/tiffin-preview.png'));
	const alt = $derived(
		preview?.alt ??
			'Tiffin — private tools for PDFs, images, audio and more. No uploads. Works offline.'
	);
</script>

<svelte:head>
	<title>{tabTitle(title)}</title>
	<meta name="description" content={description} />
	<link rel="canonical" href={url} />
	{#if versions}
		{#each versions as version (version.lang)}
			<link rel="alternate" hreflang={version.lang} href={publicUrl(version.path)} />
			{#if version.lang === 'en'}
				<link rel="alternate" hreflang="x-default" href={publicUrl(version.path)} />
			{/if}
			{#if version.path === path}
				<meta property="og:locale" content={locales[version.lang]} />
			{:else}
				<meta property="og:locale:alternate" content={locales[version.lang]} />
			{/if}
		{/each}
	{/if}
	<meta property="og:type" content="website" />
	<meta property="og:url" content={url} />
	<meta property="og:title" content={socialTitle ?? title} />
	<meta property="og:description" content={description} />
	<meta property="og:image" content={image} />
	<meta property="og:image:type" content="image/png" />
	<meta property="og:image:width" content="1200" />
	<meta property="og:image:height" content="630" />
	<meta property="og:image:alt" content={alt} />
	<meta name="twitter:card" content="summary_large_image" />
	<meta name="twitter:title" content={socialTitle ?? title} />
	<meta name="twitter:description" content={description} />
	<meta name="twitter:image" content={image} />
	<meta name="twitter:image:alt" content={alt} />
</svelte:head>

<!-- Microdata needs no inline script. A subdirectory isn't a separate site in Search. -->
{#if path === '/' && link('/') === '/'}
	<div itemscope itemtype="https://schema.org/WebSite">
		<meta itemprop="name" content={SITE.name} />
		<link itemprop="url" href={url} />
	</div>
{:else if crumbs}
	<div itemscope itemtype="https://schema.org/BreadcrumbList">
		{#each crumbs as crumb, i (crumb.path)}
			<div itemprop="itemListElement" itemscope itemtype="https://schema.org/ListItem">
				<meta itemprop="position" content={String(i + 1)} />
				<meta itemprop="name" content={crumb.name} />
				<link itemprop="item" href={publicUrl(crumb.path)} />
			</div>
		{/each}
	</div>
{/if}
