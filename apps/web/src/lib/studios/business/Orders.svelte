<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { TFile } from '@tiffin/core';
	import {
		MAX_LINES,
		packingList,
		purchaseOrder,
		type PackingLine,
		type PurchaseLine
	} from '@tiffin/tools/lib/business-docs';
	import { today, toISODate } from '@tiffin/tools/lib/dates';
	import { evaluate } from '../data/desk';
	import Desk from './Desk.svelte';
	import DocumentPreview from './DocumentPreview.svelte';
	import Field from './Field.svelte';
	import Parties from './Parties.svelte';
	import Rows from './Rows.svelte';

	let { mode, takeFiles }: { mode: 'packing' | 'purchase'; takeFiles: () => TFile[] } = $props();
	const blank = () => ({ reference: '', date: toISODate(today()), from: '', to: '' });
	const item = () => ({ description: '', quantity: '1', unit: 'pcs' });
	const packingLine = (): PackingLine => ({ ...item(), parcel: '', packed: false });
	const purchaseLine = (): PurchaseLine => ({ ...item(), price: '' });
	const shipping = () => ({ address: '', requested: '', terms: '', freight: '0', tax: '0' });
	let code = $state('INR');
	let header = $state(blank());
	let shipment = $state([packingLine()]);
	let notes = $state('');
	let order = $state([purchaseLine()]);
	let delivery = $state(shipping());
	const packing = $derived(evaluate(() => packingList(header, shipment, notes)));
	const purchase = $derived(evaluate(() => purchaseOrder(code, header, order, delivery)));

	function reset() {
		header = blank();
		shipment = [packingLine()];
		notes = '';
		order = [purchaseLine()];
		delivery = shipping();
	}
</script>

{#snippet stock(line: PackingLine | PurchaseLine)}
	<Field
		label={tr('Item description or SKU')}
		kind="text"
		limit={160}
		bind:value={line.description}
	/>
	<div class="fields">
		<Field label={tr('Quantity')} bind:value={line.quantity} />
		<Field label={tr('Unit')} kind="text" limit={16} bind:value={line.unit} />
	</div>
{/snippet}

{#if mode === 'packing'}
	<Desk
		{takeFiles}
		heading={tr('Shipment')}
		output={tr('Packing list')}
		error={packing.error}
		onreset={reset}
	>
		{#snippet fields()}
			<Parties
				bind:header
				reference={tr('Shipment reference')}
				from={tr('Sender')}
				to={tr('Ship to')}
			/>
			<p class="hint">
				{tr(
					'Use up to three decimal places for quantities. Leave the boxes empty for a paper checklist or tick them as you pack.'
				)}
			</p>
			<Rows bind:items={shipment} label={tr('Item')} max={MAX_LINES} create={packingLine}>
				{#snippet children(line: PackingLine)}
					{@render stock(line)}
					<Field label={tr('Parcel (optional)')} kind="text" limit={24} bind:value={line.parcel} />
					<label class="check">
						<input type="checkbox" bind:checked={line.packed} />
						{tr('Packed')}
					</label>
				{/snippet}
			</Rows>
			<Field label={tr('Packing notes (optional)')} kind="notes" limit={500} bind:value={notes} />
		{/snippet}
		{#if packing.result}<DocumentPreview sheet={packing.result} />{/if}
	</Desk>
{:else}
	<Desk
		{takeFiles}
		bind:code
		heading={tr('Purchase request')}
		output={tr('Purchase order')}
		error={purchase.error}
		onreset={reset}
	>
		{#snippet fields()}
			<Parties
				bind:header
				reference={tr('Purchase order number')}
				from={tr('Buyer')}
				to={tr('Supplier')}
			/>
			<Field label={tr('Deliver to')} kind="notes" limit={300} bind:value={delivery.address} />
			<Field label={tr('Requested delivery date')} kind="date" bind:value={delivery.requested} />
			<p class="hint">
				{tr(
					'Use up to three decimal places for quantities. Line amounts round once before they are added.'
				)}
			</p>
			<Rows bind:items={order} label={tr('Item')} max={MAX_LINES} create={purchaseLine}>
				{#snippet children(line: PurchaseLine)}
					{@render stock(line)}
					<Field label={tr('Unit price')} bind:value={line.price} />
				{/snippet}
			</Rows>
			<div class="fields">
				<Field label={tr('Freight')} bind:value={delivery.freight} />
				<Field label={tr('Tax amount')} bind:value={delivery.tax} />
			</div>
			<Field
				label={tr('Order terms')}
				kind="notes"
				limit={500}
				placeholder={tr('Payment terms, delivery instructions…')}
				bind:value={delivery.terms}
			/>
			<p class="hint muted">
				{tr(
					'This is a purchase request, not an invoice. Download or print a copy to send to the supplier yourself.'
				)}
			</p>
		{/snippet}
		{#if purchase.result}<DocumentPreview sheet={purchase.result} />{/if}
	</Desk>
{/if}

<style>
	:global(fieldset) label.check {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		min-height: 44px;
		cursor: pointer;
	}
	.check input {
		width: 24px;
		height: 24px;
		accent-color: var(--primary);
	}
</style>
