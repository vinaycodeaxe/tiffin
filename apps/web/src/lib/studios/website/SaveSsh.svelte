<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { messageDescription, type UiMessage } from '@tiffin/core';
	import { checkPassphrase } from '@tiffin/tools/security/pki/order';
	import type { SshKey } from '@tiffin/tools/security/ssh/keys';
	import { FORMS, saveAs, type Form } from '@tiffin/tools/security/ssh/use';
	import { makeFile } from '@tiffin/tools/lib/util';
	import Button from '#lib/ui/Button.svelte';
	import { studioDownloads } from '../downloads';
	import Passphrase from './Passphrase.svelte';

	/** `file` is what the key was called before. */
	let { key, file }: { key: SshKey; file: string } = $props();

	const downloads = studioDownloads();
	let form = $state<Form>('openssh');
	let passphrase = $state('');
	let busy = $state(false);
	let error = $state<UiMessage>('');
	const name = $derived(
		`${file.replace(/\.(?:ppk|pem|key|txt)$/i, '') || `id_${key.secret.kind}`}${FORMS.find((f) => f.id === form)!.ending}`
	);

	async function save(event: SubmitEvent) {
		event.preventDefault();
		if (busy) return;
		error = '';
		busy = true;
		try {
			checkPassphrase(passphrase);
			const text = await saveAs(key, form, passphrase);
			downloads.save(makeFile(name, 'application/octet-stream', text));
		} catch (e) {
			error = messageDescription(e);
		}
		busy = false;
	}
</script>

<details>
	<summary>{tr('Save it in another form')}</summary>
	<form onsubmit={save}>
		<div class="pair">
			<label>
				{tr('File format')}
				<select class="input" bind:value={form}>
					{#each FORMS as f (f.id)}<option value={f.id}>{f.name}</option>{/each}
				</select>
			</label>
			<Passphrase label={tr('New passphrase (optional)')} bind:value={passphrase} />
		</div>
		{#if error}<p role="alert">{tr(error)}</p>{/if}
		<div class="row">
			<Button type="submit" icon="download" {busy}>{tr('Download {name}', { name })}</Button>
		</div>
	</form>
</details>

<style>
	summary {
		min-height: 44px;
		align-content: center;
		font-weight: 550;
		cursor: pointer;
	}
	form {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-3);
		padding-top: var(--s-2);
	}
</style>
