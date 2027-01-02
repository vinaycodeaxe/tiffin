<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount, tick } from 'svelte';
	import { messageDescription, uiLabel, type TFile, type UiMessage } from '@tiffin/core';
	import { titleOf } from '@tiffin/tools/security/certificate';
	import { canEd25519, Locked, type KeyKind } from '@tiffin/tools/security/pki/keys';
	import { readNames, type Owner } from '@tiffin/tools/security/pki/make';
	import {
		around,
		make,
		MOST_DAYS,
		readAuthority,
		type Authority,
		type Made,
		type Wish
	} from '@tiffin/tools/security/pki/order';
	import { loadAhead } from '#lib/ahead.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import LoadFailed from '#lib/ui/LoadFailed.svelte';
	import Workspace from '../publishing/Workspace.svelte';
	import Passphrase from './Passphrase.svelte';
	import Together from './Together.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();

	const WAYS: { id: Wish['way']; label: string; text: string; example: string }[] = [
		{
			id: 'self',
			label: uiLabel('Self-signed certificate'),
			text: uiLabel('For one server or a test. Each computer has to be told to trust it.'),
			example: 'localhost\n127.0.0.1\n::1'
		},
		{
			id: 'authority',
			label: uiLabel('Your own authority'),
			text: uiLabel(
				'For a network at home or for tests. Devices trust it once, and then all your servers.'
			),
			example: 'nas.home.arpa\n192.168.1.10'
		},
		{
			id: 'request',
			label: uiLabel('Request for an authority (CSR)'),
			text: uiLabel('For a public site. You send it to an authority, which makes the certificate.'),
			example: 'example.com\nwww.example.com'
		}
	];
	const KINDS: { id: KeyKind; name: string }[] = [
		{ id: 'p256', name: 'ECDSA P-256' },
		{ id: 'p384', name: 'ECDSA P-384' },
		{ id: 'rsa2048', name: 'RSA 2048' },
		{ id: 'rsa3072', name: 'RSA 3072' },
		{ id: 'rsa4096', name: 'RSA 4096' }
	];
	const OWNER: { id: keyof Owner; label: string; most: number }[] = [
		{ id: 'organisation', label: uiLabel('Organisation'), most: 64 },
		{ id: 'department', label: uiLabel('Department'), most: 64 },
		{ id: 'town', label: uiLabel('Town or city'), most: 128 },
		{ id: 'state', label: uiLabel('State or region'), most: 128 },
		{ id: 'country', label: uiLabel('Country, two letters'), most: 2 }
	];
	const LIMITS = 'home.arpa\n192.168.1.0/24';
	const loadResult = () => import('./MadeCertificate.svelte');
	const focus = (el: HTMLElement) => el.focus();

	let way = $state<Wish['way']>('self');
	/** Null until somebody types. */
	let typed = $state<string | null>(null);
	let typedLimits = $state<string | null>(null);
	let authority = $state('Test authority');
	let authorityDays = $state(3650);
	let kind = $state<KeyKind>('p256');
	let modern = $state(false);
	let days = $state(365);
	let passphrase = $state('');
	let owner = $state<Owner>({
		organisation: '',
		department: '',
		town: '',
		state: '',
		country: ''
	});

	let older = $state(false);
	let olderFiles = $state.raw<Uint8Array[]>([]);
	let olderPassphrase = $state('');
	let olderLocked = $state(false);
	let olderError = $state<UiMessage>('');
	let again = $state.raw<Authority | null>(null);

	let busy = $state(false);
	let error = $state<UiMessage>('');
	let made = $state.raw<Made | null>(null);
	let form = $state<HTMLFormElement>();

	const chosen = $derived(WAYS.find((w) => w.id === way)!);
	const names = $derived(typed ?? (way === 'self' ? chosen.example : ''));
	const limits = $derived(typedLimits ?? around(readNames(names).names).join('\n'));

	onMount(() => {
		void canEd25519().then((can) => (modern = can));
		return loadAhead(loadResult);
	});

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (busy) return;
		error = '';
		busy = true;
		try {
			made = await make({
				way,
				kind,
				names,
				days,
				owner: $state.snapshot(owner),
				passphrase,
				authority: { name: authority, days: authorityDays, limits, again }
			});
		} catch (e) {
			error = messageDescription(e);
		}
		busy = false;
	}
	async function add(files: File[]) {
		olderError = '';
		const small = files.filter((f) => f.size < 1e6);
		olderFiles = [
			...olderFiles,
			...(await Promise.all(small.map(async (f) => new Uint8Array(await f.arrayBuffer()))))
		].slice(-6);
		await openOlder();
	}
	async function openOlder() {
		olderError = '';
		try {
			again = await readAuthority(olderFiles, olderPassphrase);
			olderLocked = false;
			olderPassphrase = '';
		} catch (e) {
			olderLocked ||= e instanceof Locked;
			olderError = messageDescription(e);
		}
	}
	function forget() {
		again = null;
		olderFiles = [];
		olderPassphrase = '';
		olderError = '';
		olderLocked = older = false;
	}
	async function back() {
		made = null;
		await tick();
		form?.querySelector('textarea')?.focus();
	}
	function clear() {
		typed = typedLimits = null;
		passphrase = '';
		owner = { organisation: '', department: '', town: '', state: '', country: '' };
		forget();
		void back();
	}
</script>

<Workspace>
	{#if made}
		{#await loadResult()}
			<div class="card panel" aria-busy="true"></div>
		{:then { default: MadeCertificate }}
			<div tabindex="-1" class="result" {@attach focus}>
				<MadeCertificate {made} onback={back} onclear={clear} />
			</div>
		{:catch problem}
			<LoadFailed error={String(problem)} onretry={() => location.reload()} />
		{/await}
	{:else}
		<form class="card panel" bind:this={form} onsubmit={submit} novalidate>
			<fieldset>
				<legend><h2>{tr('What do you need?')}</h2></legend>
				<div class="ways">
					{#each WAYS as w (w.id)}
						<label class="way">
							<input type="radio" name="way" value={w.id} bind:group={way} />
							<span>
								<strong>{tr(w.label)}</strong>
								<span class="hint">{tr(w.text)}</span>
							</span>
						</label>
					{/each}
				</div>
			</fieldset>

			<label>
				{tr('Names and IP addresses of the server')}
				<textarea
					class="input mono"
					dir="ltr"
					rows="3"
					maxlength="20000"
					autocomplete="off"
					autocapitalize="off"
					spellcheck="false"
					placeholder={chosen.example}
					aria-describedby="names-hint"
					bind:value={() => names, (v) => (typed = v)}></textarea>
				<span id="names-hint" class="hint">
					{tr('One on each line. *.example.com stands for every name directly below example.com.')}
				</span>
			</label>

			{#if way === 'authority'}
				{#if again}
					<div class="tile using">
						<div>
							<p>{tr('Uses your authority “{name}”', { name: titleOf(again.certificate) })}</p>
							{#if again.limits}
								<p class="hint">
									{tr('Only for these names and networks')}:
									<bdi dir="ltr">{again.limits.map((l) => l.value).join(', ')}</bdi>
								</p>
							{/if}
						</div>
						<Button size="sm" variant="ghost" icon="x" onclick={forget}>
							{tr('Make a new authority')}
						</Button>
					</div>
				{:else if older}
					<div class="older">
						<DropZone
							title={tr('Add the authority’s certificate and its key')}
							accept={['.crt', '.pem', '.cer', '.key', '.der', '.txt']}
							onfiles={add}
						/>
						{#if olderError}<p role="alert">{tr(olderError)}</p>{/if}
						{#if olderLocked}
							<Passphrase known label={tr('Passphrase')} bind:value={olderPassphrase} />
							<div class="row">
								<Button icon="lock-open" disabled={!olderPassphrase} onclick={openOlder}>
									{tr('Open')}
								</Button>
							</div>
						{/if}
						<div class="row">
							<Button size="sm" variant="ghost" icon="x" onclick={forget}>
								{tr('Make a new authority')}
							</Button>
						</div>
					</div>
				{:else}
					<div class="pair">
						<label>
							{tr('Name of the authority')}
							<input class="input" maxlength="64" autocomplete="off" bind:value={authority} />
							<span class="hint">{tr('Devices show it in their list of authorities.')}</span>
						</label>
						<label>
							{tr('Only for these names and networks')}
							<textarea
								class="input mono"
								dir="ltr"
								rows="2"
								maxlength="20000"
								autocomplete="off"
								autocapitalize="off"
								spellcheck="false"
								placeholder={LIMITS}
								aria-describedby="limits-hint"
								bind:value={() => limits, (v) => (typedLimits = v)}></textarea>
							<span id="limits-hint" class="hint">
								{limits.trim()
									? tr('If its key is stolen, nobody can imitate other sites with it.')
									: tr(
											'Without a limit, somebody who steals its key can imitate any website for your devices.'
										)}
							</span>
						</label>
					</div>
					<div class="row">
						<Button size="sm" variant="ghost" icon="folder-open" onclick={() => (older = true)}>
							{tr('Use an authority that you already have')}
						</Button>
					</div>
				{/if}
			{/if}
			{#if way === 'request'}
				<p class="hint">
					{tr(
						'For most public sites, Let’s Encrypt is enough. It’s free, and its programs make the key and the request themselves.'
					)}
				</p>
			{/if}

			<details class="more">
				<summary>{tr('More settings')}</summary>
				<div class="settings">
					<div class="pair">
						<label>
							{tr('Kind of key')}
							<select class="input" bind:value={kind}>
								{#each KINDS as k (k.id)}<option value={k.id}>{k.name}</option>{/each}
								{#if modern}<option value="ed25519">Ed25519</option>{/if}
							</select>
							<span class="hint">
								{kind === 'ed25519'
									? tr('Browsers don’t accept it. Use it only between your own programs.')
									: kind.startsWith('rsa')
										? tr('Works with very old devices, too, but is larger and slower.')
										: tr('Small and fast. Works with everything from the last ten years.')}
							</span>
						</label>
						{#if way !== 'request'}
							<label>
								{tr('Valid for how many days')}
								<input
									class="input"
									type="number"
									inputmode="numeric"
									min="1"
									max={MOST_DAYS}
									bind:value={days}
								/>
								<span class="hint">
									{tr('Up to {count}. Apple’s devices refuse more.', { count: MOST_DAYS })}
								</span>
							</label>
						{/if}
						<Passphrase
							label={tr('Passphrase for the key (optional)')}
							hint={tr('With one, the server asks for it each time it starts.')}
							bind:value={passphrase}
						/>
						{#if way === 'authority' && !again}
							<label>
								{tr('Days until the authority ends')}
								<input
									class="input"
									type="number"
									inputmode="numeric"
									min="1"
									max="7300"
									bind:value={authorityDays}
								/>
							</label>
						{/if}
					</div>
					<fieldset>
						<legend>{tr('Who it belongs to (optional)')}</legend>
						<div class="pair">
							{#each OWNER as { id, label, most } (id)}
								<label>
									{tr(label)}
									<input
										class="input"
										maxlength={most}
										autocomplete="off"
										placeholder={id === 'country' ? 'IN' : undefined}
										bind:value={owner[id]}
									/>
								</label>
							{/each}
						</div>
					</fieldset>
				</div>
			</details>

			{#if error}<p role="alert">{tr(error)}</p>{/if}
			<div class="row">
				<Button type="submit" variant="primary" icon="file-badge" {busy}>
					{tr('Make the files')}
				</Button>
			</div>
		</form>

		<Together {takeFiles} />
	{/if}
</Workspace>

<style>
	.result {
		min-width: 0;
		outline: none;
	}
	fieldset {
		min-width: 0;
		margin: 0;
		padding: 0;
		border: 0;
	}
	legend {
		padding: 0 0 var(--s-2);
		font-weight: 550;
	}
	.ways {
		display: grid;
		gap: var(--s-2);
	}
	@media (width >= 900px) {
		.ways {
			grid-template-columns: repeat(3, minmax(0, 1fr));
		}
	}
	.ways label.way {
		grid-template-columns: auto minmax(0, 1fr);
		align-content: start;
		gap: var(--s-2) var(--s-3);
		padding: var(--s-3);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		background: var(--tile);
		cursor: pointer;
	}
	.way:hover {
		background: var(--tile-hover);
	}
	.way:has(:checked) {
		border-color: var(--accent);
		box-shadow: inset 0 0 0 1px var(--accent);
	}
	.way:has(:focus-visible) {
		outline: 2px solid var(--focus);
		outline-offset: 2px;
	}
	.way input {
		inline-size: 24px;
		block-size: 24px;
		margin: 0;
		outline: none;
	}
	.way span,
	.older,
	.settings {
		display: grid;
		min-width: 0;
		gap: var(--s-1);
	}
	.older,
	.settings {
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-4);
	}
	.using {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-2) var(--s-3);
		overflow-wrap: anywhere;
	}
	label .hint {
		font-weight: 400;
	}
	.more > summary {
		min-height: 44px;
		align-content: center;
		font-weight: 550;
		cursor: pointer;
	}
	.settings {
		padding-top: var(--s-2);
	}
</style>
