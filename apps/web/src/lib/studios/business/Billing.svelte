<script lang="ts">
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
	heading={mode === 'hourly' ? 'Bill for time' : 'Adjust an invoice'}
	output={mode === 'hourly' ? 'Hourly invoice' : 'Credit note'}
	error={result.error}
	onreset={reset}
>
	{#snippet fields()}
		{#if mode === 'credit'}
			<p class="hint">
				Enter an original invoice below. This note does not change a saved invoice, issue a refund
				or recalculate tax.
			</p>
			{#if source}
				<Button onclick={useSource}>Use open invoice</Button>
				<p class="hint muted">
					Copies the parties, currency, number, date and total from the open standard invoice. Check
					previous credits separately.
				</p>
			{/if}
		{/if}
		<Parties
			bind:header
			reference={mode === 'hourly' ? 'Invoice number' : 'Credit note number'}
			from="Business"
			to="Customer"
		/>
		{#if mode === 'hourly'}
			<p class="hint">
				Enter hours and minutes separately. Each charge uses exact minutes and rounds once. No tax
				or other charges are added.
			</p>
			<Rows bind:items={entries} label="Time entry" max={MAX_LINES} create={entry}>
				{#snippet children(line: TimeEntry)}
					<Field label="Work date" kind="date" bind:value={line.date} />
					<Field label="Work description" kind="text" limit={160} bind:value={line.description} />
					<div class="fields">
						<Field label="Hours" kind="numeric" bind:value={line.hours} />
						<Field label="Minutes" kind="numeric" bind:value={line.minutes} />
					</div>
					<Field label="Hourly rate" bind:value={line.rate} />
				{/snippet}
			</Rows>
			<Field label="Payment terms (optional)" kind="notes" limit={500} bind:value={terms} />
		{:else}
			<fieldset>
				<legend>Original invoice</legend>
				<Field
					label="Original invoice number"
					kind="text"
					limit={80}
					bind:value={original.number}
				/>
				<Field label="Original invoice date" kind="date" bind:value={original.date} />
				<Field label="Original invoice total" bind:value={original.total} />
				<Field label="Previous credits" bind:value={original.previous} />
			</fieldset>
			<p class="hint">
				Enter positive reductions inclusive of any tax, not payments. The adjusted invoice value is
				before payments.
			</p>
			<Rows bind:items={credits} label="Credit" max={MAX_LINES} create={adjustment}>
				{#snippet children(line: CreditLine)}
					<Field label="Reason for adjustment" kind="text" limit={160} bind:value={line.reason} />
					<Field label="Credit amount" bind:value={line.amount} />
				{/snippet}
			</Rows>
		{/if}
	{/snippet}
	{#if result.result}<DocumentPreview sheet={result.result} />{/if}
</Desk>
