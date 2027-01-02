<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import type { TFile } from '@tiffin/core';
	import {
		alphabetOf,
		decode,
		DIGITS,
		encode,
		ALPHABETS,
		MARKED,
		MORE_SIGNS,
		PROCEDURES,
		SIGNS,
		without,
		written,
		type Alphabet,
		type Signals
	} from '@tiffin/tools/lib/morse';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Workspace from '../publishing/Workspace.svelte';
	import MorseListen from './MorseListen.svelte';
	import MorsePlayer from './MorsePlayer.svelte';
	import MorseTap from './MorseTap.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();

	const names: { value: Alphabet; label: string }[] = [
		{ value: 'latin', label: 'Latin letters' },
		{ value: 'cyrillic', label: 'Cyrillic letters' },
		{ value: 'greek', label: 'Greek letters' },
		{ value: 'arabic', label: 'Arabic letters' },
		{ value: 'hebrew', label: 'Hebrew letters' },
		{ value: 'devanagari', label: 'Devanagari letters' }
	];
	const meanings: { signal: string; label: string }[] = [
		{ signal: '<KA>', label: 'A message begins' },
		{ signal: '<AS>', label: 'Wait' },
		{ signal: '<SN>', label: 'Understood' },
		{ signal: '<HH>', label: 'That was a mistake' },
		{ signal: '<SK>', label: 'End of the contact' },
		{ signal: '<SOS>', label: 'Emergency' }
	];
	const SAMPLE = 'SOS! Send tea to the lighthouse.';
	const LONGEST = 5000;

	let view = $state<'text' | 'sound' | 'tap'>('text');
	let alphabet = $state<Alphabet>('latin');
	let text = $state('');
	let code = $state('');
	let files = $state.raw<TFile[]>([]);
	/** Signals that aren't a letter in this alphabet. */
	let unknown = $state.raw<string[]>([]);

	onMount(() => {
		files = takeFiles();
		if (files.length) view = 'sound';
	});

	const words = $derived(encode(text));
	const missing = $derived(without(words));

	function typeText(value: string) {
		text = value;
		unknown = [];
		// Somebody who writes in Cyrillic wants Cyrillic back.
		alphabet = alphabetOf(value) ?? alphabet;
		code = written(encode(value));
	}
	function typeCode(value: string) {
		code = value;
		({ text, unknown } = decode(value, alphabet, text));
	}
	function choose(next: Alphabet) {
		alphabet = next;
		if (code) typeCode(code);
	}

	const tables = $derived<{ title: string; signals: Signals }[]>([
		{
			title: tr('Letters'),
			signals:
				alphabet === 'cyrillic'
					? [...ALPHABETS.cyrillic, ['И (укр.)', '-.--']]
					: ALPHABETS[alphabet]
		},
		{ title: tr('Digits from 0 to 9'), signals: DIGITS },
		{ title: tr('Punctuation and symbols'), signals: [...SIGNS, ...MORE_SIGNS] },
		...(alphabet === 'latin' ? [{ title: tr('Letters with marks'), signals: MARKED }] : [])
	]);
	const drawn = (signal: string) => signal.replaceAll('.', '•').replaceAll('-', '−');
	const quiet = {
		autocomplete: 'off',
		autocapitalize: 'off',
		autocorrect: 'off'
	} as const;
</script>

<Workspace>
	<div class="row between">
		<Segmented
			options={[
				{ value: 'text', label: 'Text and code' },
				{ value: 'sound', label: 'From a sound' },
				{ value: 'tap', label: 'Practise' }
			]}
			bind:value={view}
			label={tr('What to do')}
		/>
		<label class="alphabet">
			<span>{tr('Alphabet')}</span>
			<select class="input" bind:value={() => alphabet, choose}>
				{#each names as { value, label } (value)}<option {value}>{tr(label)}</option>{/each}
			</select>
		</label>
	</div>

	{#if view === 'text'}
		<section class="card panel">
			<div class="pair">
				<div class="side">
					<label>
						{tr('Text')}
						<textarea
							class="input"
							rows="4"
							dir="auto"
							maxlength={LONGEST}
							bind:value={() => text, typeText}></textarea>
					</label>
					<div class="row">
						<CopyButton {text} ariaLabel="{tr('Copy')}: {tr('Text')}" />
						<Button size="sm" icon="play" onclick={() => typeText(SAMPLE)}>
							{tr('Try a sample')}
						</Button>
						{#if text || code}
							<Button size="sm" variant="ghost" onclick={() => typeText('')}>{tr('Clear')}</Button>
						{/if}
					</div>
				</div>
				<div class="side">
					<label>
						{tr('Morse code')}
						<textarea
							class="input code"
							rows="4"
							dir="ltr"
							{...quiet}
							spellcheck="false"
							maxlength={LONGEST * 8}
							bind:value={() => code, typeCode}></textarea>
					</label>
					<div class="row">
						<CopyButton text={code} ariaLabel="{tr('Copy')}: {tr('Morse code')}" />
					</div>
				</div>
			</div>
			<div role="status">
				{#if missing.length || unknown.length}
					{#if missing.length}
						<p class="hint">
							{tr('This tool has no signal for:')}
							<bdi>{missing.join(' ')}</bdi>
						</p>
					{/if}
					{#if unknown.length}
						<p class="hint">
							{tr('No letter has this signal:')}
							<bdi dir="ltr">{unknown.join('   ')}</bdi>
						</p>
					{/if}
				{/if}
			</div>
		</section>
		<section class="card panel">
			<h2>{tr('Hear it and see it')}</h2>
			<MorsePlayer {words} />
		</section>
	{:else if view === 'sound'}
		<section class="card panel"><MorseListen {alphabet} {files} /></section>
	{:else}
		<section class="card panel"><MorseTap {alphabet} /></section>
	{/if}

	<section class="card panel">
		<details>
			<summary>{tr('All signals')}</summary>
			{#each tables as { title, signals } (title)}
				<h3>{title}</h3>
				<dl>
					{#each signals as [sign, signal] (sign)}
						<div>
							<dt>{sign}</dt>
							<dd dir="ltr">{drawn(signal)}</dd>
						</div>
					{/each}
				</dl>
			{/each}
			<h3>{tr('Signals for the sender')}</h3>
			<dl class="wide">
				{#each meanings as { signal, label } (signal)}
					<div>
						<dt dir="ltr">{signal}</dt>
						<dd dir="ltr">{drawn(PROCEDURES.find(([sign]) => sign === signal)![1])}</dd>
						<dd class="meaning">{tr(label)}</dd>
					</div>
				{/each}
			</dl>
			<p class="hint">
				{alphabet === 'devanagari'
					? tr(
							'This is the code of the Indian telegraph service for Hindi and Marathi, as A. R. Kelkar printed it in 1967.'
						)
					: tr(
							'The Latin letters without marks, É, the digits and most signs are in the international recommendation ITU-R M.1677-1. The others are in use, but aren’t part of it.'
						)}
			</p>
		</details>
	</section>
</Workspace>

<style>
	.between .alphabet {
		display: flex;
		align-items: center;
		gap: var(--s-2);
	}
	.alphabet select {
		width: auto;
	}
	.side {
		display: grid;
		gap: var(--s-3);
		grid-template-columns: minmax(0, 1fr);
	}
	.code {
		font-family: var(--font-mono);
		letter-spacing: 0.06em;
	}
	[role='status']:empty {
		display: none;
	}
	summary {
		min-height: 32px;
		font-weight: 650;
		cursor: pointer;
	}
	h3 {
		margin: var(--s-4) 0 var(--s-2);
		font-size: var(--fs-16);
	}
	dl {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(112px, 1fr));
		gap: var(--s-1);
		margin: 0;
	}
	dl.wide {
		grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
	}
	dl > div {
		display: flex;
		gap: var(--s-3);
		align-items: baseline;
		padding: 6px 10px;
		border-radius: var(--r-input);
		background: var(--tile);
	}
	dt {
		min-width: 1.6em;
		font-weight: 650;
		white-space: nowrap;
	}
	dd {
		margin: 0;
		font: 600 var(--fs-14) var(--font-mono);
		white-space: nowrap;
	}
	dl + p {
		margin-top: var(--s-4);
	}
	dd.meaning {
		font: inherit;
		font-size: var(--fs-14);
		color: var(--muted);
		white-space: normal;
	}
</style>
