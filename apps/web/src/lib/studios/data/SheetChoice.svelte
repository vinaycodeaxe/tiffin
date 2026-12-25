<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { SheetInfo } from '#lib/engine/jobs/sheets.js';

	let {
		sheets,
		sheet,
		of,
		disabled = false,
		onpick
	}: {
		sheets: SheetInfo[];
		/** Position of the chosen one. */
		sheet: number;
		/** The table's name, where a page has several of these. */
		of?: string;
		disabled?: boolean;
		/** Another sheet, or another row for its headings. */
		onpick: (sheet: number, header: number) => void;
	} = $props();
	const info = $derived(sheets[sheet]!);
</script>

<div class="fields">
	{#if sheets.length > 1}
		<label>
			{tr('Sheet')}
			<select
				class="input"
				aria-label={of && tr('Sheet of {name}', { name: of })}
				{disabled}
				value={sheet}
				onchange={(e) => {
					const next = Number(e.currentTarget.value);
					onpick(next, sheets[next]!.header);
				}}
			>
				{#each sheets as { name, hidden }, i (i)}
					<option value={i}>{hidden ? tr('{name} (hidden)', { name }) : name}</option>
				{/each}
			</select>
		</label>
	{/if}
	<label>
		{tr('Headings')}
		<select
			class="input"
			aria-label={of && tr('Headings of {name}', { name: of })}
			{disabled}
			value={info.header}
			onchange={(e) => onpick(sheet, Number(e.currentTarget.value))}
		>
			{#each info.top as text, i (i)}
				<option value={i + 1}>{tr('Row {row}: {text}', { row: i + 1, text: text || '–' })}</option>
			{/each}
			<option value={0}>{tr('No headings')}</option>
		</select>
	</label>
</div>
{#if info.uncalculated}
	<p class="hint warning">
		{tr(
			'{count} formulas in this sheet have no saved result, so their cells are blank. Open the file in Excel or LibreOffice, save it and choose it again.',
			{ count: info.uncalculated.toLocaleString() }
		)}
	</p>
{/if}
