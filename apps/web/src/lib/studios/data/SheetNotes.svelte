<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import type { SheetInfo } from '#lib/engine/jobs/sheets.js';

	let { info }: { info: SheetInfo } = $props();
</script>

{#if info.uncalculated}
	<p class="hint warning">
		{tr(
			'{count} formulas in this sheet have no saved result, so their cells are blank. Open the file in Excel or LibreOffice, save it and choose it again.',
			{ count: info.uncalculated.toLocaleString(language.intl) }
		)}
	</p>
{/if}
{#if info.rounded}
	<p class="hint warning">
		{tr(
			'Numbers too long for a spreadsheet to store exactly: {count}. Check their last digits against the original.',
			{ count: info.rounded.toLocaleString(language.intl) }
		)}
	</p>
{/if}
{#if info.damaged}
	<p class="hint warning">
		{tr('Letters that are damaged in this file: {count}. They show as �.', {
			count: info.damaged.toLocaleString(language.intl)
		})}
	</p>
{/if}
