<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { goto } from '$app/navigation';
	import { encodeRecipe } from '@tiffin/core';
	import { catalogue } from '#lib/catalogue.js';
	import { link, pageUrl } from '#lib/paths.js';
	import { pageTitle } from '#lib/site.js';
	import { toasts } from '#lib/stores/toasts.svelte.js';
	import RecipeRunner from '#lib/recipes/RecipeRunner.svelte';
	import PublicHead from '#lib/ui/PublicHead.svelte';
	import Button from '#lib/ui/Button.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const recipe = $derived(data.recipe);
	const chain = $derived(data.info.steps.map((s) => s.title).join(' → '));

	async function customize() {
		try {
			const { registry } = await catalogue();
			void goto(link(`/recipes/new#${await encodeRecipe(recipe, registry)}`));
		} catch {
			toasts.show({
				kind: 'error',
				title: "Couldn't open the recipe builder",
				body: 'Try reloading the page.'
			});
		}
	}

	async function share() {
		const url = pageUrl(`/recipes/${recipe.id}`);
		try {
			await navigator.clipboard.writeText(url);
			toasts.show({ kind: 'success', title: 'Link copied' });
		} catch {
			toasts.show({ kind: 'info', title: 'Link', body: url });
		}
	}
</script>

<PublicHead
	path={`/recipes/${recipe.id}`}
	title={pageTitle(tr('{name} — one-click recipe', { name: tr(recipe.name) }))}
	breadcrumb={{ parent: '/recipes', name: recipe.name }}
	description="{recipe.description} Steps: {chain}. Runs privately in your browser."
/>

<div class="container page">
	<nav class="crumbs" aria-label={tr('Breadcrumb')}>
		<a href={link('/recipes')}>{tr('Recipes')}</a>
	</nav>
	<header class="head">
		<span class="emoji" aria-hidden="true">{recipe.emoji}</span>
		<div class="titles">
			<h1>{tr(recipe.name)}</h1>
			<p class="muted">{tr(recipe.description)}</p>
			<p class="muted mono small">{tr('For: {audience}', { audience: tr(recipe.audience) })}</p>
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
			<Button variant="ghost" icon="share-2" onclick={share}>{tr('Share')}</Button>
		</div>
	</header>
	{#key recipe.id}
		<RecipeRunner starter {recipe} info={data.info} />
	{/key}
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
	.emoji {
		font-size: 48px;
	}
	.titles {
		flex: 1;
		min-width: 260px;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	h1 {
		font-size: clamp(1.75rem, 4vw, var(--fs-40));
	}
	.small {
		font-size: var(--fs-12);
	}
	.actions {
		display: flex;
		gap: var(--s-2);
	}
</style>
