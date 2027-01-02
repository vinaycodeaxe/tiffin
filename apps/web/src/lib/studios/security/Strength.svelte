<script lang="ts">
	import { uiLabel } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';

	/** 0 very weak to 4 very strong. */
	let { score }: { score: 0 | 1 | 2 | 3 | 4 } = $props();
	const LABELS = [
		uiLabel('Very weak'),
		uiLabel('Weak'),
		uiLabel('Fair'),
		uiLabel('Strong'),
		uiLabel('Very strong')
	];
</script>

<p class="strength">
	<span class="pips" aria-hidden="true">
		{#each LABELS as label, i (label)}<span class:on={i <= score} class="s{score}"></span>{/each}
	</span>
	<strong>{tr(LABELS[score])}</strong>
</p>

<style>
	.strength {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
	}
	strong {
		font-size: var(--fs-20);
	}
	.pips {
		display: flex;
		gap: 4px;
	}
	.pips span {
		inline-size: 28px;
		block-size: 6px;
		border-radius: 3px;
		background: var(--tile);
		outline: 1px solid var(--line);
	}
	.on:is(.s0, .s1) {
		background: var(--danger);
	}
	.on.s2 {
		background: var(--warning);
	}
	.on:is(.s3, .s4) {
		background: var(--success);
	}
</style>
