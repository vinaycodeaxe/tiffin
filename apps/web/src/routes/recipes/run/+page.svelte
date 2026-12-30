<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import {
		decodeRecipe,
		encodeRecipe,
		normalizeRecipe,
		messageDetail,
		type Recipe,
		type UiMessage
	} from '@tiffin/core';

	import { link } from '#lib/paths.js';
	import { recipeInfo, registry } from '#lib/registry.js';
	import { pageTitle } from '#lib/site.js';
	import { recipes } from '#lib/stores/recipes.svelte.js';
	import { recipeIcon } from '#lib/recipes/icons.js';
	import RecipeRunner from '#lib/recipes/RecipeRunner.svelte';
	import { tabTitle } from '#lib/run/tab.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import PrivacyLine from '#lib/ui/PrivacyLine.svelte';
	import TiffinBot from '#lib/ui/TiffinBot.svelte';
	import { goto } from '$app/navigation';

	let recipe = $state.raw<Recipe | null>(null);
	let savedId = $state<string | undefined>(undefined);
	let shared = $state(false);
	let problem = $state<UiMessage | null>(null);
	let loaded = $state(false);
	const title = $derived(
		pageTitle(recipe ? tr('{name} — recipe', { name: recipe.name }) : tr('Run a recipe'))
	);

	async function read() {
		problem = null;
		recipe = null;
		const id = new URLSearchParams(location.search).get('id');
		const hash = location.hash.slice(1);
		try {
			if (id) {
				const r = recipes.get(id);
				if (!r)
					throw new Error(
						"This recipe isn't saved in this browser. Recipes live on the device where they were made — ask for a share link instead."
					);
				recipe = r;
				savedId = id;
				shared = false;
			} else if (hash) {
				recipe = normalizeRecipe(await decodeRecipe(hash), registry);
				savedId = undefined;
				shared = true;
			} else {
				throw new Error('No recipe in this link.');
			}
		} catch (e) {
			problem = messageDetail(e);
		} finally {
			loaded = true;
		}
	}

	onMount(() => {
		void read();
		const onHash = () => void read();
		addEventListener('hashchange', onHash);
		return () => removeEventListener('hashchange', onHash);
	});

	async function edit() {
		if (!recipe) return;
		void goto(
			link(
				savedId
					? `/recipes/new?id=${savedId}`
					: `/recipes/new#${await encodeRecipe(recipe, registry)}`
			)
		);
	}
</script>

<svelte:head>
	<title>{tabTitle(title)}</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="container page">
	{#if recipe}
		<nav class="crumbs" aria-label={tr('Breadcrumb')}>
			<a href={link('/recipes')}>{tr('Recipes')}</a>
		</nav>
		<header class="head">
			<span class="symbol"><Icon name={recipeIcon(recipe.emoji)} size={26} /></span>
			<div class="titles">
				<h1>{recipe.name}</h1>
				{#if recipe.description}<p class="muted">{recipe.description}</p>{/if}
				<PrivacyLine />
				{#if shared}<p>
						<Chip tone="accent" icon="link">{tr('Shared with you')}</Chip>
						<span class="muted small">
							{tr('The link holds only steps and settings. Check them before running.')}
						</span>
					</p>{/if}
			</div>
			<Button icon="pencil" onclick={edit}>{savedId ? tr('Edit') : tr('Customize')}</Button>
		</header>
		{#key savedId ?? recipe}
			<RecipeRunner {recipe} info={recipeInfo(recipe)} {savedId} />
		{/key}
		{#if savedId && recipes.get(savedId)?.runs === 0}
			<p class="muted small tip">
				{tr('Tip: pin this page or install Tiffin to run this recipe from your home screen.')}
			</p>
		{/if}
	{:else if loaded}
		<section class="empty">
			<TiffinBot mood="oops" size={110} />
			<h1>{tr("Can't open this recipe")}</h1>
			<p class="muted">{tr(problem)}</p>
			<div class="actions">
				<Button variant="primary" href={link('/recipes')} icon="layers">
					{tr('Browse recipes')}
				</Button>
				<Button href={link('/recipes/new')} icon="plus">{tr('Build one')}</Button>
			</div>
		</section>
	{/if}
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
	.head .symbol {
		align-self: flex-start;
		inline-size: 52px;
		block-size: 52px;
		border-radius: 14px;
	}
	.titles {
		flex: 1;
		min-width: 260px;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	h1 {
		font-size: clamp(1.75rem, 4vw, var(--fs-40));
	}
	.small {
		font-size: var(--fs-14);
	}
	.tip {
		margin-top: var(--s-4);
	}
	.empty {
		display: flex;
		flex-direction: column;
		align-items: center;
		text-align: center;
		gap: var(--s-3);
		padding-top: var(--s-7);
	}
	.actions {
		display: flex;
		gap: var(--s-2);
	}
</style>
