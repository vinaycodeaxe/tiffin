<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { messageDescription, type UiMessage } from '@tiffin/core';
	import type { KeyPair } from '@tiffin/tools/security/pki/keys';
	import { checkPassphrase } from '@tiffin/tools/security/pki/order';
	import { makeFile } from '@tiffin/tools/lib/util';
	import Button from '#lib/ui/Button.svelte';
	import { studioDownloads } from '../downloads';
	import Passphrase from './Passphrase.svelte';

	interface Props {
		key: KeyPair;
		/** The one that belongs to the key comes first. */
		certificates: Uint8Array[];
		file: string;
	}
	let { key, certificates, file }: Props = $props();

	const downloads = studioDownloads();
	let password = $state('');
	let busy = $state(false);
	let error = $state<UiMessage>('');

	async function save(event: SubmitEvent) {
		event.preventDefault();
		if (!password || busy) return;
		error = '';
		busy = true;
		try {
			checkPassphrase(password);
			const { pfxFile } = await import('@tiffin/tools/security/pki/pfx');
			const bytes = await pfxFile(key, certificates, password, file);
			downloads.save(makeFile(`${file}.pfx`, 'application/x-pkcs12', bytes));
		} catch (e) {
			error = messageDescription(e);
		}
		busy = false;
	}
</script>

<details>
	<summary>{tr('One .pfx file for Windows or Java')}</summary>
	<form onsubmit={save}>
		<p class="hint">
			{tr(
				'It holds the key and the certificates. Windows 10, Windows Server 2019 and newer open it. A Mac doesn’t, so use the other files there.'
			)}
		</p>
		<Passphrase password label={tr('Password for the .pfx file')} bind:value={password} />
		{#if error}<p role="alert">{tr(error)}</p>{/if}
		<div class="row">
			<Button type="submit" icon="download" disabled={!password} {busy}>
				{tr('Download {name}', { name: `${file}.pfx` })}
			</Button>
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
		max-width: 34rem;
		padding-top: var(--s-2);
	}
</style>
