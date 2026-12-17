<script lang="ts">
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
		<section class="card panel" aria-label="Pattern preview">
			<h2>Repeating background</h2>
			{#if plan.error !== undefined}
				<p role="alert">{plan.error}</p>
			{:else}
				<BitmapPreview
					name="texture"
					label="Single repeat tile"
					width={options.size}
					height={options.size}
					repeat
					draw={(g: CanvasRenderingContext2D) => drawPattern(g, options, plan.band)}
				/>
				<p class="hint">Download one square tile and repeat it in both directions.</p>
				{#if plan.css}
					<TextOutput
						label="Repeating background CSS"
						format="CSS"
						name="pattern.css"
						text={plan.css}
					/>
				{:else}
					<p class="hint">
						Seeded noise is a bitmap. Use the PNG as a repeating background instead of a CSS
						gradient.
					</p>
				{/if}
			{/if}
		</section>
		<section class="card panel" aria-label="Pattern settings">
			<label>
				Pattern<select class="input" bind:value={options.kind}>
					<option value="dots">Dots</option><option value="stripes">Stripes</option><option
						value="noise"
					>
						Noise
					</option>
				</select>
			</label>
			{#if options.kind === 'stripes'}
				<label>
					Direction<select class="input" bind:value={options.direction}>
						<option value="horizontal">Horizontal</option><option value="vertical">
							Vertical
						</option><option value="diagonal">Diagonal</option>
					</select>
				</label>
			{:else if options.kind === 'noise'}
				<label>
					Noise seed<input
						type="number"
						class="input"
						min="1"
						max="999999"
						bind:value={options.seed}
					/>
				</label>
			{/if}
			<label>
				Tile size (px)<input
					class="input"
					type="number"
					min="8"
					max="256"
					bind:value={options.size}
				/>
			</label>
			<label>
				{options.kind === 'noise'
					? 'Grain strength'
					: options.kind === 'dots'
						? 'Dot diameter'
						: 'Band width'} · {options.amount}%
				<input type="range" min="1" max="100" bind:value={options.amount} />
			</label>
			<ColourField label="Pattern colour" bind:value={options.ink} />
			<ColourField label="Base colour" bind:value={options.paper} />
		</section>
	</div>
</DesignBoard>
