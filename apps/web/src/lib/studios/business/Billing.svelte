<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import {
		MAX_LINES,
		creditNote,
		hourlyInvoice,
		type CreditLine,
		type TimeEntry
	} from '@tiffin/tools/lib/business-docs';
	import { today, toISODate } from '@tiffin/tools/lib/dates';
	import Button from '#lib/ui/Button.svelte';
	import { evaluate } from '../data/desk';
	import Desk from './Desk.svelte';
	import DocumentPreview from './DocumentPreview.svelte';
	import Field from './Field.svelte';
	import Parties from './Parties.svelte';
	import Rows from './Rows.svelte';

	let {
		mode,
		source
	}: {
		mode: 'hourly' | 'credit';
		source: {
			number: string;
			date: string;
			code: string;
			total: string;
			from: string;
			to: string;
		} | null;
	} = $props();
	const blank = () => ({ reference: '', date: toISODate(today()), from: '', to: '' });
	const entry = (): TimeEntry => ({
		date: toISODate(today()),
		description: '',
		hours: '0',
		minutes: '0',
		rate: ''
	});
	const invoice = () => ({ number: '', date: '', total: '', previous: '0' });
	const adjustment = () => ({ reason: '', amount: '' });
	let header = $state(blank());
	let code = $state('INR');
	let entries = $state([entry()]);
	let terms = $state('');
	let original = $state(invoice());
	let credits = $state([adjustment()]);
	const result = $derived(
		evaluate(() =>
			mode === 'hourly'
				? hourlyInvoice(code, header, entries, terms)
				: creditNote(code, header, original, credits)
		)
	);

	function useSource() {
		if (!source) return;
		header.from = source.from;
		header.to = source.to;
		code = source.code;
		original = { number: source.number, date: source.date, total: source.total, previous: '0' };
	}

	function reset() {
		header = blank();
		entries = [entry()];
		terms = '';
		original = invoice();
		credits = [adjustment()];
	}
</script>

<Desk
	bind:code
	heading={mode === 'hourly' ? tr('Bill for time') : tr('Adjust an invoice')}
	output={mode === 'hourly' ? tr('Hourly invoice') : tr('Credit note')}
	error={result.error}
	onreset={reset}
>
	{#snippet fields()}
		{#if mode === 'credit'}
			<p class="hint">
				{tr(
					'Enter an original invoice below. This note does not change a saved invoice, issue a refund or recalculate tax.'
				)}
			</p>
			{#if source}
				<Button onclick={useSource}>{tr('Use open invoice')}</Button>
				<p class="hint muted">
					{tr(
						'Copies the parties, currency, number, date and total from the open standard invoice. Check previous credits separately.'
					)}
				</p>
			{/if}
		{/if}
		<Parties
			bind:header
			reference={mode === 'hourly' ? tr('Invoice number') : tr('Credit note number')}
			from={tr('Business')}
			to={tr('Customer')}
		/>
		{#if mode === 'hourly'}
			<p class="hint">
				{tr(
					'Enter hours and minutes separately. Each charge uses exact minutes and rounds once. No tax or other charges are added.'
				)}
			</p>
			<Rows bind:items={entries} label={tr('Time entry')} max={MAX_LINES} create={entry}>
				{#snippet children(line: TimeEntry)}
					<Field label={tr('Work date')} kind="date" bind:value={line.date} />
					<Field
						label={tr('Work description')}
						kind="text"
						limit={160}
						bind:value={line.description}
					/>
					<div class="fields">
						<Field label={tr('Hours')} kind="numeric" bind:value={line.hours} />
						<Field label={tr('Minutes')} kind="numeric" bind:value={line.minutes} />
					</div>
					<Field label={tr('Hourly rate')} bind:value={line.rate} />
				{/snippet}
			</Rows>
			<Field label={tr('Payment terms (optional)')} kind="notes" limit={500} bind:value={terms} />
		{:else}
			<fieldset>
				<legend>{tr('Original invoice')}</legend>
				<Field
					label={tr('Original invoice number')}
					kind="text"
					limit={80}
					bind:value={original.number}
				/>
				<Field label={tr('Original invoice date')} kind="date" bind:value={original.date} />
				<Field label={tr('Original invoice total')} bind:value={original.total} />
				<Field label={tr('Previous credits')} bind:value={original.previous} />
			</fieldset>
			<p class="hint">
				{tr(
					'Enter positive reductions inclusive of any tax, not payments. The adjusted invoice value is before payments.'
				)}
			</p>
			<Rows bind:items={credits} label={tr('Credit')} max={MAX_LINES} create={adjustment}>
				{#snippet children(line: CreditLine)}
					<Field
						label={tr('Reason for adjustment')}
						kind="text"
						limit={160}
						bind:value={line.reason}
					/>
					<Field label={tr('Credit amount')} bind:value={line.amount} />
				{/snippet}
			</Rows>
		{/if}
	{/snippet}
	{#if result.result}<DocumentPreview sheet={result.result} />{/if}
</Desk>
