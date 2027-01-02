<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { CancelledError, messageDescription, type UiMessage } from '@tiffin/core';
	import type { Answer } from '#lib/engine/jobs/passwords.js';
	import type { StudioWorker } from '#lib/engine/studio-worker.js';
	import Button from '#lib/ui/Button.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Passphrase from './Passphrase.svelte';

	/** `latest` is one that was just made, to take over. */
	let { latest, worker }: { latest: string; worker: StudioWorker<'passwords'> } = $props();

	const EXAMPLE = '$2b$12$…';
	let hash = $state('');
	let password = $state('');
	let busy = $state(false);
	let error = $state<UiMessage>('');
	let answer = $state.raw<Answer | null>(null);

	async function check() {
		error = '';
		answer = null;
		busy = true;
		try {
			answer = await worker.run('check', { hash, password });
		} catch (e) {
			if (!(e instanceof CancelledError)) error = messageDescription(e);
		}
		busy = false;
	}
	const changed = () => {
		answer = null;
		error = '';
	};
</script>

<form
	class="card panel"
	aria-labelledby="check-h"
	onsubmit={(e) => {
		e.preventDefault();
		if (!busy) void check();
	}}
	novalidate
>
	<h2 id="check-h">{tr('Does this password fit this hash?')}</h2>
	<p class="hint">
		{tr(
			'It also says what kind of hash it is, and whether that’s still good enough. Lines of .htpasswd and /etc/shadow work, too.'
		)}
	</p>
	<label>
		{tr('Password hash')}
		<textarea
			class="input mono"
			dir="ltr"
			rows="2"
			maxlength="2000"
			autocomplete="off"
			autocapitalize="off"
			spellcheck="false"
			placeholder={EXAMPLE}
			bind:value={
				() => hash,
				(v) => {
					hash = v;
					changed();
				}
			}></textarea>
	</label>
	<Passphrase
		password
		known
		label={tr('Password to check')}
		bind:value={
			() => password,
			(v) => {
				password = v;
				changed();
			}
		}
	/>
	<div class="row">
		<Button type="submit" icon="circle-check" disabled={!hash.trim()} {busy}>
			{tr('Check the password')}
		</Button>
		{#if busy}
			<Button icon="x" onclick={() => worker.cancel()}>{tr('Stop')}</Button>
		{:else if latest && !hash}
			<Button
				variant="ghost"
				onclick={() => {
					hash = latest;
					changed();
				}}
			>
				{tr('Use the new hash')}
			</Button>
		{/if}
	</div>
	<div role="status" class="answer">
		{#if answer}
			{#if answer.fits !== null}
				<p class="verdict">
					<Icon name={answer.fits ? 'circle-check' : 'x'} size={20} />
					<strong>
						{answer.fits
							? tr('Yes. The password fits this hash.')
							: tr('No. The password doesn’t fit this hash.')}
					</strong>
				</p>
			{/if}
			<p class="kind">
				<span dir="ltr">{answer.name}</span>
				<Chip tone={answer.good ? 'local' : 'warning'}>
					{answer.good ? tr('Good enough today') : tr('No longer good enough')}
				</Chip>
			</p>
			{#each answer.notes as note, i (i)}<p class="hint">{tr(note)}</p>{/each}
		{/if}
	</div>
	{#if error}<p role="alert">{tr(error)}</p>{/if}
</form>

<style>
	.answer {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-2);
	}
	.answer:empty {
		display: none;
	}
	.verdict,
	.kind {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-2);
	}
	.verdict {
		flex-wrap: nowrap;
	}
	.verdict :global(svg) {
		flex: none;
	}
</style>
