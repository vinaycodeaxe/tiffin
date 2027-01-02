<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { untrack } from 'svelte';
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
	import { RecipeTask, sameRecipe, type Source } from '#lib/recipes/recipe-task.svelte.js';
	import RecipeTasks from '#lib/recipes/RecipeTasks.svelte';
	import { tab, tabTitle } from '#lib/run/tab.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import PrivacyLine from '#lib/ui/PrivacyLine.svelte';
	import TiffinBot from '#lib/ui/TiffinBot.svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';

	let source = $state.raw<Source>();
	let problem = $state.raw<UiMessage>();
	const recipe = $derived(source?.recipe);
	const savedId = $derived(source?.savedId);
	const title = $derived(
		pageTitle(recipe ? tr('{name} — recipe', { name: recipe.name }) : tr('Run a recipe'))
	);

	// Also while the page is open: from one recipe to another, or to a task that was started here.
	$effect(() => {
		const { hash, searchParams } = page.url;
		const [id, code] = [searchParams.get('id'), hash.slice(1)];
		const task = page.state.task;
		untrack(() => void open(id, code, task));
	});

	let newest = {};
	async function open(id: string | null, code: string, taskId?: string) {
		// “Skip to content”, not another recipe.
		if (source && !id && code === 'main') return;
		const current = (newest = {});
		if (taskId) await tab.back;
		// A task keeps the recipe that it was started with, even if that has been changed or deleted since.
		const task = tab.tasks?.get(taskId);
		let next: Source | undefined;
		let why: UiMessage | undefined;
		try {
			next = task instanceof RecipeTask ? task.source : await read(id, code);
		} catch (e) {
			why = messageDetail(e);
		}
		if (current !== newest) return;
		problem = why;
		// What is on the page stays when it's the same recipe again.
		if (!source || !next || !sameRecipe(source, next)) source = next;
	}

	async function read(id: string | null, code: string): Promise<Source> {
		if (!id && !code) throw new Error('No recipe in this link.');
		if (!id) {
			const shared = normalizeRecipe(await decodeRecipe(code), registry);
			return about(shared, `/recipes/run#${code}`);
		}
		const saved = recipes.get(id);
		if (!saved)
			throw new Error(
				"This recipe isn't saved in this browser. Recipes live on the device where they were made — ask for a share link instead."
			);
		return about($state.snapshot(saved), `/recipes/run?id=${id}`, id);
	}
	const about = (recipe: Recipe, address: Source['address'], savedId?: string): Source => {
		return { recipe, info: recipeInfo(recipe), icon: recipeIcon(recipe.emoji), address, savedId };
	};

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
	{#if source && recipe}
		<nav class="crumbs" aria-label={tr('Breadcrumb')}>
			<a href={link('/recipes')}>{tr('Recipes')}</a>
		</nav>
		<header class="head">
			<span class="symbol"><Icon name={source.icon} size={26} /></span>
			<div class="titles">
				<h1><bdi>{recipe.name}</bdi></h1>
				{#if recipe.description}<p class="muted">{recipe.description}</p>{/if}
				<PrivacyLine />
				{#if !savedId}<p>
						<Chip tone="accent" icon="link">{tr('Shared with you')}</Chip>
						<span class="muted small">
							{tr('The link holds only steps and settings. Check them before running.')}
						</span>
					</p>{/if}
			</div>
			<Button icon="pencil" onclick={edit}>{savedId ? tr('Edit') : tr('Customize')}</Button>
		</header>
		{#key source}
			<RecipeTasks {...source} />
		{/key}
		{#if savedId && recipes.get(savedId)?.runs === 0}
			<p class="muted small tip">
				{tr('Tip: pin this page or install Tiffin to run this recipe from your home screen.')}
			</p>
		{/if}
	{:else if problem}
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
