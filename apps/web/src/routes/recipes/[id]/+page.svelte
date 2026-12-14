<script lang="ts">
	import { goto } from '$app/navigation';
	import { encodeRecipe } from '@tiffin/core';
	import { link, pageUrl } from '#lib/paths.js';
	import { registry, starterRecipes } from '#lib/registry.js';
	import { pageTitle, publicUrl } from '#lib/site.js';
	import { toasts } from '#lib/stores/toasts.svelte.js';
	import RecipeRunner from '#lib/recipes/RecipeRunner.svelte';
	import Button from '#lib/ui/Button.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const recipe = $derived(starterRecipes.find((r) => r.id === data.id)!);
	const chain = $derived(
		recipe.steps.map((s) => registry.get(s.tool)?.title ?? s.tool).join(' → ')
	);

	async function customize() {
		void goto(link(`/recipes/new#${await encodeRecipe(recipe, registry)}`));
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

<svelte:head>
	<title>{pageTitle(`${recipe.name} — one-click recipe`)}</title>
	<meta
		name="description"
		content="{recipe.description} Steps: {chain}. Runs privately in your browser."
	/>
	<link rel="canonical" href={publicUrl(`/recipes/${recipe.id}`)} />
</svelte:head>

<div class="container page">
	<nav class="crumbs" aria-label="Breadcrumb"><a href={link('/recipes')}>Recipes</a></nav>
	<header class="head">
		<span class="emoji" aria-hidden="true">{recipe.emoji}</span>
		<div class="titles">
			<h1>{recipe.name}</h1>
			<p class="muted">{recipe.description}</p>
			<p class="muted mono small">For: {recipe.audience}</p>
		</div>
		<div class="actions">
			<Button icon="pencil" onclick={customize}>Customize</Button>
			<Button variant="ghost" icon="share-2" onclick={share}>Share</Button>
		</div>
	</header>
	{#key recipe.id}
		<RecipeRunner {recipe} />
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
