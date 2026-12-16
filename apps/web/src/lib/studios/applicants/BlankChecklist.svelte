<script lang="ts">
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
	<strong>{presets[sheet.preset]}</strong>
	{#each roles as role (role)}
		{@const rule = sheet.rules[role]}
		{#if rule}
			<p><strong>{roleNames[role]}</strong> · {ruleSummary(rule)}</p>
		{/if}
	{/each}
	<p class="muted">Blank checklist only. No files, filenames, personal details or results.</p>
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
