<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { ToolError, messageDetail, type UiMessage } from '@tiffin/core';

	import { encodeChecklist, type Checklist } from '@tiffin/tools/lib/application';
	import { download } from '#lib/files.js';
	import { pageUrl } from '#lib/paths.js';
	import { saveCode } from '#lib/stores/checklists.js';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import BlankChecklist from './BlankChecklist.svelte';
	import { previewUrl } from './pdf';

	let { sheet }: { sheet: Checklist } = $props();
	const code = $derived(encodeChecklist(sheet));
	const url = $derived(code ? `${pageUrl('/tools/application-file-checker')}#check=${code}` : '');
	let sharing = $state(false);
	let saved = $state(false);
	let error = $state<UiMessage>('');
	let qr = $state.raw<Blob>();
	let busy = $state(false);

	function save() {
		if (!code) return;
		error = '';
		try {
			saveCode(code);
			saved = true;
		} catch (e) {
			saved = false;
			error =
				e instanceof ToolError
					? messageDetail(e)
					: 'Could not save. Device storage may be blocked or full. You can keep checking files.';
		}
	}

	async function makeQR() {
		busy = true;
		error = '';
		try {
			const { qrPng } = await import('@tiffin/tools/lib/qr');
			qr = await qrPng(url, { ecc: 'M', margin: 4, width: 640, dark: '#0e0f12', light: '#ffffff' });
		} catch {
			error = 'Could not create a QR code. Copy the link instead.';
		} finally {
			busy = false;
		}
	}
</script>

<div class="actions">
	<h2>{tr('Reuse these requirements')}</h2>
	<p class="muted">{tr('Only rules are saved or shared, never files.')}</p>
	{#if !code}
		<p role="status">{tr('Include a role and check the limits first.')}</p>
	{/if}
	<Button disabled={!code} onclick={save}>{tr('Save on this device')}</Button>
	{#if saved}<p class="saved" role="status">
			{tr('Requirements saved. Reopen or delete on Home.')}
		</p>{/if}
	<Button
		icon="share-2"
		disabled={!code}
		aria-expanded={sharing}
		onclick={() => (sharing = !sharing)}
	>
		{sharing ? tr('Close sharing') : tr('Share checklist')}
	</Button>
	{#if sharing && url}
		<BlankChecklist {sheet} />
		<label>
			{tr('Link preview')}<input
				class="input"
				readonly
				value={url}
				onclick={(e) => e.currentTarget.select()}
			/>
		</label>
		<CopyButton text={url} label={tr('Copy checklist link')} />
		{#if qr}
			<img {@attach previewUrl(qr)} alt={tr('QR code for the blank checklist link')} />
			<Button
				size="sm"
				icon="download"
				onclick={() => qr && download({ name: 'checklist.png', type: 'image/png', blob: qr })}
			>
				{tr('Download QR')}
			</Button>
		{:else}
			<Button size="sm" icon="qr-code" {busy} disabled={busy} onclick={makeQR}>
				{tr('Make QR code')}
			</Button>
		{/if}
	{/if}
	{#if error}<p class="error" role="alert">{tr(error)}</p>{/if}
</div>

<style>
	.actions {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-2);
		font-size: var(--fs-14);
	}
	h2 {
		font-size: var(--fs-16);
	}
	img {
		width: min(100%, 264px);
		justify-self: center;
	}
	.input {
		margin-top: 4px;
		min-width: 0;
	}
	.error {
		color: var(--warning);
	}
	.saved {
		color: var(--local);
	}
</style>
