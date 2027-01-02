<script lang="ts">
	import { plain } from '#lib/i18n/languages.js';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import { messageDescription, type TFile, type UiMessage } from '@tiffin/core';
	import { readKeys, TEXT_LIMIT, weightOf, type Entry } from '@tiffin/tools/security/ssh/list';
	import { WRONG } from '@tiffin/tools/security/ssh/keys';
	import { keyTable } from '@tiffin/tools/security/ssh/report';
	import { sampleKeys } from '@tiffin/tools/security/ssh/use';
	import { makeFile } from '@tiffin/tools/lib/util';
	import { keepFocus } from '#lib/focus.js';
	import Button from '#lib/ui/Button.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import { studioDownloads } from '../downloads';
	import Code from './Code.svelte';
	import Passphrase from './Passphrase.svelte';
	import SaveSsh from './SaveSsh.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();

	const FILES = 'authorized_keys, known_hosts, id_ed25519, .pub, .ppk, .pem';
	const EXAMPLE = 'ssh-ed25519 AAAA… anna@laptop';
	const PAGE = 50;
	const downloads = studioDownloads();
	let files = $state.raw<{ file: string; data: Uint8Array }[]>([]);
	let text = $state('');
	let passphrase = $state('');
	let found = $state.raw<Awaited<ReturnType<typeof readKeys>> | null>(null);
	let busy = $state(false);
	let error = $state<UiMessage>('');
	let pages = $state(1);
	let list = $state<HTMLElement>();
	let turn = 0;

	/** What has to be done comes first, and the rest stays as it is in the file. */
	const entries = $derived(
		[...(found?.entries ?? [])].sort((a, b) => Math.max(1, weightOf(b)) - Math.max(1, weightOf(a)))
	);
	const count = (weight: number) => entries.filter((e) => weightOf(e) === weight).length;
	const locked = $derived(entries.some((e) => e.locked));
	const numbers = $derived(
		found
			? [
					tr('Keys found: {count}', { count: found.entries.length.toLocaleString('en') }),
					count(3) && tr('To fix: {count}', { count: count(3).toLocaleString('en') }),
					count(2) && tr('To look at: {count}', { count: count(2).toLocaleString('en') }),
					found.unread &&
						tr('Lines without a key: {count}', { count: found.unread.toLocaleString('en') })
				].filter(Boolean)
			: []
	);

	onMount(() => {
		const given = takeFiles();
		if (given.length) void add(given);
	});

	async function look() {
		const mine = ++turn;
		error = '';
		pages = 1;
		const all = [...files, ...(text.trim() ? [{ file: '', data: text }] : [])];
		if (!all.length) {
			found = null;
			return;
		}
		busy = true;
		try {
			const result = await readKeys(all, passphrase);
			if (mine !== turn) return;
			found = result;
			// Said here as well, where a screen reader notices it.
			if (passphrase && result.entries.some((e) => e.locked)) error = WRONG;
		} catch (e) {
			if (mine !== turn) return;
			found = null;
			error = messageDescription(e);
		}
		busy = false;
	}
	async function add(chosen: { name: string; blob: Blob }[]) {
		const small = chosen.filter((f) => f.blob.size <= TEXT_LIMIT);
		const read = await Promise.all(
			small.slice(0, 50).map(async (f) => ({
				file: f.name,
				data: new Uint8Array(await f.blob.arrayBuffer())
			}))
		);
		files = [...files, ...read].slice(-50);
		await look();
		if (small.length < chosen.length) error = 'Each file can have up to 5 MB.';
	}
	async function sample() {
		text = await sampleKeys();
		await look();
	}
	function clear() {
		turn++;
		files = [];
		text = passphrase = error = '';
		found = null;
		busy = false;
	}
	async function more() {
		const from = pages * PAGE;
		pages++;
		await keepFocus(() => list?.querySelectorAll<HTMLElement>(':scope > li')[from]);
	}
	const nameOf = (e: Entry) =>
		e.title ||
		(e.hidden ? tr('Hidden name') : e.isPrivate ? tr('Private key') : tr('Key without a name'));
</script>

<section class="card panel" aria-labelledby="look-h">
	<div class="row between">
		<h2 id="look-h">{tr('Look at keys that you have')}</h2>
		{#if files.length || text}
			<Button size="sm" variant="ghost" icon="trash" onclick={clear}>{tr('Clear')}</Button>
		{/if}
	</div>
	<p class="hint">
		{tr(
			'Finds weak, broken and double keys, and who each one is for. It also turns PuTTY’s .ppk files into OpenSSH keys, and the other way round.'
		)}
	</p>
	<DropZone
		variant={files.length ? 'more' : 'compact'}
		title={tr('Add key files')}
		hint={FILES}
		paste
		onfiles={(chosen: File[]) => add(chosen.map((f) => ({ name: f.name, blob: f })))}
		onsample={files.length || text ? undefined : sample}
	/>
	<label>
		{tr('Or paste keys')}
		<textarea
			class="input mono"
			dir="ltr"
			rows="4"
			maxlength={TEXT_LIMIT}
			autocomplete="off"
			autocapitalize="off"
			spellcheck="false"
			placeholder={EXAMPLE}
			bind:value={
				() => text,
				(v) => {
					text = v;
					void look();
				}
			}></textarea>
	</label>
	{#if locked}
		<Passphrase known label={tr('Passphrase')} bind:value={passphrase} />
		<div class="row">
			<Button icon="lock-open" disabled={!passphrase} {busy} onclick={look}>{tr('Open')}</Button>
		</div>
	{/if}
	{#if error}<p role="alert">{tr(error)}</p>{/if}
	<div role="status">
		{#if found}
			<p class="numbers">
				{#each numbers as n (n)}<span>{n}</span>{/each}
			</p>
			{#if found.more}
				<p>{tr('There are more keys than can be read at once. Only the first are here.')}</p>
			{/if}
		{/if}
	</div>
	{#if entries.length}
		<ul bind:this={list}>
			{#each entries.slice(0, pages * PAGE) as e (e)}
				<li tabindex="-1">
					<div class="head">
						<Icon
							name={e.isPrivate ? 'key-round' : e.isHost ? 'hard-drive' : 'key-square'}
							size={18}
						/>
						<strong><bdi>{nameOf(e)}</bdi></strong>
						{#if e.type}<Chip>{e.type}</Chip>{/if}
						<span class="hint">
							{#if files.length > 1 && e.file}<bdi dir="ltr">{e.file}</bdi>{/if}
							{tr('Line {line}', { line: e.line })}
						</span>
					</div>
					{#if e.options}<p class="hint"><code dir="ltr">{e.options}</code></p>{/if}
					{#each e.notes as note, j (j)}
						<p class="note" class:strong={note.weight > 1}>
							<Icon name={note.weight > 1 ? 'triangle-exclamation-point' : 'info'} size={16} />
							<span>{tr(note.text)}</span>
						</p>
					{/each}
					{#if e.fingerprint}
						<div class="print">
							<code dir="ltr">{e.fingerprint}</code>
							<CopyButton
								text={e.fingerprint}
								variant="ghost"
								ariaLabel={tr('Copy {label}', { label: 'SHA-256' })}
							/>
						</div>
					{/if}
					{#if e.publicLine && (e.isPrivate || e.mended)}<Code
							text={e.publicLine}
							name={tr('Public key')}
						/>{/if}
					{#if e.key}<SaveSsh key={e.key} file={e.file} />{/if}
				</li>
			{/each}
		</ul>
		<div class="row">
			{#if entries.length > pages * PAGE}
				<Button onclick={more}>
					{tr('Show more ({count} left)', { count: entries.length - pages * PAGE })}
				</Button>
			{/if}
			<Button
				variant="ghost"
				icon="download"
				onclick={() =>
					downloads.save(
						makeFile(
							'ssh-keys.csv',
							'text/csv',
							keyTable(found!.entries, (text) => plain(tr(text)))
						)
					)}
			>
				{tr('Download CSV')}
			</Button>
		</div>
	{/if}
</section>

<style>
	.numbers {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-1) var(--s-4);
		font-weight: 550;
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
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-2);
		padding: var(--s-3);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		overflow-wrap: anywhere;
	}
	.head,
	.print {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-1) var(--s-2);
	}
	.print {
		flex-wrap: nowrap;
	}
	.print :global(button) {
		flex: none;
	}
	.print code {
		min-width: 0;
		font-size: var(--fs-14);
	}
	.note {
		display: flex;
		gap: var(--s-2);
		font-size: var(--fs-14);
		color: var(--muted);
	}
	.note :global(svg) {
		flex: none;
		translate: 0 3px;
	}
	.note.strong {
		color: var(--text);
	}
	.note.strong :global(svg) {
		color: var(--warning);
	}
</style>
