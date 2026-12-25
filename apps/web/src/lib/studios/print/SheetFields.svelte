<script lang="ts">
	import { sheetPapers } from '@tiffin/tools/lib/page-art';
	import type { Paper } from '@tiffin/tools/lib/print';
	import { tr } from '#lib/i18n/messages.svelte.js';

	let { paper = $bindable(), landscape = $bindable() }: { paper: Paper; landscape: boolean } =
		$props();
</script>

<label>
	{tr('Paper size')}
	<select class="input" bind:value={paper}>
		{#each sheetPapers as size (size.label)}<option value={size}>{tr(size.label)}</option>{/each}
	</select>
</label>
<label class="check">
	<input type="checkbox" bind:checked={landscape} />{tr('Landscape')}
</label>
