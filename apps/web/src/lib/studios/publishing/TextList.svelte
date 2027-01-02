<script lang="ts">
	import { onMount } from 'svelte';
	import { uiLabel, type UiMessage } from '@tiffin/core';
	import { textWithLinks } from '@tiffin/tools/lib/pasted-links';
	import { KINDS, type Kind } from '@tiffin/tools/lib/text-kinds';
	import { loadAhead } from '#lib/ahead.js';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { loadError } from '#lib/offline.js';
	import type { Intake } from './stills.svelte.js';
	import TextSource from './TextSource.svelte';
	import TextResult from './TextResult.svelte';
	import Workspace from './Workspace.svelte';

	const LIMIT = 1_000_000;
	const SAFE = 'hxxps://example[.]com';
	/** The hash is that of an empty file. All addresses are for examples in documents. */
	const SAMPLE = `Report of 2027-01-02 #phishing

The mail came from billing@parcel-fee.example.net and led to hxxps://parcel-fee[.]example[.]net/pay?id=4471.
Two people opened it. The server 203.0.113.7 (also 2001:db8::7) belongs to login.parcel-fee.example.net as well.
Attached: invoice.pdf, SHA-256 e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855.
Our mail server had CVE-2014-0160 until 2026-12-30.

Questions: security@example.org, https://example.org/report#phishing`;

	let { takeFiles, accept }: Intake = $props();
	/** With the long list of domain endings, so it's not part of the page's first code. */
	const load = () => import('@tiffin/tools/lib/text-items');
	let finder = $state.raw<Awaited<ReturnType<typeof load>>>();
	let problem = $state<UiMessage>('');
	let text = $state('');
	let kinds = $state<Kind[]>(['Email addresses', uiLabel('Web links')]);
	let isSafe = $state(false);

	const items = $derived(finder?.itemsIn(text) ?? []);
	const countOf = (kind: Kind) => items.filter((item) => item.kind === kind).length;
	const list = $derived(items.filter((item) => kinds.includes(item.kind)));
	const result = $derived(
		list.map((item) => (isSafe ? finder!.safely(item) : item.text)).join('\n')
	);
	const duplicates = $derived(list.reduce((sum, { times }) => sum + times - 1, 0));

	async function read(value: string) {
		text = value;
		if (finder || !value) return;
		try {
			finder = await load();
			problem = '';
		} catch (e) {
			problem = loadError(e);
		}
	}
	onMount(() => loadAhead(load));
</script>

<Workspace>
	<section class="card panel" aria-label={tr('Collect items from notes')}>
		<div class="pair">
			<TextSource
				{takeFiles}
				{accept}
				label={tr('Your notes')}
				value={text}
				onvalue={read}
				maxBytes={LIMIT}
				limitInput
				example={SAMPLE}
				exampleLabel={uiLabel('Try a sample')}
				readLinks={(html: string) => textWithLinks(html, /^(?:tel|sms|cid|javascript):|^#/i)}
			/>
			<div class="fields">
				<fieldset>
					<legend>{tr('Include in the list')}</legend>
					<div class="kinds">
						{#each KINDS as kind (kind)}
							<label class="check" data-count={text && finder ? countOf(kind) : undefined}>
								<input type="checkbox" value={kind} bind:group={kinds} />{tr(kind)}
							</label>
						{/each}
					</div>
				</fieldset>
				<div>
					<label class="check">
						<input type="checkbox" bind:checked={isSafe} />
						{tr('Write addresses so that nobody opens them by accident')}
					</label>
					<p class="hint">
						<code dir="ltr" translate="no">{SAFE}</code> ·
						{tr('Addresses written like this are found, too.')}
					</p>
				</div>
				{#if problem}<p role="alert">{tr(problem)}</p>{/if}
				<TextResult label={tr('Unique items')} text={result} name="list.txt" />
				<p role="status">
					{#if !kinds.length}
						{tr('Choose at least one category.')}
					{:else}
						{tr(
							'Unique items: {count} · Duplicates removed: {duplicates}. Check the list before exporting.',
							{ count: list.length, duplicates }
						)}
					{/if}
				</p>
			</div>
		</div>
	</section>
</Workspace>

<style>
	fieldset {
		min-width: 0;
		border: 0;
		padding: 0;
		margin: 0;
	}
	legend {
		padding: 0;
		font-weight: 600;
		margin-bottom: var(--s-2);
	}
	.kinds {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 190px), 1fr));
		column-gap: var(--s-4);
	}
	.check[data-count]::after {
		content: attr(data-count);
		margin-inline-start: auto;
		color: var(--muted);
		font-weight: 400;
		font-variant-numeric: tabular-nums;
	}
</style>
