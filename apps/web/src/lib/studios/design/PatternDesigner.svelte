<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { drawPattern, patternPlan, type Texture } from '@tiffin/tools/lib/pattern';
	import type { Intake } from '../publishing/stills.svelte.js';
	import BitmapPreview from './BitmapPreview.svelte';
	import ColourField from './ColourField.svelte';
	import DesignBoard from './DesignBoard.svelte';
	import TextOutput from './TextOutput.svelte';

	let { takeFiles }: Intake = $props();
	const defaults: Texture = {
		kind: 'dots',
		direction: 'diagonal',
		size: 48,
		amount: 32,
		seed: 731,
		ink: '#5146de',
		paper: '#edebff'
	};
	let options = $state({ ...defaults });
	const plan = $derived(patternPlan(options));
</script>

<DesignBoard {takeFiles} reset={() => (options = { ...defaults })}>
	<div class="split">
		<section class="card panel" aria-label={tr('Pattern preview')}>
			<h2>{tr('Repeating background')}</h2>
			{#if plan.error !== undefined}
				<p role="alert">{tr(plan.error)}</p>
			{:else}
				<BitmapPreview
					name="texture"
					label={tr('Single repeat tile')}
					width={options.size}
					height={options.size}
					repeat
					draw={(g: CanvasRenderingContext2D) => drawPattern(g, options, plan.band)}
				/>
				<p class="hint">{tr('Download one square tile and repeat it in both directions.')}</p>
				{#if plan.css}
					<TextOutput
						label={tr('Repeating background CSS')}
						format="CSS"
						name="pattern.css"
						text={plan.css}
					/>
				{:else}
					<p class="hint">
						{tr(
							'Grain is a bitmap. Use the PNG as a repeating background instead of a CSS gradient.'
						)}
					</p>
				{/if}
			{/if}
		</section>
		<section class="card panel" aria-label={tr('Pattern settings')}>
			<label>
				{tr('Pattern style')}<select class="input" bind:value={options.kind}>
					<option value="dots">{tr('Dots')}</option><option value="stripes">
						{tr('Stripes')}
					</option><option value="noise">
						{tr('Grain')}
					</option>
				</select>
			</label>
			{#if options.kind === 'stripes'}
				<label>
					{tr('Direction')}<select class="input" bind:value={options.direction}>
						<option value="horizontal">{tr('Horizontal')}</option><option value="vertical">
							{tr('Vertical')}
						</option><option value="diagonal">{tr('Diagonal')}</option>
					</select>
				</label>
			{:else if options.kind === 'noise'}
				<label>
					{tr('Grain seed')}<input
						type="number"
						class="input"
						min="1"
						max="999999"
						bind:value={options.seed}
					/>
				</label>
			{/if}
			<label>
				{tr('Tile size (px)')}<input
					class="input"
					type="number"
					min="8"
					max="256"
					bind:value={options.size}
				/>
			</label>
			<label>
				{options.kind === 'noise'
					? tr('Grain strength')
					: options.kind === 'dots'
						? tr('Dot diameter')
						: tr('Band width')} · <bdi dir="ltr">{options.amount}%</bdi>
				<input type="range" min="1" max="100" bind:value={options.amount} />
			</label>
			<ColourField label={tr('Pattern colour')} bind:value={options.ink} />
			<ColourField label={tr('Base colour')} bind:value={options.paper} />
		</section>
	</div>
</DesignBoard>
