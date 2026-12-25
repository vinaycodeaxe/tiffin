<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import type { TFile } from '@tiffin/core';
	import { CURL_LIMIT, parseCurl } from '@tiffin/tools/lib/curl';
	import {
		CURL_LANGUAGES,
		generateCode,
		hideSecrets,
		secretSummary
	} from '@tiffin/tools/lib/curl-code';
	import { makeFile } from '@tiffin/tools/lib/util';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import { studioDownloads } from '../downloads';
	import Workspace from '../publishing/Workspace.svelte';
	import { preview } from './preview';

	const HINT = "curl 'https://example.com/api' -H 'Accept: application/json'";
	const SAMPLE = String.raw`curl 'https://api.example.com/orders?limit=5' \
  -X POST \
  -H 'Accept: application/json' \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer demo-token-123456' \
  --data-raw '{"item":"Lunch box","quantity":2}' \
  --compressed`;

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	const downloads = studioDownloads();
	let command = $state('');
	let language = $state('javascript');
	let hide = $state(false);
	let unexpected = $state(false);
	let box: HTMLTextAreaElement;

	onMount(() => {
		unexpected = takeFiles().length > 0;
	});

	const result = $derived(
		preview(() => {
			const request = parseCurl(command);
			const { found, hidden } = hideSecrets(request);
			const { code, notes } = generateCode(hide ? hidden : request, language);
			return { request, secrets: secretSummary(found), code, notes };
		})
	);
	const target = $derived(CURL_LANGUAGES.find((l) => l.id === language)!);

	function clear() {
		command = '';
		hide = unexpected = false;
		downloads.reset();
		box.focus();
	}
</script>

<Workspace>
	<section class="card panel" aria-label={tr('cURL command')}>
		<div class="row between">
			<h2>{tr('Paste a command')}</h2>
			<div class="row">
				<Button size="sm" icon="wand-sparkles" onclick={() => (command = SAMPLE)}>
					{tr('Try example')}
				</Button>
				<Button size="sm" variant="ghost" icon="trash" disabled={!command} onclick={clear}>
					{tr('Clear')}
				</Button>
			</div>
		</div>
		{#if unexpected}<p role="alert">
				{tr('Paste the command itself. This tool doesn’t open files.')}
			</p>{/if}
		<label>
			{tr('cURL command')}
			<textarea
				class="input mono"
				dir="ltr"
				rows="9"
				maxlength={CURL_LIMIT}
				autocomplete="off"
				autocapitalize="off"
				spellcheck="false"
				placeholder={HINT}
				bind:this={box}
				bind:value={command}></textarea>
		</label>
		<p class="hint">
			{tr('Paste a command from a terminal, or use Copy as cURL in your browser’s Network panel.')}
			{tr('The request is never sent, and nothing is saved.')}
		</p>
	</section>

	<section class="card panel" aria-label={tr('Code')}>
		<div class="row between">
			<label class="language">
				{tr('Language')}
				<select class="input" bind:value={language}>
					{#each CURL_LANGUAGES as l (l.id)}<option value={l.id}>{l.name}</option>{/each}
				</select>
			</label>
			{#if result.ok}
				<div class="row">
					<CopyButton
						text={result.value.code}
						size="md"
						variant="primary"
						label={tr('Copy code')}
					/>
					<Button
						variant="ghost"
						icon="download"
						onclick={() =>
							result.ok &&
							downloads.save(makeFile(`request.${target.ext}`, 'text/plain', result.value.code))}
					>
						{tr('Download')}
					</Button>
				</div>
			{/if}
		</div>
		{#if result.ok}
			{@const { request, secrets, code, notes } = result.value}
			<p class="request" role="status">
				<strong class="mono">{request.method}</strong>
				<span class="mono" dir="ltr">
					{hide && secrets.length ? request.url.split('?')[0] : request.url}
				</span>
			</p>
			{#if secrets.length}
				<div class="tile warning">
					<p role="alert">
						<Icon name="key-round" size={18} />
						<strong>
							{hide
								? tr('Sign-in details were replaced with placeholders.')
								: tr('This contains sign-in details. Anyone who sees the code can use them.')}
						</strong>
					</p>
					<ul>
						{#each secrets as secret, i (i)}
							<li>{tr(secret.where)}: {tr(secret.label)}</li>
						{/each}
					</ul>
					<label class="check">
						<input type="checkbox" bind:checked={hide} />
						{tr('Replace them with placeholders')}
					</label>
				</div>
			{/if}
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<pre
				class="tile"
				dir="ltr"
				role="region"
				tabindex="0"
				aria-label={tr('{language} code', { language: target.name })}><code>{code}</code></pre>
			{#if notes.length}
				<h2>{tr('Check these')}</h2>
				<ul>
					{#each notes as note, i (i)}<li>{tr(note)}</li>{/each}
				</ul>
			{/if}
		{:else if command.trim()}
			<p role="alert">{tr(result.error)}</p>
		{:else}
			<p class="hint">{tr('The code will appear here.')}</p>
		{/if}
	</section>
</Workspace>

<style>
	.language {
		min-width: min(100%, 14rem);
	}
	.request {
		overflow-wrap: anywhere;
	}
	.warning {
		display: grid;
		gap: var(--s-2);
		border: 1px solid var(--warning);
	}
	.warning p {
		display: flex;
		gap: var(--s-2);
		color: var(--text);
		font-size: var(--fs-16);
	}
	.tile.warning .check {
		flex-wrap: nowrap;
	}
	.check input {
		flex: none;
	}
	.warning :global(svg) {
		flex: none;
		color: var(--warning);
	}
	pre {
		max-height: 60vh;
		margin: 0;
		overflow: auto;
		font: var(--fs-14) / 1.6 var(--font-mono);
		tab-size: 4;
	}
	ul {
		display: grid;
		gap: var(--s-1);
		margin: 0;
		padding-inline-start: 1.2em;
		overflow-wrap: anywhere;
	}
</style>
