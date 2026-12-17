<script lang="ts">
	import { papers, printPlan, type PrintInput } from '@tiffin/tools/lib/print';
	import Button from '#lib/ui/Button.svelte';
	import { limits, useStill, type Intake } from '../publishing/stills.svelte.js';
	import StillPicker from '../publishing/StillPicker.svelte';
	import Workspace from '../publishing/Workspace.svelte';
	import { revealField } from './reveal-field.js';

	let { takeFiles, accept }: Intake = $props();
	const source = useStill(() => takeFiles());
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
		width = source.image?.width ?? 3600;
		height = source.image?.height ?? 2400;
		ppi = 300;
		unit = 'mm';
		printWidth = 304.8;
		printHeight = 203.2;
		paper = papers[0]!;
		landscape = width >= height;
		margin = 5;
	}

	$effect(() => {
		const image = source.image;
		width = image?.width ?? 3600;
		height = image?.height ?? 2400;
		landscape = image ? image.width >= image.height : true;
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
		<section class="card panel" aria-label="Print calculation">
			<div class="row between">
				<h2>Start with a size</h2>
				<Button
					size="sm"
					onclick={() => {
						source.clear();
						reset();
					}}
				>
					Reset
				</Button>
			</div>
			<StillPicker {accept} {source} label="reference image" />
			<p class="hint">Optional: read the upright pixels, or type your own. {limits()}.</p>
			<label>
				Calculate
				<select
					class="input"
					value={mode}
					onchange={(e) => switchMode(e.currentTarget.value as PrintInput['mode'])}
				>
					<option value="pixels">Print size from pixels</option>
					<option value="paper">Pixels for a print</option>
					<option value="density">Density from pixels and print width</option>
				</select>
			</label>
			{#if mode !== 'paper'}
				<div class="pair">
					<label>
						Pixel width<input
							class="input"
							type="number"
							min="1"
							max="1000000"
							bind:value={width}
						/>
					</label>
					<label>
						Pixel height<input
							class="input"
							type="number"
							min="1"
							max="1000000"
							bind:value={height}
						/>
					</label>
				</div>
			{/if}
			{#if mode !== 'pixels'}
				<label>
					Length unit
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
						<option value="mm">Millimetres</option><option value="cm">Centimetres</option><option
							value="in"
						>
							Inches
						</option>
					</select>
				</label>
				<div class="pair">
					<label>
						Print width ({unit})<input
							class="input"
							type="number"
							min="0"
							step="any"
							bind:value={printWidth}
						/>
					</label>
					{#if mode === 'paper'}
						<label>
							Print height ({unit})<input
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
					Pixels per inch (PPI)<input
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
				<p role="alert">{plan.error}</p>
			{:else}
				<div class="tile fields" role="status">
					<strong>{plan.width} × {plan.height} px · {plan.ratio} · {fmt(plan.ppi)} PPI</strong>
					<p>
						{fmt(plan.mmWidth)} × {fmt(plan.mmHeight)} mm<br />
						{fmt(plan.mmWidth / 10)} × {fmt(plan.mmHeight / 10)} cm<br />
						{fmt(plan.mmWidth / 25.4)} × {fmt(plan.mmHeight / 25.4)} in
					</p>
				</div>
			{/if}
			<p class="hint">
				Pixels round to whole numbers. PPI describes image detail, not printer ink dots. The
				original file isn’t changed.
			</p>
		</section>
		<section class="card panel" aria-label="Paper fit">
			<h2>Fit without cropping</h2>
			<label>
				Paper size<select class="input" bind:value={paper}>
					{#each papers as size (size.label)}<option value={size}>{size.label}</option>{/each}
				</select>
			</label>
			<label class="check"><input type="checkbox" bind:checked={landscape} />Landscape</label>
			<label>
				Margin per side (mm)<input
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
					aria-label="Largest image inside the printable area"
				>
					<div
						style:width="{(plan.fit.width / plan.sheet.w) * 100}%"
						style:height="{(plan.fit.height / plan.sheet.h) * 100}%"
					></div>
				</div>
				<p>
					{fmt(plan.sheet.w)} × {fmt(plan.sheet.h)} mm · {plan.fits
						? 'Fits at the requested size'
						: 'Too large at the requested size'}
				</p>
				<p class="tile">
					Largest fit: <strong>{fmt(plan.fit.width)} × {fmt(plan.fit.height)} mm</strong> at {fmt(
						plan.fitPpi
					)} PPI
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
