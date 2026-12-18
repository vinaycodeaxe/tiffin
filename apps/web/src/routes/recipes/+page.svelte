<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { phrase, encodeRecipe } from '@tiffin/core';
	import { catalogue, type Catalogue } from '#lib/catalogue.js';
	import { link, pageUrl } from '#lib/paths.js';
	import { pageTitle } from '#lib/site.js';
	import { recipes } from '#lib/stores/recipes.svelte.js';
	import { toasts } from '#lib/stores/toasts.svelte.js';
	import { relativeTime } from '#lib/time.js';
	import RecipeCard from '#lib/ui/RecipeCard.svelte';
	import PublicHead from '#lib/ui/PublicHead.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	let cat = $state.raw<Catalogue>();
	let unavailable = $state(false);

	// Only personal recipes need live tool names and the parameter definitions for sharing.
	$effect(() => {
		if (recipes.items.length && !cat)
			void catalogue().then(
				(c) => (cat = c),
				() => (unavailable = true)
			);
	});

	const mine = $derived(
		[...recipes.items].sort(
			(a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updated - a.updated
		)
	);

	async function share(id: string) {
		const r = recipes.get(id);
		if (!r || !cat) return;
		let url: string;
		try {
			url = pageUrl(`/recipes/run#${await encodeRecipe(r, cat.registry)}`);
		} catch {
			toasts.show({ kind: 'error', title: "Couldn't create a share link for this recipe" });
			return;
		}
		try {
			await navigator.clipboard.writeText(url);
			toasts.show({
				kind: 'success',
				title: 'Share link copied',
				body: 'It contains the steps and settings only — never files or passwords.'
			});
		} catch {
			toasts.show({ kind: 'info', title: 'Share link', body: url });
		}
	}

	function remove(id: string) {
		const r = recipes.get(id);
		if (!r) return;
		const backup = $state.snapshot(r);
		recipes.remove(id);
		toasts.show({
			kind: 'info',
			title: phrase('Deleted “{name}”', { name: r.name }),
			action: { label: 'Undo', run: () => recipes.save(backup) }
		});
	}
</script>

<PublicHead
	path="/recipes"
	title={pageTitle(tr('Recipes — one-click file workflows'))}
	description="Chain Tiffin tools into one-click workflows: merge + compress + number PDFs, photos to a searchable PDF, private batch image prep and more. Share recipes as links — files never leave your device."
/>

<div class="container page">
	<header class="head">
		<div>
			<p class="eyebrow">{tr('Recipes')}</p>
			<h1>{tr('Many steps. One click.')}</h1>
			<p class="muted lede">
				{tr(
					'A recipe is a stack of tools that runs in order on one file or a whole folder. Build it once, reuse it forever, and share it as a link — the link carries the steps, never your files.'
				)}
			</p>
		</div>
		<Button variant="primary" size="lg" href={link('/recipes/new')} icon="plus">
			{tr('New recipe')}
		</Button>
	</header>

	{#if mine.length}
		<section aria-labelledby="mine-h" class="block">
			<h2 id="mine-h">
				{tr('Your recipes')} <span class="muted small">{tr('· saved in this browser')}</span>
			</h2>
			{#if unavailable && !cat}
				<p class="muted" role="status">
					{tr("Couldn't load tool names or sharing. Try reloading the page.")}
				</p>
			{/if}
			<ul class="mine">
				{#each mine as r (r.id)}
					<li class="card row">
						<span class="emoji" aria-hidden="true">{r.emoji ?? '🍱'}</span>
						<a class="name" href={link(`/recipes/run?id=${r.id}`)}>
							<strong>{r.name}</strong>
							<span class="muted small">
								{r.steps.map((s) => tr(cat?.registry.get(s.tool)?.title ?? s.tool)).join(' → ')}
							</span>
							<span class="muted mono tiny">
								{tr(
									r.runs === 1 ? '{runs} run · edited {value2}' : '{runs} runs · edited {value2}',
									{
										runs: r.runs,
										value2: relativeTime(r.updated)
									}
								)}
							</span>
						</a>
						<div class="actions">
							<Button
								size="sm"
								variant="primary"
								icon="play"
								href={link(`/recipes/run?id=${r.id}`)}
							>
								{tr('Run')}
							</Button>
							<Button
								size="sm"
								variant="ghost"
								icon={r.pinned ? 'pin-off' : 'pin'}
								onclick={() => recipes.togglePin(r.id)}
								aria-label={r.pinned ? tr('Unpin') : tr('Pin')}
							></Button>
							<Button
								size="sm"
								variant="ghost"
								icon="pencil"
								href={link(`/recipes/new?id=${r.id}`)}
								aria-label={tr('Edit')}
							></Button>
							<Button
								size="sm"
								variant="ghost"
								icon="share-2"
								disabled={!cat}
								onclick={() => share(r.id)}
								aria-label={tr('Copy share link')}
							></Button>
							<Button
								size="sm"
								variant="ghost"
								icon="trash"
								onclick={() => remove(r.id)}
								aria-label={tr('Delete')}
							></Button>
						</div>
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	<section aria-labelledby="starter-h" class="block">
		<h2 id="starter-h">{tr('Starter recipes')}</h2>
		<div class="grid">
			{#each data.starters as r (r.id)}
				<RecipeCard
					starter
					recipe={r}
					steps={r.steps}
					href={link(`/recipes/${r.id}`)}
					meta={tr(r.audience)}
				/>
			{/each}
		</div>
	</section>

	<section class="card explain block" aria-labelledby="how-h">
		<h2 id="how-h">{tr('How recipes work')}</h2>
		<ol>
			<li>
				<Icon name="plus" size={16} />
				{tr("Pick tools in order — Tiffin only offers steps that fit the previous step's output.")}
			</li>
			<li><Icon name="settings" size={16} /> {tr("Set each step's options once.")}</li>
			<li>
				<Icon name="play" size={16} />
				{tr('Drop one file or a hundred; every step runs on your device.')}
			</li>
			<li>
				<Icon name="link" size={16} />
				{tr('Share the link. Passwords are stripped and asked for at run time.')}
			</li>
		</ol>
	</section>
</div>

<style>
	.page {
		padding-top: var(--s-6);
	}
	.head {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: var(--s-4);
		flex-wrap: wrap;
	}
	h1 {
		font-size: var(--fs-40);
	}
	.lede {
		max-width: 64ch;
		margin-top: var(--s-2);
	}
	.block {
		margin-top: var(--s-7);
	}
	h2 {
		font-size: var(--fs-24);
		margin-bottom: var(--s-3);
	}
	.small {
		font-size: var(--fs-14);
		font-weight: 500;
	}
	.tiny {
		font-size: var(--fs-12);
	}
	.mine {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
	}
	.row {
		display: flex;
		align-items: center;
		gap: var(--s-3);
		padding: var(--s-3) var(--s-4);
		flex-wrap: wrap;
		box-shadow: none;
	}
	.emoji {
		font-size: 28px;
	}
	.name {
		flex: 1;
		min-width: 220px;
		display: flex;
		flex-direction: column;
		gap: 2px;
		color: var(--text);
	}
	.name:hover {
		text-decoration: none;
	}
	.actions {
		display: flex;
		gap: 4px;
		flex-wrap: wrap;
	}
	.grid {
		display: grid;
		gap: var(--s-3);
		grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
	}
	.explain {
		padding: var(--s-5);
		box-shadow: none;
	}
	.explain ol {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: var(--s-3);
		grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
	}
	.explain li {
		display: flex;
		gap: 10px;
		align-items: flex-start;
		color: var(--muted);
	}
</style>
