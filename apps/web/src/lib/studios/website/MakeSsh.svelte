<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount, tick } from 'svelte';
	import { messageDescription, uiLabel, type TFile, type UiMessage } from '@tiffin/core';
	import { checkPassphrase } from '@tiffin/tools/security/pki/order';
	import type { SshKind } from '@tiffin/tools/security/ssh/keys';
	import type { MadeSsh } from '@tiffin/tools/security/ssh/use';
	import { loadAhead } from '#lib/ahead.js';
	import Button from '#lib/ui/Button.svelte';
	import LoadFailed from '#lib/ui/LoadFailed.svelte';
	import Workspace from '../publishing/Workspace.svelte';
	import Passphrase from './Passphrase.svelte';
	import SshList from './SshList.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();

	const KINDS: { id: SshKind; name: string; hint: string }[] = [
		{
			id: 'ed25519',
			name: 'Ed25519',
			hint: uiLabel(
				'Recommended. Small, fast and strong. GitHub, GitLab and current servers take it.'
			)
		},
		...(['rsa4096', 'rsa3072'] as const).map((id) => ({
			id,
			name: `RSA ${id.slice(3)}`,
			hint: uiLabel('For old servers and devices that don’t know Ed25519.')
		})),
		...(['p256', 'p384'] as const).map((id) => ({
			id,
			name: `ECDSA P-${id.slice(1)}`,
			hint: uiLabel('For servers that ask for this kind.')
		}))
	];
	const EXAMPLE = 'anna@laptop';
	const loadResult = () => import('./MadeSsh.svelte');
	const loadMaker = () => import('@tiffin/tools/security/ssh/use');
	const focus = (el: HTMLElement) => el.focus();

	let kind = $state<SshKind>('ed25519');
	let comment = $state('');
	let passphrase = $state('');
	let busy = $state(false);
	let error = $state<UiMessage>('');
	let made = $state.raw<MadeSsh | null>(null);
	let form = $state<HTMLFormElement>();
	const chosen = $derived(KINDS.find((k) => k.id === kind)!);

	onMount(() => loadAhead(() => Promise.all([loadResult(), loadMaker()])));

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (busy) return;
		error = '';
		busy = true;
		try {
			checkPassphrase(passphrase);
			const { makeSsh } = await loadMaker();
			made = await makeSsh(kind, comment, passphrase);
		} catch (e) {
			error = messageDescription(e);
		}
		busy = false;
	}
	async function back() {
		made = null;
		await tick();
		form?.querySelector('select')?.focus();
	}
	function clear() {
		comment = passphrase = '';
		void back();
	}
</script>

<Workspace>
	{#if made}
		{#await loadResult()}
			<div class="card panel" aria-busy="true"></div>
		{:then { default: MadeSsh }}
			<div tabindex="-1" class="result" {@attach focus}>
				<MadeSsh {made} onback={back} onclear={clear} />
			</div>
		{:catch problem}
			<LoadFailed error={String(problem)} onretry={() => location.reload()} />
		{/await}
	{:else}
		<form class="card panel" aria-labelledby="make-h" bind:this={form} onsubmit={submit} novalidate>
			<h2 id="make-h">{tr('Make a new SSH key')}</h2>
			<div class="pair">
				<label>
					{tr('Kind of key')}
					<select class="input" bind:value={kind}>
						{#each KINDS as k (k.id)}<option value={k.id}>{k.name}</option>{/each}
					</select>
					<span class="hint">{tr(chosen.hint)}</span>
				</label>
				<label>
					{tr('Name for the key (optional)')}
					<input
						class="input"
						maxlength="200"
						autocomplete="off"
						autocapitalize="off"
						spellcheck="false"
						placeholder={EXAMPLE}
						bind:value={comment}
					/>
					<span class="hint">
						{tr('It stands at the end of the public key, so that you can tell your keys apart.')}
					</span>
				</label>
				<Passphrase
					label={tr('Passphrase for the key (optional)')}
					hint={tr(
						'With one, a stolen file alone is of no use. Your system can remember it for you.'
					)}
					bind:value={passphrase}
				/>
			</div>
			{#if error}<p role="alert">{tr(error)}</p>{/if}
			<div class="row">
				<Button type="submit" variant="primary" icon="key-square" {busy}>
					{tr('Make the SSH key')}
				</Button>
			</div>
		</form>

		<SshList {takeFiles} />
	{/if}
</Workspace>

<style>
	.result {
		min-width: 0;
		outline: none;
	}
	label .hint {
		font-weight: 400;
	}
</style>
