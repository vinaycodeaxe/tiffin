<script lang="ts">
	import { messageDetail, type UiMessage } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import {
		isNoteFragment,
		MAX_NOTE_CHARS,
		needsPassphrase,
		openNote,
		sealNote
	} from '@tiffin/tools/lib/note-crypto';
	import { loadError } from '#lib/offline.js';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import LoadFailed from '#lib/ui/LoadFailed.svelte';

	const LONG_LINK = 2000;
	const QR_LIMIT = 1800;

	// Write
	let text = $state('');
	let usePass = $state(false);
	let pass = $state('');
	let showPass = $state(false);
	/** The last link made, and what it was made from: the note, and the passphrase if it has one. */
	let made = $state.raw<{ link: string; from: string; withPass: boolean } | null>(null);
	const form = $derived(JSON.stringify([text, usePass ? pass : null]));
	/** The link on show, only while the form still matches it: a link always says what it seems to. */
	const shown = $derived(made?.from === form ? made : null);
	let busy = $state(false);
	let error = $state<UiMessage | null>(null);
	let qr = $state(false);
	let qrError = $state<UiMessage | null>(null);
	let qrCanvas: HTMLCanvasElement | undefined = $state();

	// Read
	let incoming = $state('');
	let needPass = $state(false);
	let readPass = $state('');
	let opened = $state<string | null>(null);
	let readError = $state<UiMessage | null>(null);
	let opening = $state(false);

	function readHash() {
		const frag = location.hash.slice(1);
		if (!frag || !isNoteFragment(frag)) return;
		incoming = frag;
		needPass = needsPassphrase(frag);
		opened = null;
		readPass = '';
		readError = null;
	}

	onMount(() => {
		readHash();
		addEventListener('hashchange', readHash);
		return () => removeEventListener('hashchange', readHash);
	});

	const passOk = $derived(!usePass || pass.length >= 8);

	async function create() {
		const from = form;
		const withPass = usePass;
		error = null;
		busy = true;
		try {
			const frag = await sealNote(text, withPass ? { passphrase: pass } : {});
			made = { link: `${location.origin}${location.pathname}#${frag}`, from, withPass };
			qr = false;
		} catch (e) {
			error = messageDetail(e);
		} finally {
			busy = false;
		}
	}

	async function reveal() {
		readError = null;
		opening = true;
		try {
			opened = await openNote(incoming, needPass ? readPass : undefined);
		} catch (e) {
			readError = messageDetail(e);
		} finally {
			opening = false;
		}
	}

	/** Drop the note and its key from the address bar and this page. */
	function forget() {
		opened = null;
		incoming = '';
		readPass = '';
		const withoutHash = location.href.split('#')[0]!;
		void goto(withoutHash, { shallow: true, replace: true, reset: false }).catch(() => {});
	}

	$effect(() => {
		const canvas = qrCanvas;
		const value = shown?.link;
		if (!qr || !canvas || !value) return;
		import('@tiffin/tools/lib/qr').then(
			({ qrToCanvas }) =>
				qrToCanvas(canvas, value, {
					ecc: 'L',
					margin: 2,
					dark: '#0e0f12',
					light: '#ffffff',
					width: 320
				}).catch(() => (qr = false)),
			(e: unknown) => (qrError = loadError(e))
		);
	});
</script>

{#if incoming}
	<section class="card pane read" aria-labelledby="note-read-h">
		<h2 id="note-read-h" class="h">
			<Icon name="lock" size={18} />
			{tr('Someone sent you an encrypted note')}
		</h2>
		<p class="muted">
			{tr(
				"It's decrypted here, on your device. The note and its key are in the link itself — nothing is fetched from or sent to a server."
			)}
		</p>
		{#if opened === null}
			<form
				class="open"
				onsubmit={(e) => {
					e.preventDefault();
					void reveal();
				}}
			>
				{#if needPass}
					<label class="field">
						<span class="label">{tr('Passphrase')}</span>
						<input
							class="input"
							type="password"
							bind:value={readPass}
							autocomplete="off"
							spellcheck="false"
						/>
					</label>
				{/if}
				<div class="actions">
					<Button
						type="submit"
						variant="primary"
						icon="eye"
						busy={opening}
						disabled={needPass && !readPass}
					>
						{tr('Show the note')}
					</Button>
				</div>
			</form>
			{#if readError}<p class="err" role="alert">
					<Icon name="triangle-exclamation-point" size={16} />
					{tr(readError)}
				</p>{/if}
		{:else}
			<pre class="note" data-testid="note-text">{opened}</pre>
			<div class="actions">
				<CopyButton text={opened} label={tr('Copy note')} size="md" />
				<Button variant="ghost" icon="eye-off" onclick={forget}>
					{tr('Hide and forget the link')}
				</Button>
			</div>
			<p class="muted small">
				{tr(
					"Tip: “Hide and forget the link” removes the note and key from this tab's address bar. The link may still be in your chat app and browser history."
				)}
			</p>
		{/if}
		<div class="actions">
			<Button variant="ghost" size="sm" icon="pen-line" onclick={forget}>
				{tr('Write your own note')}
			</Button>
		</div>
	</section>
{:else}
	<div class="studio">
		<section class="card pane" aria-labelledby="note-write-h">
			<h2 id="note-write-h" class="h">{tr('Your note')}</h2>
			<label class="field">
				<span class="visually-hidden">{tr('Note')}</span>
				<textarea
					dir="auto"
					class="input"
					rows="8"
					bind:value={text}
					maxlength={MAX_NOTE_CHARS}
					placeholder={tr('A password, an address, a private message…')}
					spellcheck="false"></textarea>
			</label>
			<label class="check">
				<input type="checkbox" bind:checked={usePass} />
				{tr('Also require a passphrase')}
			</label>
			{#if usePass}
				<div class="field">
					<label class="label" for="note-pass">{tr('Passphrase')}</label>
					<div class="row">
						<input
							id="note-pass"
							class="input"
							type={showPass ? 'text' : 'password'}
							bind:value={pass}
							autocomplete="new-password"
							spellcheck="false"
							aria-describedby="note-pass-help"
						/>
						<Button
							variant="ghost"
							icon={showPass ? 'eye-off' : 'eye'}
							aria-label={showPass ? tr('Hide passphrase') : tr('Show passphrase')}
							onclick={() => (showPass = !showPass)}
						></Button>
					</div>
					<p id="note-pass-help" class="muted small" class:err={pass.length > 0 && !passOk}>
						{tr(
							'At least 8 characters — 4 random words is best. Share it another way (say, a phone call).'
						)}
					</p>
				</div>
			{/if}
			<div class="actions">
				<Button
					variant="primary"
					icon="lock"
					onclick={create}
					{busy}
					disabled={!text.trim() || !passOk}
				>
					{tr('Create encrypted link')}
				</Button>
			</div>
			{#if error}<p class="err" role="alert">
					<Icon name="triangle-exclamation-point" size={16} />
					{tr(error)}
				</p>{/if}
		</section>

		<section class="card pane" aria-labelledby="note-link-h">
			<h2 id="note-link-h" class="h">{tr('Link to share')}</h2>
			{#if shown}
				<label class="field">
					<span class="visually-hidden">{tr('Encrypted link')}</span>
					<textarea
						dir="ltr"
						class="input mono linkbox"
						rows="4"
						readonly
						value={shown.link}
						data-testid="note-link"></textarea>
				</label>
				<div class="actions">
					<CopyButton text={shown.link} label={tr('Copy link')} size="md" variant="primary" />
					{#if shown.link.length <= QR_LIMIT}
						<Button icon="qr-code" onclick={() => (qr = !qr)} aria-expanded={qr}>
							{qr ? tr('Hide QR') : tr('QR code')}
						</Button>
					{/if}
				</div>
				{#if qr && qrError}
					<LoadFailed bind:error={qrError} />
				{:else if qr}
					<figure class="qrbox">
						<canvas class="qr" bind:this={qrCanvas} aria-hidden="true"></canvas>
						<figcaption class="muted small">{tr('Scan to open the note on a phone.')}</figcaption>
					</figure>
				{/if}
				<ul class="facts">
					<li>
						<Icon name="shield-check" size={16} />
						{shown.withPass
							? tr('Anyone with the full link and the passphrase can read the note.')
							: tr(
									'Anyone with the full link can read the note — treat it like the secret itself.'
								)}
					</li>
					<li>
						<Icon name="wifi-off" size={16} />
						{tr(
							"Encrypted with AES-256 on this device. The part after “#” is never sent to any server, including Tiffin's."
						)}
					</li>
					{#if shown.link.length > LONG_LINK}
						<li class="warn">
							<Icon name="triangle-exclamation-point" size={16} />
							{tr(
								'{count} characters — some apps cut long links. For long text, encrypt a file instead.',
								{ count: shown.link.length.toLocaleString('en-IN') }
							)}
						</li>
					{/if}
				</ul>
			{:else if made}
				<p class="muted">
					{tr('The note or passphrase changed since the link was made. Press')}
					<strong>
						{tr('Create encrypted link')}
					</strong>
					{tr("for a link with what's there now.")}
				</p>
			{:else}
				<p class="muted">
					{tr('Write a note and press')} <strong>{tr('Create encrypted link')}</strong>{tr(
						". The note travels inside the link, locked with a key that's also in the link (or derived from your passphrase)."
					)}
				</p>
			{/if}
		</section>
	</div>
{/if}

<style>
	.studio {
		display: grid;
		gap: var(--s-4);
		grid-template-columns: minmax(0, 1fr);
	}
	@media (min-width: 900px) {
		.studio {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
			align-items: start;
		}
	}
	.pane {
		padding: var(--s-5);
		display: flex;
		flex-direction: column;
		gap: var(--s-4);
		min-width: 0;
	}
	.read {
		max-width: 760px;
	}
	.h {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: var(--fs-16);
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 6px;
		min-width: 0;
	}
	.label {
		font-size: var(--fs-14);
		font-weight: 600;
	}
	.row {
		display: flex;
		gap: var(--s-2);
	}
	.open {
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
	}
	.actions {
		display: flex;
		gap: var(--s-2);
		flex-wrap: wrap;
	}
	.check {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-height: 44px;
		font-size: var(--fs-14);
	}
	.check input {
		width: 18px;
		height: 18px;
		accent-color: var(--primary);
	}
	.note {
		margin: 0;
		padding: var(--s-4);
		background: var(--bg);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		font-family: var(--font-mono);
		font-size: var(--fs-14);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		max-height: 60vh;
		overflow: auto;
	}
	.linkbox {
		word-break: break-all;
		font-size: var(--fs-12);
	}
	.qrbox {
		margin: 0;
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
	}
	.qr {
		width: 220px;
		height: 220px;
		border-radius: var(--r-input);
	}
	.facts {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
		color: var(--muted);
		font-size: var(--fs-14);
	}
	.facts li {
		display: flex;
		gap: 8px;
		align-items: flex-start;
	}
	.facts .warn {
		color: var(--warning);
	}
	.err {
		display: flex;
		gap: 8px;
		color: var(--danger);
		font-size: var(--fs-14);
	}
	.small {
		font-size: var(--fs-12);
	}
</style>
