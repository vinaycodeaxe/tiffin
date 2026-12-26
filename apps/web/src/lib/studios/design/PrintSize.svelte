<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { papers, printPlan, type PrintInput } from '@tiffin/tools/lib/print';
	import Button from '#lib/ui/Button.svelte';
	import { limits, useStill, type Intake } from '../publishing/stills.svelte.js';
	import StillPicker from '../publishing/StillPicker.svelte';
	import Workspace from '../publishing/Workspace.svelte';
	import { revealField } from './reveal-field.js';

	let { takeFiles, accept }: Intake = $props();
	const source = useStill(() => takeFiles(), { need: 'size' });
	let mode = $state<PrintInput['mode']>('pixels');
	let width = $state(3600);
	let height = $state(2400);
	let ppi = $state(300);
	let printWidth = $state(304.8);
	let printHeight = $state(203.2);
	let unit = $state<'mm' | 'cm' | 'in'>('mm');
	let paper = $state.raw(papers[0]!);
	let landscape = $state(true);
	let margin = $state(5);
	const mm = { mm: 1, cm: 10, in: 25.4 };
	const number = new Intl.NumberFormat('en', { maximumFractionDigits: 3, useGrouping: false });
	const fmt = (n: number) => (n > 0 && n < 0.001 ? n.toPrecision(3) : number.format(n));
	const plan = $derived(
		printPlan({
			mode,
			width,
			height,
			ppi,
			mmWidth: printWidth * mm[unit],
			mmHeight: printHeight * mm[unit],
			paper,
			landscape,
			margin
		})
	);

	function reset() {
		mode = 'pixels';
		width = source.size?.width ?? 3600;
		height = source.size?.height ?? 2400;
		ppi = 300;
		unit = 'mm';
		printWidth = 304.8;
		printHeight = 203.2;
		paper = papers[0]!;
		landscape = width >= height;
		margin = 5;
	}

	$effect(() => {
		const { size } = source;
		width = size?.width ?? 3600;
		height = size?.height ?? 2400;
		landscape = size ? size.width >= size.height : true;
		mode = 'pixels';
	});

	function switchMode(next: PrintInput['mode']) {
		if (!('error' in plan)) {
			width = plan.width;
			height = plan.height;
			ppi = plan.ppi;
			printWidth = plan.mmWidth / mm[unit];
			printHeight = plan.mmHeight / mm[unit];
		}
		mode = next;
	}
</script>

<Workspace>
	<div class="split" onfocusin={revealField} oninput={revealField}>
		<section class="card panel" aria-label={tr('Print calculation')}>
			<div class="row between">
				<h2>{tr('Start with a size')}</h2>
				<Button
					size="sm"
					onclick={() => {
						source.clear();
						reset();
					}}
				>
					{tr('Reset')}
				</Button>
			</div>
			<label>
				{tr('Calculate')}
				<select
					class="input"
					value={mode}
					onchange={(e) => switchMode(e.currentTarget.value as PrintInput['mode'])}
				>
					<option value="pixels">{tr('Print size from pixels')}</option>
					<option value="paper">{tr('Pixels for a print')}</option>
					<option value="density">{tr('Density from pixels and print width')}</option>
				</select>
			</label>
			{#if mode !== 'paper'}
				<div class="pair">
					<label>
						{tr('Pixel width')}<input
							class="input"
							type="number"
							min="1"
							max="1000000"
							bind:value={width}
						/>
					</label>
					<label>
						{tr('Pixel height')}<input
							class="input"
							type="number"
							min="1"
							max="1000000"
							bind:value={height}
						/>
					</label>
				</div>
			{/if}
			<StillPicker {accept} {source} label={tr('reference image')} />
			<p class="hint">
				{tr('Optional: open a picture to read its size, or type your own. {value}.', {
					value: limits()
				})}
			</p>
			{#if mode !== 'pixels'}
				<label>
					{tr('Length unit')}
					<select
						class="input"
						value={unit}
						onchange={(e) => {
							const next = e.currentTarget.value as typeof unit;
							const conversion = mm[unit] / mm[next];
							printWidth = Number((printWidth * conversion).toPrecision(12));
							printHeight = Number((printHeight * conversion).toPrecision(12));
							unit = next;
						}}
					>
						<option value="mm">{tr('Millimetres')}</option><option value="cm">
							{tr('Centimetres')}
						</option><option value="in">
							{tr('Inches')}
						</option>
					</select>
				</label>
				<div class="pair">
					<label>
						{tr('Print width ({unit})', { unit })}<input
							class="input"
							type="number"
							min="0"
							step="any"
							bind:value={printWidth}
						/>
					</label>
					{#if mode === 'paper'}
						<label>
							{tr('Print height ({unit})', { unit })}<input
								class="input"
								type="number"
								min="0"
								step="any"
								bind:value={printHeight}
							/>
						</label>
					{/if}
				</div>
			{/if}
			{#if mode !== 'density'}
				<label>
					{tr('Pixels per inch (PPI)')}<input
						class="input"
						type="number"
						min="1"
						max="10000"
						step="any"
						bind:value={ppi}
					/>
				</label>
			{/if}
			{#if 'error' in plan}
				<p role="alert">{tr(plan.error)}</p>
			{:else}
				<div class="tile fields" role="status">
					<strong>
						{tr('{width} × {height} px · {ratio} · {value} PPI', {
							width: plan.width,
							height: plan.height,
							ratio: plan.ratio,
							value: fmt(plan.ppi)
						})}
					</strong>
					<p>
						{tr('{value} × {value2} mm', {
							value: fmt(plan.mmWidth),
							value2: fmt(plan.mmHeight)
						})}<br />
						{tr('{value} × {value2} cm', {
							value: fmt(plan.mmWidth / 10),
							value2: fmt(plan.mmHeight / 10)
						})}<br />
						{tr('{value} × {value2} in', {
							value: fmt(plan.mmWidth / 25.4),
							value2: fmt(plan.mmHeight / 25.4)
						})}
					</p>
				</div>
			{/if}
			<p class="hint">
				{tr(
					'Pixels round to whole numbers. PPI describes image detail, not printer ink dots. The original file isn’t changed.'
				)}
			</p>
		</section>
		<section class="card panel" aria-label={tr('Paper fit')}>
			<h2>{tr('Fit without cropping')}</h2>
			<label>
				{tr('Paper size')}<select class="input" bind:value={paper}>
					{#each papers as size (size.label)}<option value={size}>{tr(size.label)}</option>{/each}
				</select>
			</label>
			<label class="check">
				<input type="checkbox" bind:checked={landscape} />{tr('Landscape')}
			</label>
			<label>
				{tr('Margin per side (mm)')}<input
					class="input"
					type="number"
					min="0"
					step="any"
					bind:value={margin}
				/>
			</label>
			{#if !('error' in plan)}
				<div
					class="page"
					style:aspect-ratio="{plan.sheet.w}/{plan.sheet.h}"
					role="img"
					aria-label={tr('Largest image inside the printable area')}
				>
					<div
						style:width="{(plan.fit.width / plan.sheet.w) * 100}%"
						style:height="{(plan.fit.height / plan.sheet.h) * 100}%"
					></div>
				</div>
				<p>
					{tr('{value} × {value2} mm · {value3}', {
						value: fmt(plan.sheet.w),
						value2: fmt(plan.sheet.h),
						value3: plan.fits
							? tr('Fits at the requested size')
							: tr('Too large at the requested size')
					})}
				</p>
				<p class="tile">
					{tr('Largest fit:')}
					<strong>
						{tr('{value} × {value2} mm', {
							value: fmt(plan.fit.width),
							value2: fmt(plan.fit.height)
						})}
					</strong>
					{tr('at {value} PPI', { value: fmt(plan.fitPpi) })}
				</p>
			{/if}
		</section>
	</div>
</Workspace>

<style>
	.page {
		display: grid;
		place-items: center;
		width: min(100%, 260px);
		margin: auto;
		border: 1px solid var(--line);
		background: white;
	}
	.page div {
		background: repeating-linear-gradient(135deg, #c8c3ff 0 10px, #dfdcff 10px 20px);
		outline: 1px solid #5146de;
	}
</style>
