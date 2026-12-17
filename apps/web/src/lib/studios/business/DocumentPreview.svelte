<script lang="ts">
	import { onDestroy } from 'svelte';
	import { ToolError } from '@tiffin/core';
	import type { BusinessDocument } from '@tiffin/tools/lib/business-docs';
	import { makeFile, u8Part } from '@tiffin/tools/lib/util';
	import { assetUrl } from '#lib/paths.js';
	import Button from '#lib/ui/Button.svelte';
	import { studioDownloads } from '../downloads';
	import Facts from './Facts.svelte';
	import Table from './Table.svelte';

	let { sheet }: { sheet: BusinessDocument } = $props();
	const downloads = studioDownloads();
	let error = $state('');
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
					e instanceof ToolError ? e.message : 'Could not create the PDF. Try again or use Print.';
		} finally {
			if (!disposed) saving = false;
		}
	}
</script>

<Facts items={sheet.details} />
<Table label="{sheet.title} lines" columns={sheet.columns} rows={sheet.rows} />
<div role="status"><Facts items={sheet.totals} /></div>
{#if sheet.notes.length}<Facts items={sheet.notes} />{/if}
<div class="document-actions actions no-print">
	<Button icon="download" variant="primary" busy={saving} disabled={saving} onclick={save}>
		Download PDF
	</Button>
	{#if error}<p role="alert">{error}</p>{/if}
</div>

<style>
	@media print {
		:global(.page:has(.document-actions) > .head) {
			display: none;
		}
	}
</style>
