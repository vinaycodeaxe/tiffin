<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { StepInfo } from '#lib/registry.js';
	import Icon from './Icon.svelte';

	interface Props {
		recipe: { name: string; emoji?: string; description?: string };
		/** Each step's tool, as recipeSteps() describes it. */
		steps: StepInfo[];
		href: string;
		badge?: string;
		meta?: string;
		starter?: boolean;
	}
	let { recipe, steps, href, badge, meta, starter = false }: Props = $props();
</script>

<a class="recipe" {href}>
	<div class="top">
		<span class="emoji" aria-hidden="true">{recipe.emoji ?? '🍱'}</span>
		<h3>{starter ? tr(recipe.name) : recipe.name}</h3>
		{#if badge}<span class="badge mono">{badge}</span>{/if}
	</div>
	{#if recipe.description}<p class="desc">
			{starter ? tr(recipe.description) : recipe.description}
		</p>{/if}
	<ol class="tiers" aria-label={tr('Steps')}>
		{#each steps as t, i (i)}
			<li style:--i={i}>
				<Icon name={t.icon} size={14} />
				<span>{tr(t.title)}</span>
			</li>
		{/each}
	</ol>
	<div class="foot">
		<span class="mono muted">
			{tr(steps.length === 1 ? '{count} step{value2}' : '{count} steps{value2}', {
				count: steps.length,
				value2: meta ? ` · ${meta}` : ''
			})}
		</span>
		<span class="run"><Icon name="play" size={14} /> {tr('Run')}</span>
	</div>
</a>

<style>
	.recipe {
		--font-mono: var(--font-label-mono);
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: var(--s-5);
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
		border-color: var(--line-strong);
		transform: translateY(-2px);
		box-shadow: var(--shadow-2);
	}
	.top {
		display: flex;
		align-items: center;
		gap: var(--s-3);
	}
	.emoji {
		font-size: 28px;
		line-height: 1;
	}
	.badge {
		font-size: 11px;
		padding: 3px 8px;
		border-radius: 999px;
		background: var(--primary-soft);
		color: var(--accent);
	}
	h3 {
		flex: 1;
		font-size: var(--fs-20);
	}
	.desc {
		color: var(--muted);
		font-size: var(--fs-14);
	}
	.tiers {
		list-style: none;
		margin: 4px 0 0;
		padding: 0;
		display: grid;
		gap: 4px;
	}
	.tiers li {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 6px 10px;
		border-radius: 9px;
		background: var(--tile);
		border: 1px solid var(--line);
		font-size: var(--fs-12);
		font-family: var(--font-mono);
		color: var(--muted);
		margin-inline: calc(var(--i) * 3px);
		transition: transform var(--t-state) var(--ease-spring);
		transition-delay: calc(var(--i) * 30ms);
	}
	.tiers li :global(svg) {
		color: var(--accent);
		flex: none;
	}
	.recipe:hover .tiers li {
		transform: translateY(calc(var(--i) * -1px));
	}
	.foot {
		margin-top: auto;
		padding-top: 6px;
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: var(--s-2);
		font-size: var(--fs-12);
	}
	.run {
		display: inline-flex;
		flex-shrink: 0;
		max-inline-size: 45%;
		align-items: center;
		gap: 4px;
		font-weight: 650;
		color: var(--accent);
	}
	@media (max-width: 480px) {
		.recipe {
			padding: var(--s-4);
		}
	}
</style>
