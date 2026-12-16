<script lang="ts">
	import type { RecipeInfo } from '#lib/registry.js';
	import Icon from '#lib/ui/Icon.svelte';

	let { steps, active = -1 }: { steps: RecipeInfo['steps']; active?: number } = $props();
</script>

<ol class="chain" aria-label="Recipe steps">
	{#each steps as s, i (i)}
		<li class:active={active === i} class:done={active > i}>
			<span class="n mono" aria-hidden="true">{i + 1}</span>
			<span class="ic" aria-hidden="true"><Icon name={s.icon} size={18} /></span>
			<span class="txt">
				{#if s.href}<a href={s.href}>{s.title}</a>{:else}<span class="missing">
						Unknown tool “{s.title}”
					</span>{/if}
				{#if s.options}<span class="muted p">{s.options}</span>{/if}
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
		left: 11px;
		top: -10px;
		height: 20px;
		border-left: 2px dashed var(--line-strong);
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
	.ic {
		display: grid;
		place-items: center;
		width: 36px;
		height: 36px;
		flex: none;
		border-radius: 10px;
		background: var(--primary-soft);
		color: var(--accent);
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
	/* The step names are links: a 44 px tall target for fingers, without moving anything. */
	@media (pointer: coarse) {
		.chain a {
			display: inline-block;
			padding-block: 10px;
			margin-block: -10px;
		}
	}
</style>
