<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { uiLabel, type TFile } from '@tiffin/core';

	import { comparePacks, MAX_PACKS, PACK_UNITS, type Pack } from '@tiffin/tools/lib/trade';
	import { formatValue } from '@tiffin/tools/lib/units';
	import { currency } from '@tiffin/tools/lib/invoice';
	import { evaluate } from '../data/desk';
	import Desk from './Desk.svelte';
	import Field from './Field.svelte';
	import Rows from './Rows.svelte';
	import Table from './Table.svelte';
	import { figures } from './figures';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	const blank = (unit = 'g'): Pack => ({ unit, size: '', price: '', discount: '0', extra: '0' });
	let packs = $state([blank(), blank()]);
	let code = $state('INR');
	const fmt = $derived(figures(code));
	const comparison = $derived(evaluate(() => comparePacks(code, packs)));
</script>

<Desk
	{takeFiles}
	heading={tr('Compare packs')}
	output={tr('Unit prices')}
	bind:code
	error={comparison.error}
	onreset={() => (packs = [blank(), blank()])}
>
	{#snippet fields()}
		<p class="hint">
			{tr(
				"Use the total size and price of each pack. Enter 0 for any discount that doesn't apply."
			)}
		</p>
		<Rows
			bind:items={packs}
			label={tr('Pack')}
			min={2}
			max={MAX_PACKS}
			create={() => blank(packs.at(-1)?.unit)}
		>
			{#snippet children(pack: Pack)}
				<div class="fields">
					<Field label={tr('Pack size')} bind:value={pack.size} />
					<label>
						{tr('Unit')}
						<select class="input" bind:value={pack.unit}>
							{#each PACK_UNITS as unit (unit.id)}
								<option value={unit.id}>{tr(unit.label)} ({unit.symbol})</option>
							{/each}
						</select>
					</label>
				</div>
				<Field label={tr('Pack price')} bind:value={pack.price} />
				<div class="fields">
					<Field label={tr('First discount (%)')} bind:value={pack.discount} />
					<Field label={tr('Extra discount (%)')} bind:value={pack.extra} />
				</div>
			{/snippet}
		</Rows>
	{/snippet}
	{#if comparison.result}
		{@const { base, rows } = comparison.result}
		{@const winners = rows.filter((row) => row.best)}
		<p class="answer" role="status">
			{winners.length > 1 ? tr('Tied for best value') : tr('Best value')}: {winners
				.map((row) => tr('Pack {index}', { index: rows.indexOf(row) + 1 }))
				.join(', ')}
		</p>
		<Table
			{code}
			label={tr('Discounted packs')}
			columns={[
				'Pack',
				'Size',
				uiLabel('You save'),
				uiLabel('You pay'),
				tr('Per {base}', { base })
			]}
			rows={rows.map((row, i) => [
				tr('Pack {index}', { index: i + 1 }),
				`${packs[i]!.size} ${packs[i]!.unit}`,
				row.saving,
				row.net,
				row.perUnit > 0 && row.perUnit < 1
					? formatValue(row.perUnit / fmt.scale, currency(code).locale)
					: row.perUnit
			])}
		/>
		<p class="hint muted">
			{tr(
				'The extra discount applies to the reduced price. Each pack total is rounded once, then compared per {base} before display rounding.',
				{ base }
			)}
		</p>
	{/if}
</Desk>
