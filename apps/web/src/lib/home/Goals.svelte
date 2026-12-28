<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Icon from '#lib/ui/Icon.svelte';
	import type { Goal } from './goals.server.js';

	let { goals }: { goals: Goal[] } = $props();
	/** Phones show one goal's links at a time; wider screens have room for all of them. */
	let shown = $derived(goals[0]?.id);
</script>

<section class="narrow" aria-labelledby="goals-h">
	<div class="section-head">
		<h2 id="goals-h">{tr('What do you want to do?')}</h2>
	</div>
	<div class="pick" role="radiogroup" aria-labelledby="goals-h">
		{#each goals as goal (goal.id)}
			<label>
				<input type="radio" name="goal" value={goal.id} bind:group={shown} />
				<span><Icon name={goal.icon} size={20} />{tr(goal.title)}</span>
			</label>
		{/each}
	</div>
	<div class="goals">
		{#each goals as goal (goal.id)}
			<div class="goal" class:shown={shown === goal.id}>
				<h3 id="goal-{goal.id}"><Icon name={goal.icon} size={20} />{tr(goal.title)}</h3>
				<ul class="links" aria-labelledby="goal-{goal.id}">
					{#each goal.links as l (l.href)}
						<li>
							<a href={l.href} data-cat={l.category}>
								<Icon name={l.icon} size={18} />{tr(l.title)}
							</a>
						</li>
					{/each}
				</ul>
			</div>
		{/each}
	</div>
</section>

<style>
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	a {
		display: flex;
		align-items: center;
		gap: 10px;
		color: var(--text);
		font-size: var(--fs-14);
		font-weight: 550;
		line-height: var(--lines, 1.3);
	}
	a > :global(svg) {
		flex: none;
		color: var(--cat, var(--accent));
	}
	h3 {
		display: flex;
		align-items: center;
		gap: 10px;
		font-size: var(--fs-16);
	}
	@media (width < 720px) {
		.pick {
			display: grid;
			grid-template-columns: repeat(3, minmax(0, 1fr));
			gap: var(--s-2);
		}
		label {
			position: relative;
		}
		input {
			position: absolute;
			inset: 0;
			inline-size: 100%;
			block-size: 100%;
			margin: 0;
			opacity: 0;
			cursor: pointer;
		}
		label span {
			display: grid;
			justify-items: center;
			align-content: center;
			gap: 4px;
			block-size: 100%;
			min-block-size: 58px;
			padding: 6px 4px;
			border: 1px solid var(--line);
			border-radius: var(--r-btn);
			background: var(--surface);
			color: var(--muted);
			font-size: 0.8125rem;
			font-weight: 600;
			line-height: var(--lines, 1.2);
			text-align: center;
		}
		input:checked + span {
			border-color: var(--accent);
			background: color-mix(in srgb, var(--accent) var(--tint), transparent);
			color: var(--text);
		}
		input:checked + span > :global(svg) {
			color: var(--accent);
		}
		input:focus-visible + span {
			outline: 2px solid var(--focus);
			outline-offset: 2px;
		}
		.goal:not(.shown),
		h3 {
			display: none;
		}
		ul {
			display: grid;
			grid-template-columns: repeat(2, minmax(0, 1fr));
			gap: var(--s-2);
			margin-block-start: var(--s-2);
		}
		a {
			min-block-size: 52px;
			block-size: 100%;
			padding: 6px 10px;
			border-radius: var(--r-btn);
			background: var(--tile);
		}
		a:hover {
			background: var(--tile-hover);
			text-decoration: none;
		}
	}
	@media (width >= 720px) {
		.pick {
			display: none;
		}
		.goals {
			display: grid;
			gap: var(--s-3);
			grid-template-columns: repeat(3, minmax(0, 1fr));
		}
		.goal {
			padding: var(--s-4);
			border: 1px solid var(--line);
			border-radius: var(--r-tile);
			background: var(--surface);
		}
		h3 > :global(svg) {
			color: var(--accent);
		}
		ul {
			margin: var(--s-2) -8px -6px;
		}
		a {
			min-block-size: 36px;
			padding: 6px 8px;
			border-radius: var(--r-input);
		}
		a:hover {
			background: var(--tile);
			text-decoration: none;
		}
	}
	@media (width >= 720px) and (pointer: coarse) {
		a {
			min-block-size: 44px;
		}
	}
</style>
