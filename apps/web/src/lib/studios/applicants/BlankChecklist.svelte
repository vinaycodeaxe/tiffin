<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import {
		presets,
		roleNames,
		roles,
		ruleSummary,
		type Checklist
	} from '@tiffin/tools/lib/application';

	let { sheet }: { sheet: Checklist } = $props();
</script>

<div class="preview">
	<strong>{tr(presets[sheet.preset])}</strong>
	{#each roles as role (role)}
		{@const rule = sheet.rules[role]}
		{#if rule}
			<p><strong>{tr(roleNames[role])}</strong> · {ruleSummary(rule, tr)}</p>
		{/if}
	{/each}
	<p class="muted">
		{tr('Blank checklist only. No files, filenames, personal details or results.')}
	</p>
</div>

<style>
	.preview {
		display: grid;
		gap: 8px;
		padding: var(--s-3);
		background: var(--tile);
		border-radius: var(--r-input);
		font-size: var(--fs-14);
	}
</style>
