<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { ToolError, type TFile } from '@tiffin/core';
	import { csvField } from '@tiffin/tools/lib/money';
	import {
		MONEY,
		numberLines,
		type Grouping,
		type LetterCase,
		type WordLanguage,
		type WordOptions,
		type WordStyle
	} from '@tiffin/tools/lib/number-words';
	import { makeFile } from '@tiffin/tools/lib/util';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Desk from '../business/Desk.svelte';
	import { evaluate } from '../data/desk';
	import PrivateDownload from '../PrivateDownload.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	let text = $state('');
	let language = $state<WordLanguage>('en');
	let grouping = $state<Grouping>('indian');
	let style = $state<WordStyle>('number');
	let currency = $state<WordOptions['currency']>('INR');
	let letters = $state<LetterCase>('title');
	const currencies = Object.entries(MONEY) as [WordOptions['currency'], { label: string }][];

	const result = $derived(
		evaluate(() => {
			const lines = numberLines(text, { language, grouping, style, currency, letters });
			if (!lines.length) throw new ToolError('Enter at least one number.');
			return lines;
		})
	);
	const good = $derived((result.result ?? []).flatMap((line) => ('words' in line ? [line] : [])));

	function reset() {
		text = '';
		language = 'en';
		grouping = 'indian';
		style = 'number';
		currency = 'INR';
		letters = 'title';
	}

	function csv() {
		const rows = good.map((line) => [line.digits, line.words].map(csvField).join(','));
		// Spreadsheet apps need the mark at the start to read Devanagari.
		return makeFile(
			'numbers-in-words.csv',
			'text/csv',
			`\ufeff${['Number,Words', ...rows].join('\r\n')}\r\n`
		);
	}
</script>

<Desk
	{takeFiles}
	heading={tr('Numbers')}
	output={tr('Numbers in words')}
	error={result.error}
	onreset={reset}
>
	{#snippet fields()}
		<label>
			{tr('Numbers, one on each line')}
			<textarea
				dir="ltr"
				class="input"
				rows="4"
				maxlength="40000"
				autocomplete="off"
				spellcheck="false"
				placeholder={tr('e.g. 1,25,000 or 1250.75')}
				bind:value={text}></textarea>
		</label>
		<div class="actions">
			<Button
				icon="sparkles"
				size="sm"
				onclick={() => (text = '1,25,000\n4,56,789.50\n12,00,00,000')}
			>
				{tr('Try a sample')}
			</Button>
		</div>
		<div>
			<Segmented
				label={tr('Language of the words')}
				bind:value={language}
				options={[
					{ value: 'en', label: 'English' },
					{ value: 'hi', label: 'हिन्दी' }
				]}
			/>
		</div>
		<div>
			<Segmented
				label={tr('Number system')}
				bind:value={grouping}
				options={[
					{ value: 'indian', label: 'Lakh and crore' },
					{ value: 'international', label: 'Million and billion' }
				]}
			/>
		</div>
		<label>
			{tr('Wording')}
			<select class="input" bind:value={style}>
				<option value="number">{tr('Plain number')}</option>
				<option value="currency">{tr('Amount of money')}</option>
				<option value="cheque">{tr('Cheque line, ending in “only”')}</option>
			</select>
		</label>
		{#if style !== 'number'}
			<label>
				{tr('Currency')}
				<select class="input" bind:value={currency}>
					{#each currencies as [code, { label }] (code)}<option value={code}>{label}</option>{/each}
				</select>
			</label>
		{/if}
		{#if language === 'en'}
			<label>
				{tr('Capital letters')}
				<select class="input" bind:value={letters}>
					<option value="title">{tr('Capitals at the start of each word')}</option>
					<option value="sentence">{tr('One capital at the start')}</option>
					<option value="upper">{tr('All capitals')}</option>
				</select>
			</label>
		{/if}
	{/snippet}
	{#if result.result}
		{@const lines = result.result}
		{#if lines.length === 1}
			{@const line = lines[0]!}
			{#if !('words' in line)}
				<p role="alert">{tr(line.error)}</p>
			{:else}
				<div role="status">
					<p class="muted mono">{line.digits}</p>
					<p class="words" lang={language}>{line.words}</p>
				</div>
				<div class="actions no-print">
					<CopyButton size="md" text={line.words} label={tr('Copy words')} />
				</div>
			{/if}
		{:else}
			<p role="status">
				{good.length === lines.length
					? tr('{count} numbers written out.', { count: lines.length })
					: tr('{good} of {count} numbers written out. Check the lines marked below.', {
							good: good.length,
							count: lines.length
						})}
			</p>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div class="scroll" role="region" aria-label={tr('Numbers in words')} tabindex="0">
				<table>
					<thead>
						<tr>
							<th scope="col">{tr('Number')}</th>
							<th scope="col">{tr('In words')}</th>
						</tr>
					</thead>
					<tbody>
						{#each lines as line, i (i)}
							<tr>
								<th scope="row" class="mono">{'words' in line ? line.digits : line.input}</th>
								{#if 'words' in line}
									<td lang={language}>{line.words}</td>
								{:else}
									<td class="bad">{tr(line.error)}</td>
								{/if}
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			{#if good.length}
				<div class="actions no-print">
					<CopyButton
						size="md"
						text={() => good.map((line) => line.words).join('\n')}
						label={tr('Copy all words')}
					/>
					{#key good}<PrivateDownload file={csv()} label={tr('Download CSV')} />{/key}
				</div>
			{/if}
		{/if}
		<p class="hint muted">
			{tr('Up to 18 digits before the decimal point and 500 numbers at a time.')}
			{#if style === 'cheque'}
				{tr('Check the wording your bank accepts before you write it.')}
			{/if}
		</p>
	{/if}
</Desk>

<style>
	.words {
		font-size: clamp(var(--fs-20), 3vw, var(--fs-24));
		font-weight: 650;
		line-height: 1.4;
	}
	th.mono {
		white-space: nowrap;
		font-weight: 600;
	}
	.bad {
		color: var(--danger);
	}
</style>
