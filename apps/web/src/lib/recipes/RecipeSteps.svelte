<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { RecipeInfo } from '#lib/registry.js';
	import Icon from '#lib/ui/Icon.svelte';

	let { steps, active = -1 }: { steps: RecipeInfo['steps']; active?: number } = $props();
</script>

<ol class="chain" aria-label={tr('Recipe steps')}>
	{#each steps as s, i (i)}
		<li class:active={active === i} class:done={active > i} data-cat={s.category}>
			<span class="n mono" aria-hidden="true">{i + 1}</span>
			<span class="symbol"><Icon name={s.icon} size={18} /></span>
			<span class="txt">
				{#if s.href}<a href={s.href}>{tr(s.title)}</a>{:else}<span class="missing">
						{tr('Unknown tool “{title}”', { title: s.title })}
					</span>{/if}
				{#if s.options.length}<span class="muted p">
						{s.options.map((option) => tr(option)).join(' · ')}
					</span>{/if}
				{#each s.warnings as warning, k (k)}<span class="warning">
						<Icon name="triangle-exclamation-point" size={14} />
						{tr(warning)}
					</span>{/each}
			</span>
		</li>
	{/each}
</ol>

<style>
	.chain {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0;
		counter-reset: step;
	}
	li {
		position: relative;
		display: flex;
		align-items: center;
		gap: var(--s-3);
		padding: var(--s-2) 0;
	}
	li + li::before {
		content: '';
		position: absolute;
		inset-inline-start: 11px;
		top: -10px;
		height: 20px;
		border-inline-start: 2px dashed var(--line-strong);
	}
	.n {
		display: grid;
		place-items: center;
		width: 24px;
		height: 24px;
		flex: none;
		border-radius: 50%;
		background: var(--tile);
		border: 1px solid var(--line-strong);
		font-size: var(--fs-12);
		color: var(--muted);
	}
	.active .n {
		background: var(--primary);
		border-color: var(--primary);
		color: var(--on-primary);
	}
	.done .n {
		background: var(--local-soft);
		border-color: var(--local);
		color: var(--local);
	}
	.symbol {
		inline-size: 36px;
		block-size: 36px;
		border-radius: 10px;
	}
	.txt {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.txt a {
		color: var(--text);
		font-weight: 600;
	}
	.p {
		font-size: var(--fs-12);
		font-family: var(--font-mono);
	}
	.missing {
		color: var(--danger);
	}
	.warning {
		display: flex;
		gap: var(--s-1);
		align-items: baseline;
		font-size: var(--fs-14);
		color: var(--warning);
	}
	.warning :global(svg) {
		flex: none;
		translate: 0 2px;
	}
	/* The step names are links: a 44 px tall target for fingers, without moving anything. */
	@media (pointer: coarse) {
		.chain a {
			display: inline-block;
			padding-block: 10px;
			margin-block: -10px;
		}
	}
</style>
