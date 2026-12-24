<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { messageDetail, ToolError, type TFile, type UiMessage } from '@tiffin/core';
	import { onDestroy } from 'svelte';
	import { compareDates, MONTHS, today } from '@tiffin/tools/lib/dates';
	import {
		MAX_RECEIPTS,
		PAYMENT_METHODS,
		receiptText,
		rentReceipts,
		type RentDetails
	} from '@tiffin/tools/lib/rent-receipt';
	import { makeFile, u8Part } from '@tiffin/tools/lib/util';
	import { assetUrl } from '#lib/paths.js';
	import Button from '#lib/ui/Button.svelte';
	import Desk from '../business/Desk.svelte';
	import Field from '../business/Field.svelte';
	import { evaluate } from '../data/desk';
	import { studioDownloads } from '../downloads';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	const now = today();
	const years = Array.from({ length: 9 }, (_, i) => now.y - 7 + i);

	/** From April, when India's financial year starts, to this month. */
	const blank = (): RentDetails => ({
		tenant: '',
		landlord: '',
		address: '',
		rent: '',
		pan: '',
		method: PAYMENT_METHODS[0]!,
		day: '1',
		fromYear: now.m >= 4 ? now.y : now.y - 1,
		fromMonth: 4,
		toYear: now.y,
		toMonth: now.m,
		stamp: false
	});
	let details = $state(blank());
	const sheet = $derived(evaluate(() => rentReceipts(details)));
	const ahead = $derived(!!sheet.result && compareDates(sheet.result.until, now) > 0);

	const downloads = studioDownloads();
	let saving = $state(false);
	let failed = $state<UiMessage>('');
	let disposed = false;
	onDestroy(() => (disposed = true));

	function reset() {
		details = blank();
		failed = '';
		downloads.reset();
	}

	function example() {
		details = {
			...blank(),
			tenant: 'Asha Verma',
			landlord: 'R. Mehta',
			address: 'Flat 4, Example Apartments, Station Road, Pune 411001',
			rent: '15000',
			method: 'UPI',
			day: '5'
		};
	}

	async function save() {
		const current = sheet.result;
		if (!current) return;
		saving = true;
		failed = '';
		try {
			const { rentReceiptPdf } = await import('@tiffin/tools/lib/rent-receipt-pdf');
			const bytes = await rentReceiptPdf(current, { assetUrl });
			if (disposed) return;
			if (current !== sheet.result) {
				failed = 'Details changed while creating the PDF. Review the preview and download again.';
				return;
			}
			downloads.save(makeFile('rent-receipts.pdf', 'application/pdf', u8Part(bytes)));
		} catch (e) {
			if (!disposed)
				failed =
					e instanceof ToolError
						? messageDetail(e)
						: 'Could not create the PDF. Try again or use Print.';
		} finally {
			if (!disposed) saving = false;
		}
	}
</script>

{#snippet monthYear(label: string, month: 'fromMonth' | 'toMonth', year: 'fromYear' | 'toYear')}
	<fieldset>
		<legend>{label}</legend>
		<div class="month">
			<label>
				{tr('Month')}
				<select class="input" bind:value={details[month]}>
					{#each MONTHS as name, i (name)}<option value={i + 1}>{tr(name)}</option>{/each}
				</select>
			</label>
			<label>
				{tr('Year')}
				<select class="input" bind:value={details[year]}>
					{#each years as y (y)}<option value={y}>{y}</option>{/each}
				</select>
			</label>
		</div>
	</fieldset>
{/snippet}

<Desk
	{takeFiles}
	heading={tr('Rent details')}
	output={tr('Receipts')}
	error={sheet.error}
	onreset={reset}
>
	{#snippet fields()}
		<div class="actions">
			<Button icon="sparkles" size="sm" onclick={example}>{tr('Try a sample')}</Button>
		</div>
		<Field label={tr('Tenant’s name')} kind="text" limit={80} bind:value={details.tenant} />
		<Field label={tr('Landlord’s name')} kind="text" limit={80} bind:value={details.landlord} />
		<Field
			label={tr('Address of the rented home')}
			kind="notes"
			limit={200}
			bind:value={details.address}
		/>
		<Field label={tr('Monthly rent (₹)')} bind:value={details.rent} />
		{@render monthYear(tr('First month'), 'fromMonth', 'fromYear')}
		{@render monthYear(tr('Last month'), 'toMonth', 'toYear')}
		<div class="fields">
			<label>
				{tr('Paid by')}
				<select class="input" bind:value={details.method}>
					{#each PAYMENT_METHODS as method (method)}
						<option value={method}>{tr(method)}</option>
					{/each}
				</select>
			</label>
			<Field label={tr('Day of the month paid')} kind="numeric" bind:value={details.day} />
		</div>
		<Field
			label={tr('Landlord’s PAN (optional)')}
			kind="text"
			limit={12}
			placeholder={tr('e.g. {example}', { example: 'ABCDE1234F' })}
			bind:value={details.pan}
		/>
		<label class="check">
			<input type="checkbox" bind:checked={details.stamp} />
			{tr('Leave space for a revenue stamp')}
		</label>
		<p class="hint muted">
			{tr('Add a PAN or a stamp space only if you were asked for one. Up to {count} months.', {
				count: MAX_RECEIPTS
			})}
		</p>
	{/snippet}
	{#if sheet.result}
		{@const s = sheet.result}
		<div role="status" class="no-print">
			<p class="answer">
				{tr(s.receipts.length === 1 ? '{count} receipt' : '{count} receipts', {
					count: s.receipts.length
				})}
			</p>
			<p>{tr('₹{total} in total.', { total: s.total })}</p>
		</div>
		{#if ahead}
			<p class="note no-print">
				{tr(
					'Some of these payment dates are still to come. Make a receipt only after the rent is paid.'
				)}
			</p>
		{/if}
		<div class="actions no-print">
			<Button variant="primary" icon="download" busy={saving} disabled={saving} onclick={save}>
				{tr('Download {format}', { format: 'PDF' })}
			</Button>
			{#if failed}<p role="alert">{tr(failed)}</p>{/if}
		</div>
		<!-- The screen shows the first receipt. Printing the page prints them all. -->
		{#each s.receipts as receipt (receipt.number)}
			{@const slip = receiptText(s, receipt)}
			<article class="slip" class:later={receipt.number > 1} lang="en" dir="ltr">
				<header>
					<strong>{slip.heading}</strong>
					<span>{slip.number}</span>
					<span>{slip.date}</span>
				</header>
				<dl>
					{#each slip.lines as [name, value, bold] (name)}
						<div>
							<dt>{name}</dt>
							<dd class:bold>{value}</dd>
						</div>
					{/each}
				</dl>
				<footer>
					<span class="sign">{slip.signature}</span>
					{#if slip.stamp}<span class="stamp">{slip.stamp}</span>{/if}
				</footer>
			</article>
		{/each}
		<p class="hint muted no-print">
			{tr('Make receipts only for rent that was actually paid. This is not tax advice.')}
			{tr('Receipts are written in English.')}
		</p>
	{/if}
</Desk>

<style>
	.month {
		display: grid;
		grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
		gap: var(--s-2);
	}
	:global(.pane) label.check {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		min-height: 44px;
		cursor: pointer;
	}
	.check input {
		flex: none;
		width: 24px;
		height: 24px;
		accent-color: var(--primary);
	}
	.note {
		padding: var(--s-3);
		border-radius: var(--r-input);
		background: var(--tile);
		font-size: var(--fs-14);
	}
	.slip {
		border: 1px solid var(--line-strong);
		border-radius: var(--r-input);
		padding: var(--s-4);
	}
	.slip header {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-1) var(--s-3);
		align-items: baseline;
		padding-bottom: var(--s-2);
		font-size: var(--fs-14);
	}
	.slip header strong {
		flex: 1 1 100%;
		font-size: var(--fs-20);
	}
	.slip header span:last-child {
		margin-inline-start: auto;
	}
	.slip dl {
		display: grid;
		gap: var(--s-2);
		margin: 0;
		padding-top: var(--s-3);
		border-top: 1px solid var(--line-strong);
	}
	.slip dl div {
		display: grid;
		grid-template-columns: 6.5rem minmax(0, 1fr);
		align-items: baseline;
		gap: var(--s-2);
	}
	.slip dl dd {
		font-weight: 400;
	}
	.slip dl dd.bold {
		font-weight: 650;
	}
	.slip footer {
		display: flex;
		justify-content: flex-end;
		align-items: flex-end;
		gap: var(--s-3);
		margin-top: var(--s-5);
		font-size: var(--fs-12);
		color: var(--muted);
	}
	.sign {
		flex: 0 1 190px;
		padding-top: var(--s-1);
		border-top: 1px solid var(--text);
		text-align: end;
	}
	.stamp {
		display: grid;
		place-items: center;
		width: 72px;
		height: 82px;
		border: 1px dashed var(--line-strong);
		text-align: center;
	}
	@media screen {
		.later {
			display: none;
		}
	}
	/* Three to an A4 page, as in the PDF. */
	@media print {
		.slip {
			break-inside: avoid;
			margin-bottom: 8pt;
			padding: 8pt 10pt;
			line-height: 1.25;
		}
		.slip header strong {
			flex: 1 1 auto;
			font-size: 13pt;
		}
		.slip header span {
			margin: 0;
			font-size: 9pt;
		}
		.slip dl {
			gap: 2pt;
			padding-top: 5pt;
		}
		.slip dl dt {
			font-size: 9pt;
		}
		.slip dl dd {
			font-size: 10pt;
		}
		.slip footer {
			margin-top: 6pt;
		}
		:global(.page:has(.slip) > .head),
		:global(.result:has(.slip) > h2) {
			display: none;
		}
	}
</style>
