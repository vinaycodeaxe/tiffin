<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { StepInfo } from '#lib/registry.js';
	import Icon from './Icon.svelte';

	interface Props {
		recipe: { name: string; description?: string };
		icon: string;
		/** Each step's tool, as recipeSteps() describes it. */
		steps: StepInfo[];
		href: string;
		badge?: string;
		meta?: string;
		starter?: boolean;
		/** No description on phones, for a short selection that leads to all recipes. */
		brief?: boolean;
	}
	let { recipe, icon, steps, href, badge, meta, starter = false, brief = false }: Props = $props();
</script>

<a class="recipe" class:brief {href}>
	<div class="top">
		<span class="symbol"><Icon name={icon} size={20} /></span>
		<h3>{starter ? tr(recipe.name) : recipe.name}</h3>
		{#if badge}<span class="badge">{badge}</span>{/if}
	</div>
	<p class="desc">{starter ? tr(recipe.description) : recipe.description}</p>
	<ol class="steps" aria-label={tr('Steps')}>
		{#each steps as s, i (i)}
			<li data-cat={s.category}>
				<span class="symbol"><Icon name={s.icon} size={16} /></span>
				<span class="visually-hidden">{tr(s.title)}</span>
			</li>
		{/each}
	</ol>
	<p class="names" aria-hidden="true">{steps.map((s) => tr(s.title)).join(' · ')}</p>
	<div class="foot">
		<span class="muted">{meta}</span>
		<span class="run"><Icon name="play" size={14} /> {tr('Run')}</span>
	</div>
</a>

<style>
	/* Cards side by side share these rows (.recipe-grid), so names, steps and actions line up whatever
	   the text's length. */
	.recipe {
		display: grid;
		grid-row: span 5;
		grid-template-rows: subgrid;
		grid-template-columns: minmax(0, 1fr);
		margin-block-end: var(--s-3);
		padding: var(--s-4);
		border-radius: var(--r-tile);
		background: var(--surface);
		border: 1px solid var(--line);
		color: var(--text);
		text-decoration: none;
		transition:
			border-color var(--t-state) var(--ease),
			transform var(--t-state) var(--ease),
			box-shadow var(--t-state) var(--ease);
	}
	.recipe:hover {
		text-decoration: none;
		border-color: color-mix(in srgb, var(--accent) 45%, var(--line));
		transform: translateY(-2px);
		box-shadow: var(--shadow-2);
	}
	.top {
		display: flex;
		align-items: center;
		gap: var(--s-3);
	}
	.badge {
		font-size: var(--fs-12);
		font-weight: 600;
		padding: 2px 8px;
		border-radius: 999px;
		background: var(--primary-soft);
		color: var(--accent);
	}
	h3 {
		flex: 1;
		font-size: 1.0625rem;
		line-height: var(--lines, 1.25);
	}
	.desc {
		margin-block-start: var(--s-3);
		color: var(--muted);
		font-size: var(--fs-14);
		line-height: var(--lines, 1.45);
	}
	.desc:empty {
		margin: 0;
	}
	/* The steps as a chain, first to last. */
	.steps {
		display: flex;
		flex-wrap: wrap;
		row-gap: 6px;
		list-style: none;
		margin: var(--s-4) 0 0;
		padding: 0;
	}
	.steps li {
		display: flex;
		align-items: center;
	}
	.steps li + li::before {
		content: '';
		inline-size: 12px;
		border-block-start: 2px solid var(--line-strong);
	}
	.steps .symbol {
		inline-size: 32px;
		block-size: 32px;
		border-radius: 10px;
	}
	.names {
		margin-block-start: var(--s-2);
		color: var(--muted);
		font-size: 0.8125rem;
		line-height: var(--lines, 1.4);
	}
	.foot {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: var(--s-3);
		margin-block-start: var(--s-3);
		padding-block-start: var(--s-3);
		border-block-start: 1px solid var(--line);
		font-size: 0.8125rem;
		line-height: var(--lines, 1.35);
	}
	.run {
		display: inline-flex;
		flex: none;
		align-items: center;
		gap: 4px;
		font-size: var(--fs-14);
		font-weight: 650;
		color: var(--accent);
	}
	/* One card to a row: nothing to line up, so the steps and the action share a line. */
	@media (width < 640px) {
		.recipe {
			grid-row: auto;
			grid-template-rows: none;
			grid-template-columns: minmax(0, 1fr) auto;
			align-items: center;
			column-gap: var(--s-3);
			margin-block-end: var(--s-2);
			padding-block: var(--s-3);
		}
		.top,
		.desc {
			grid-column: 1 / -1;
		}
		.desc {
			margin-block-start: var(--s-2);
		}
		.steps {
			margin-block-start: 10px;
		}
		.foot {
			margin-block-start: 10px;
			padding: 0;
			border: 0;
		}
		.names,
		.foot .muted,
		.brief .desc {
			display: none;
		}
	}
</style>
