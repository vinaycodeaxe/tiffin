<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { goto } from '$app/navigation';
	import { encodeRecipe, type Recipe } from '@tiffin/core';
	import { catalogue } from '#lib/catalogue.js';
	import { link } from '#lib/paths.js';
	import { pageTitle } from '#lib/site.js';
	import { toasts } from '#lib/stores/toasts.svelte.js';
	import RecipeTasks from '#lib/recipes/RecipeTasks.svelte';
	import PublicHead from '#lib/ui/PublicHead.svelte';
	import PublicLink from '#lib/ui/PublicLink.svelte';
	import PrivacyLine from '#lib/ui/PrivacyLine.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const recipe = $derived(data.recipe);
	const title = $derived(tr(data.guide.title));
	const description = $derived(tr(data.guide.summary));

	/** What was chosen on this page goes along. */
	let runner = $state<{ settings(): string; asSet(): Recipe }>();
	const settings = $derived(runner?.settings());

	async function customize() {
		try {
			const { registry } = await catalogue();
			const code = await encodeRecipe(runner?.asSet() ?? recipe, registry);
			void goto(link(`/recipes/new#${code}`));
		} catch {
			toasts.show({
				kind: 'error',
				title: "Couldn't open the recipe builder",
				body: 'Try reloading the page.'
			});
		}
	}
</script>

<PublicHead
	path={data.path}
	preview={data.preview}
	title={pageTitle(title)}
	breadcrumb={{ parent: '/recipes', name: title }}
	{description}
/>

<div class="container page">
	<nav class="crumbs" aria-label={tr('Breadcrumb')}>
		<a href={link('/recipes')}>{tr('Recipes')}</a>
	</nav>
	<header class="head">
		<div class="titles">
			<div class="heading">
				<span class="symbol"><Icon name={data.icon} size={26} /></span>
				<h1>{title}</h1>
			</div>
			<p class="muted">{description}</p>
			<PrivacyLine />
			{#if data.checker}
				<p>
					{tr('Upload or live photo? Check your notice with')}
					<a href={data.checker}>
						{tr('Application file checker')}
					</a>
					{tr('first.')}
				</p>
			{/if}
		</div>
		<div class="actions">
			<Button icon="pencil" onclick={customize}>{tr('Customize')}</Button>
			<PublicLink path={data.path} {settings} />
		</div>
	</header>
	{#key recipe.id}
		<RecipeTasks
			bind:this={runner}
			address={data.path}
			starterPath={data.path}
			sampleLogo={data.sampleLogo}
			icon={data.icon}
			{recipe}
			info={data.info}
		/>
	{/key}
	<div class="more">
		<section aria-labelledby="tip-h">
			<h2 id="tip-h">{tr('What to check')}</h2>
			<p>{tr(data.guide.hint)}</p>
			<p class="muted small">{tr('For: {audience}', { audience: tr(recipe.audience) })}</p>
		</section>
		<nav aria-labelledby="related-h">
			<h2 id="related-h">{tr('Related recipes')}</h2>
			{#each data.related as other (other.href)}
				<a href={other.href}>{tr(other.title)}</a>
			{/each}
		</nav>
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
	.head {
		display: flex;
		align-items: center;
		gap: var(--s-4);
		flex-wrap: wrap;
		margin: var(--s-4) 0 var(--s-5);
	}
	.titles {
		flex: 1 1 480px;
		min-width: 0;
		display: grid;
		gap: var(--s-2);
	}
	.heading {
		display: flex;
		align-items: center;
		gap: var(--s-3);
	}
	@media (width >= 600px) {
		.symbol {
			inline-size: 52px;
			block-size: 52px;
			border-radius: 14px;
		}
	}
	h1 {
		font-size: clamp(var(--fs-24), 3.5vw, var(--fs-40));
	}
	.titles p {
		max-width: 72ch;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-2);
	}
	.more {
		display: grid;
		gap: var(--s-5);
		margin-top: var(--s-6);
		padding-top: var(--s-5);
		border-top: 1px solid var(--line);
	}
	@media (min-width: 960px) {
		.more {
			grid-template-columns: minmax(0, 1fr) 360px;
		}
	}
	h2 {
		font-size: var(--fs-20);
	}
	.more p {
		margin-top: var(--s-2);
		max-width: 65ch;
	}
	.more a {
		display: flex;
		align-items: center;
		min-height: 44px;
		padding-block: var(--s-2);
	}
	.small {
		font-size: var(--fs-14);
	}
	@media (width < 600px) {
		.head {
			margin-block: var(--s-3) var(--s-4);
			gap: var(--s-3);
			font-size: var(--fs-14);
		}
		.actions :global(.btn) {
			padding-inline: var(--s-2);
		}
	}
</style>
