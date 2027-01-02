<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import { messageDescription, uiLabel, type TFile, type UiMessage } from '@tiffin/core';
	import { WRONG } from '@tiffin/tools/security/pki/keys';
	import { fileName } from '@tiffin/tools/security/pki/order';
	import {
		judge,
		keyAndCertificate,
		readPieces,
		type Piece,
		type Verdict
	} from '@tiffin/tools/security/pki/together';
	import { COMPARE } from '@tiffin/tools/security/pki/use';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Code from './Code.svelte';
	import Passphrase from './Passphrase.svelte';
	import Pfx from './Pfx.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();

	type Input = { file: string; data: string | Uint8Array };
	const KINDS: Record<Piece['kind'], { text: string; icon: string }> = {
		key: { text: uiLabel('Private key'), icon: 'key-round' },
		request: { text: uiLabel('Signing request'), icon: 'file-text' },
		certificate: { text: uiLabel('Digital certificate'), icon: 'file-badge' }
	};
	const VERDICTS: Record<Verdict, { text: string; icon: string }> = {
		all: { text: uiLabel('Yes. They all belong to the same key.'), icon: 'circle-check' },
		some: {
			text: uiLabel('Only some of them. What belongs to the same key stands together.'),
			icon: 'triangle-exclamation-point'
		},
		none: { text: uiLabel('No. Each belongs to another key.'), icon: 'triangle-exclamation-point' },
		alone: { text: uiLabel('Add another one to compare it with.'), icon: 'info' }
	};

	let files = $state.raw<Input[]>([]);
	let text = $state('');
	let passphrase = $state('');
	let pieces = $state.raw<Piece[]>([]);
	let error = $state<UiMessage>('');
	let turn = 0;

	const locked = $derived(pieces.some((p) => p.locked));
	const verdict = $derived(pieces.length && !pieces.some((p) => p.problem) ? judge(pieces) : null);
	const both = $derived(verdict === 'all' ? keyAndCertificate(pieces) : null);
	const groups = $derived(
		[...new Set(pieces.map((p) => p.id))].map((id) => pieces.filter((p) => p.id === id))
	);

	onMount(() => {
		const given = takeFiles();
		if (given.length) void add(given.map(({ name, blob }) => ({ name, blob })));
	});

	async function compare() {
		const mine = ++turn;
		error = '';
		const all = [...files, ...(text.trim() ? [{ file: '', data: text }] : [])];
		try {
			const found = await readPieces(all, passphrase);
			if (mine !== turn) return;
			pieces = found;
			// Said here as well, where a screen reader notices it.
			if (passphrase && found.some((p) => p.locked)) error = WRONG;
		} catch (e) {
			if (mine !== turn) return;
			pieces = [];
			error = messageDescription(e);
		}
	}
	async function add(list: { name: string; blob: Blob }[]) {
		const small = list.filter((f) => f.blob.size <= 2e6).slice(0, 20);
		const read = await Promise.all(
			small.map(async (f) => ({ file: f.name, data: new Uint8Array(await f.blob.arrayBuffer()) }))
		);
		files = [...files, ...read].slice(-20);
		await compare();
	}
	/** Two that fit, and a certificate that's for another key. */
	async function sample() {
		const [{ keyFile, makeKey, pem }, { readNames, selfSigned, signingRequest }] =
			await Promise.all([
				import('@tiffin/tools/security/pki/keys'),
				import('@tiffin/tools/security/pki/make')
			]);
		const { names } = readNames('example.com');
		const [key, other] = await Promise.all([makeKey('p256'), makeKey('p256')]);
		const bytes = (data: string) => new TextEncoder().encode(data);
		files = [
			{ file: 'server.key', data: bytes(await keyFile(key)) },
			{
				file: 'server.csr',
				data: bytes(pem('CERTIFICATE REQUEST', await signingRequest(key, names)))
			},
			{
				file: 'old.crt',
				data: bytes(pem('CERTIFICATE', await selfSigned(other, names, 90)))
			}
		];
		await compare();
	}
	function clear() {
		turn++;
		files = pieces = [];
		text = passphrase = error = '';
	}
</script>

<section class="card panel" aria-labelledby="together-h">
	<div class="row between">
		<h2 id="together-h">{tr('Do these belong together?')}</h2>
		{#if files.length || text}
			<Button size="sm" variant="ghost" icon="trash" onclick={clear}>{tr('Clear')}</Button>
		{/if}
	</div>
	<p class="hint">
		{tr(
			'A server only starts when its key fits its certificate. Your key stays on this device. Don’t give it to websites that upload it.'
		)}
	</p>
	<DropZone
		variant={files.length ? 'more' : 'compact'}
		title={tr('Add a key, a request or certificates')}
		accept={['.key', '.pem', '.crt', '.cer', '.csr', '.req', '.der', '.p7b', '.txt']}
		paste
		onfiles={(list: File[]) => add(list.map((f) => ({ name: f.name, blob: f })))}
		onsample={files.length || text ? undefined : sample}
	/>
	<label>
		{tr('Or paste them, one below the other')}
		<textarea
			class="input mono"
			dir="ltr"
			rows="4"
			maxlength="2000000"
			autocomplete="off"
			autocapitalize="off"
			spellcheck="false"
			placeholder="-----BEGIN CERTIFICATE-----"
			bind:value={
				() => text,
				(v) => {
					text = v;
					void compare();
				}
			}></textarea>
	</label>
	{#if locked}
		<Passphrase known label={tr('Passphrase')} bind:value={passphrase} />
		<div class="row">
			<Button icon="lock-open" disabled={!passphrase} onclick={compare}>{tr('Open')}</Button>
		</div>
	{/if}
	{#if error && (files.length || text.trim())}<p role="alert">{tr(error)}</p>{/if}
	<div role="status">
		{#if verdict}
			<p class="verdict">
				<Icon name={VERDICTS[verdict].icon} size={20} />
				<strong>{tr(VERDICTS[verdict].text)}</strong>
			</p>
		{/if}
	</div>
	{#if pieces.length}
		<ul>
			{#each groups as group, i (i)}
				<li class="tile">
					{#each group as p, j (j)}
						<p>
							<Icon name={KINDS[p.kind].icon} size={18} />
							<span>
								<strong>
									{p.authority ? tr('Certificate authority') : tr(KINDS[p.kind].text)}
								</strong>
								{#if p.title}<bdi>{p.title}</bdi>{/if}
								{#if p.file}<bdi class="hint" dir="ltr">{p.file}</bdi>{/if}
								{#if p.problem}<span class="problem">{tr(p.problem)}</span>{/if}
							</span>
						</p>
					{/each}
				</li>
			{/each}
		</ul>
	{/if}
	{#if both}
		<Pfx key={both.key} certificates={both.certificates} file={fileName(both.title)} />
	{/if}
	<details>
		<summary>{tr('The same with OpenSSL')}</summary>
		<p class="hint">{tr('What belongs to the same key gives the same line.')}</p>
		<Code text={COMPARE} name="OpenSSL" />
	</details>
</section>

<style>
	.verdict,
	li p {
		display: flex;
		gap: var(--s-2);
		overflow-wrap: anywhere;
	}
	.verdict :global(svg),
	li :global(svg) {
		flex: none;
		translate: 0 2px;
	}
	ul {
		display: grid;
		gap: var(--s-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: grid;
		gap: var(--s-2);
	}
	li span {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0 var(--s-2);
		min-width: 0;
	}
	.problem {
		flex-basis: 100%;
		font-size: var(--fs-14);
	}
	summary {
		min-height: 44px;
		align-content: center;
		font-weight: 550;
		cursor: pointer;
	}
</style>
