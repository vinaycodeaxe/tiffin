<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy } from 'svelte';
	import { ToolError, messageDetail, type UiMessage } from '@tiffin/core';

	import type { BusinessDocument } from '@tiffin/tools/lib/business-docs';
	import { makeFile, u8Part } from '@tiffin/tools/lib/util';
	import { assetUrl } from '#lib/paths.js';
	import Button from '#lib/ui/Button.svelte';
	import { studioDownloads } from '../downloads';
	import Facts from './Facts.svelte';
	import Table from './Table.svelte';

	let { sheet }: { sheet: BusinessDocument } = $props();
	const downloads = studioDownloads();
	let error = $state<UiMessage>('');
	let saving = $state(false);
	let disposed = false;
	onDestroy(() => (disposed = true));

	async function save() {
		const current = sheet;
		saving = true;
		error = '';
		try {
			const { businessPdf } = await import('@tiffin/tools/lib/business-pdf');
			if (disposed) return;
			const bytes = await businessPdf(current, { assetUrl });
			if (disposed) return;
			if (current !== sheet) {
				error = 'Details changed while creating the PDF. Review the preview and download again.';
				return;
			}
			const name = `${current.title.toLowerCase().replaceAll(' ', '-')}.pdf`;
			downloads.save(makeFile(name, 'application/pdf', u8Part(bytes)));
		} catch (e) {
			if (!disposed)
				error =
					e instanceof ToolError
						? messageDetail(e)
						: 'Could not create the PDF. Try again or use Print.';
		} finally {
			if (!disposed) saving = false;
		}
	}
</script>

<Facts items={sheet.details} />
<Table
	label={tr('{title} lines', { title: tr(sheet.title) })}
	columns={sheet.columns}
	rows={sheet.rows}
/>
<div role="status">
	<Facts
		items={sheet.totals.map(([label, text]) => [
			label,
			label === 'Lines packed'
				? tr('{count} of {total}', {
						count: sheet.rows.filter((row) => row[3] === '[x]').length,
						total: sheet.rows.length
					})
				: text
		])}
	/>
</div>
{#if sheet.notes.length}
	<Facts
		items={sheet.notes.map(([label, text]) => [
			label,
			label === 'Purchase request' || label === 'Adjustment only' ? tr(text) : text
		])}
	/>
{/if}
<div class="document-actions actions no-print">
	<Button icon="download" variant="primary" busy={saving} disabled={saving} onclick={save}>
		{tr('Download PDF')}
	</Button>
	{#if error}<p role="alert">{tr(error)}</p>{/if}
</div>

<style>
	@media print {
		:global(.page:has(.document-actions) > .head) {
			display: none;
		}
	}
</style>
