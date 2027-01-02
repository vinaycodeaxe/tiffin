<script lang="ts">
	import { plain } from '#lib/i18n/languages.js';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { uiLabel, type TFile } from '@tiffin/core';
	import {
		areaText,
		convertLand,
		editable,
		FIXED_UNITS,
		LAND_PLACES,
		landPlace,
		type LandSource
	} from '@tiffin/tools/lib/land';
	import { formatValue } from '@tiffin/tools/lib/units';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Desk from '../business/Desk.svelte';
	import Field from '../business/Field.svelte';
	import { evaluate } from '../data/desk';

	const SOURCES: Record<LandSource, string> = {
		common: uiLabel('Often quoted, but not official. It can differ by district or village.'),
		glossary: uiLabel('From the Government of India’s Glossary of Revenue Terms.'),
		tripura: uiLabel('From Tripura’s land records department.')
	};
	const states = [...new Set(LAND_PLACES.map((p) => p.state))];

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	let placeId = $state('up');
	let amount = $state('1');
	let from = $state('bigha');
	/** Square feet people changed, by unit. */
	let sizes = $state<Record<string, string>>({});

	const place = $derived(landPlace(placeId));
	const choices = $derived(LAND_PLACES.filter((p) => p.state === place.state));
	const own = $derived(editable(place));
	const units = $derived([...place.units, ...FIXED_UNITS]);
	const answer = $derived(evaluate(() => convertLand(place, amount, from, sizes)));
	/** People ask for acres. Someone starting from acres wants the local unit, or square feet. */
	const main = $derived(
		answer.result?.find((r) => r.id === (from === 'acre' ? (own[0]?.id ?? 'sqft') : 'acre'))
	);
	const start = $derived(answer.result?.find((r) => r.id === from));
	const where = $derived(tr(place.state) + (place.place ? ` · ${tr(place.place)}` : ''));

	function move(id: string) {
		placeId = id;
		sizes = {};
		if (!units.some((u) => u.id === from)) from = place.units[0]?.id ?? 'acre';
	}
	function reset() {
		amount = '1';
		from = 'bigha';
		move('up');
	}
	const summary = () =>
		[
			`${amount.trim()} ${tr(start!.label)} (${where})`,
			...answer
				.result!.filter((r) => r.id !== from)
				.map((r) => `= ${areaText(r.value)} ${tr(r.label)}`),
			'',
			...own.map((u) =>
				tr('Based on {size} sq ft to one {unit}.', {
					size: formatValue(answer.result!.find((r) => r.id === u.id)!.size),
					unit: tr(u.label)
				})
			),
			`${tr('This isn’t an official conversion.')} ${tr('Sizes change between districts and even villages. For a sale, loan or dispute, the land record decides.')}`
		].join('\n');
</script>

<Desk
	{takeFiles}
	heading={tr('Your land')}
	output={tr('In other units')}
	error={answer.error}
	onreset={reset}
>
	{#snippet fields()}
		<label>
			{tr('State or union territory')}
			<select
				class="input"
				value={place.state}
				onchange={(e) => move(LAND_PLACES.find((p) => p.state === e.currentTarget.value)!.id)}
			>
				{#each states as state (state)}<option value={state}>{tr(state)}</option>{/each}
			</select>
		</label>
		{#if choices.length > 1}
			<label>
				{tr('Size used there')}
				<select class="input" value={placeId} onchange={(e) => move(e.currentTarget.value)}>
					{#each choices as p (p.id)}<option value={p.id}>{tr(p.place)}</option>{/each}
				</select>
			</label>
		{/if}
		<div class="fields">
			<Field label={tr('Land area')} bind:value={amount} />
			<label>
				{tr('Unit')}
				<select class="input" bind:value={from}>
					{#each units as unit (unit.id)}<option value={unit.id}>{tr(unit.label)}</option>{/each}
				</select>
			</label>
		</div>
		{#if own.length}
			<fieldset>
				<legend>{tr('Check the size used')}</legend>
				<p class="hint muted">
					{tr('Change it if your land record or survey office gives another figure.')}
				</p>
				{#each own as unit (unit.id)}
					<div class="size">
						<Field
							label={tr('Square feet in one {unit}', { unit: tr(unit.label) })}
							bind:value={
								() => sizes[unit.id] ?? String(unit.sqft ?? ''), (v) => (sizes[unit.id] = v)
							}
						/>
						{#if unit.sqft !== undefined && sizes[unit.id] !== undefined && sizes[unit.id] !== String(unit.sqft)}
							<Button size="sm" variant="ghost" onclick={() => delete sizes[unit.id]}>
								{tr('Use {size} again', { size: formatValue(unit.sqft) })}
							</Button>
						{:else if unit.source}
							<p class="hint muted">{tr(SOURCES[unit.source])}</p>
						{/if}
					</div>
				{/each}
			</fieldset>
		{/if}
	{/snippet}
	{#if answer.result && main && start}
		<div role="status">
			<p class="answer">{areaText(main.value)} {tr(main.label)}</p>
			<p>{amount.trim()} {tr(start.label)} · {where}</p>
		</div>
		<p>
			<strong>{tr('This isn’t an official conversion.')}</strong>
			{tr(
				'Sizes change between districts and even villages. For a sale, loan or dispute, the land record decides.'
			)}
		</p>
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div class="scroll" role="region" aria-label={tr('Land units')} tabindex="0">
			<table>
				<thead>
					<tr>
						<th scope="col">{tr('Unit')}</th>
						<th scope="col" class="num">{tr('Your land')}</th>
						<th scope="col" class="num">{tr('One is, in sq ft')}</th>
					</tr>
				</thead>
				<tbody>
					{#each answer.result as row (row.id)}
						<tr class:total={row.id === from}>
							<th scope="row">{tr(row.label)}</th>
							<td class="num">{areaText(row.value)}</td>
							<td class="num">{areaText(row.size)}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
		<div class="actions no-print">
			<CopyButton text={() => plain(summary())} size="md" label={tr('Copy with the sizes used')} />
		</div>
	{/if}
</Desk>

<style>
	.size {
		display: grid;
		gap: var(--s-1);
		justify-items: start;
	}
	.size :global(label) {
		width: 100%;
	}
	tbody th {
		font-weight: inherit;
		overflow-wrap: normal;
	}
</style>
