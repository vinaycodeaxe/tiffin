<script lang="ts">
	import { plain } from '#lib/i18n/languages.js';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { TFile } from '@tiffin/core';
	import {
		coveredArea,
		MAX_SURFACES,
		paintPlan,
		shown,
		tilePlan,
		type LengthUnit,
		type Rectangle,
		type TileInput
	} from '@tiffin/tools/lib/covering';
	import { CURRENCIES, currency } from '@tiffin/tools/lib/invoice';
	import { fraction, multiply, rounded, type Rational } from '@tiffin/tools/lib/rational';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Desk from '../business/Desk.svelte';
	import Field from '../business/Field.svelte';
	import { figures } from '../business/figures';
	import Rows from '../business/Rows.svelte';
	import { evaluate } from '../data/desk';

	type Volume = 'litre' | 'gallon';
	/** Middle of the range most wall paints print on the can, per coat. */
	const COVERAGE: Record<LengthUnit, Record<Volume, string>> = {
		m: { litre: '10', gallon: '37' },
		ft: { litre: '110', gallon: '400' }
	};
	const blank = (): Rectangle => ({ width: '', height: '', count: '1' });

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	let job = $state<'paint' | 'tiles'>('paint');
	let unit = $state<LengthUnit>('ft');
	let volume = $state<Volume>('litre');
	let surfaces = $state([blank()]);
	let openings = $state<Rectangle[]>([]);
	/** What people typed. Until then, coverage follows the chosen units. */
	let ownCoverage = $state<string>();
	let paint = $state({ coats: '2', extra: '10', can: '4', price: '' });
	let tile = $state<TileInput>({
		width: '60',
		height: '60',
		unit: 'cm',
		extra: '10',
		perBox: '4',
		price: ''
	});
	let code = $state('INR');

	const coverage = $derived(ownCoverage ?? COVERAGE[unit][volume]);
	const plan = $derived(
		evaluate(() => {
			const areas = coveredArea(surfaces, openings);
			return {
				areas,
				paint: job === 'paint' ? paintPlan(areas, { ...paint, coverage }) : null,
				tiles: job === 'tiles' ? tilePlan(areas, unit, tile) : null
			};
		})
	);
	const area = (value: Rational) => `${shown(value)} ${unit === 'm' ? 'm²' : tr('sq ft')}`;
	const liquid = (value: Rational) => `${shown(value)} ${volume === 'litre' ? 'L' : 'US gal'}`;
	const cost = (value: Rational) => {
		const { amount, scale } = figures(code);
		return `${currency(code).symbol}${amount(Number(rounded(multiply(value, fraction(BigInt(scale))))))}`;
	};

	interface Line {
		name: string;
		value: string;
	}
	const answer = $derived.by((): { main: string; lines: Line[] } | null => {
		if (!plan.result) return null;
		const { areas, paint: p, tiles: t } = plan.result;
		const lines: Line[] = [
			{ name: tr('Walls and floors'), value: area(areas.gross) },
			{ name: tr('Doors and windows taken off'), value: area(areas.openings) },
			{ name: tr('Area to cover'), value: area(areas.net) }
		];
		if (p) {
			lines.push(
				{ name: tr('Paint needed, with extra'), value: liquid(p.needed) },
				{ name: tr('Paint in those cans'), value: liquid(p.bought) }
			);
			if (p.cost) lines.push({ name: tr('Cost'), value: cost(p.cost) });
			return {
				main: tr('Cans: {count}', { count: String(p.cans) }),
				lines
			};
		}
		if (!t) return null;
		lines.push(
			{ name: tr('Tiles with nothing wasted'), value: String(t.minimum) },
			{ name: tr('Tiles needed, with extra'), value: String(t.tiles) },
			{ name: tr('Tiles left in the last box'), value: String(t.spare) }
		);
		if (t.cost) lines.push({ name: tr('Cost'), value: cost(t.cost) });
		return {
			main: tr('Boxes: {count}', { count: String(t.boxes) }),
			lines
		};
	});
	const summary = $derived(
		answer ? [answer.main, ...answer.lines.map((l) => `${l.name}: ${l.value}`)].join('\n') : ''
	);

	function example() {
		const metres = unit === 'm';
		surfaces =
			job === 'paint'
				? [
						{ width: metres ? '4' : '12', height: metres ? '3' : '10', count: '2' },
						{ width: metres ? '3' : '10', height: metres ? '3' : '10', count: '2' }
					]
				: [{ width: metres ? '4' : '12', height: metres ? '3' : '10', count: '1' }];
		openings =
			job === 'paint'
				? [
						{ width: metres ? '0.9' : '3', height: metres ? '2.1' : '7', count: '1' },
						{ width: metres ? '1.2' : '4', height: metres ? '1.2' : '4', count: '1' }
					]
				: [];
	}
	function reset() {
		surfaces = [blank()];
		openings = [];
		ownCoverage = undefined;
		paint = { coats: '2', extra: '10', can: '4', price: '' };
		tile = { width: '60', height: '60', unit: 'cm', extra: '10', perBox: '4', price: '' };
		job = 'paint';
		unit = 'ft';
		volume = 'litre';
		code = 'INR';
	}
</script>

{#snippet size(item: Rectangle)}
	<div class="fields">
		<Field label={`${tr('Width')} (${unit})`} bind:value={item.width} />
		<Field label={`${tr('Height or length')} (${unit})`} bind:value={item.height} />
		<Field label={tr('How many this size')} kind="numeric" bind:value={item.count} />
	</div>
{/snippet}

{#snippet money()}
	<label>
		{tr('Currency')}
		<select class="input" bind:value={code}>
			{#each CURRENCIES as cur (cur.code)}
				<option value={cur.code}>{cur.code} · {tr(cur.major[1])}</option>
			{/each}
		</select>
	</label>
{/snippet}

<Desk
	{takeFiles}
	heading={tr('Your room')}
	output={tr('What to buy')}
	error={plan.error}
	onreset={reset}
>
	{#snippet fields()}
		<Segmented
			label={tr('What are you buying?')}
			bind:value={job}
			options={[
				{ value: 'paint', label: 'Paint', icon: 'paint-roller' },
				{ value: 'tiles', label: 'Tiles', icon: 'grid-2x2' }
			]}
		/>
		<Segmented
			label={tr('Measured in')}
			bind:value={unit}
			options={[
				{ value: 'ft', label: 'Feet' },
				{ value: 'm', label: 'Metres' }
			]}
		/>
		<div class="actions">
			<Button size="sm" icon="play" onclick={example}>{tr('Try a sample')}</Button>
		</div>
		<Rows
			bind:items={surfaces}
			label={tr('Wall or floor')}
			max={MAX_SURFACES}
			create={blank}
			children={size}
		/>
		<Rows
			bind:items={openings}
			label={tr('Door or window')}
			min={0}
			max={MAX_SURFACES}
			create={blank}
			children={size}
		/>
		{#if job === 'paint'}
			<fieldset>
				<legend>{tr('Paint')}</legend>
				<label>
					{tr('Sold in')}
					<select class="input" bind:value={volume}>
						<option value="litre">{tr('Litre')}</option>
						<option value="gallon">{tr('US gallon')}</option>
					</select>
				</label>
				<div class="fields">
					<Field
						label={`${tr('Coverage')} (${unit === 'm' ? 'm²' : tr('sq ft')})`}
						bind:value={() => coverage, (v) => (ownCoverage = v)}
					/>
					<Field label={tr('Coats')} kind="numeric" bind:value={paint.coats} />
				</div>
				<p class="hint muted">
					{tr(
						'What one litre or gallon covers in one coat. Use the figure on the can. If it’s for two coats, enter 1 coat.'
					)}
				</p>
				<div class="fields">
					<Field label={tr('Can size')} bind:value={paint.can} />
					<Field label={tr('Extra (%)')} bind:value={paint.extra} />
					<Field label={tr('Price per can (optional)')} bind:value={paint.price} />
					{@render money()}
				</div>
			</fieldset>
		{:else}
			<fieldset>
				<legend>{tr('Tiles')}</legend>
				<div class="fields">
					<Field label={tr('Tile width')} bind:value={tile.width} />
					<Field label={tr('Tile length')} bind:value={tile.height} />
					<label>
						{tr('Tile measured in')}
						<select class="input" bind:value={tile.unit}>
							<option value="cm">{tr('Centimetres')}</option>
							<option value="mm">{tr('Millimetres')}</option>
							<option value="in">{tr('Inches')}</option>
						</select>
					</label>
				</div>
				<div class="fields">
					<Field label={tr('Tiles in a box')} kind="numeric" bind:value={tile.perBox} />
					<Field label={tr('Extra (%)')} bind:value={tile.extra} />
					<Field label={tr('Price per box (optional)')} bind:value={tile.price} />
					{@render money()}
				</div>
				<p class="hint muted">
					{tr(
						'Ten percent is common for straight tile layouts and paint. Diagonal layouts and rooms with many corners often need 15% or more. A few spare tiles from the same batch help with later repairs.'
					)}
				</p>
			</fieldset>
		{/if}
	{/snippet}
	{#if answer}
		<p class="answer" role="status">{answer.main}</p>
		<dl class="facts">
			{#each answer.lines as line (line.name)}
				<div>
					<dt>{line.name}</dt>
					<dd>{line.value}</dd>
				</div>
			{/each}
		</dl>
		<p class="hint muted">
			{job === 'paint'
				? tr('An estimate. New, rough or dark walls need more paint.')
				: tr('Tiles are counted by area. It doesn’t plan the layout or take off grout gaps.')}
		</p>
		<div class="actions no-print">
			<CopyButton text={plain(summary)} size="md" label={tr('Copy the list')} />
		</div>
	{/if}
</Desk>
