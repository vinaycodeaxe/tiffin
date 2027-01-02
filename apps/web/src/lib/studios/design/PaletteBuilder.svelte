<script lang="ts">
	import { uiLabel } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { buildPalette, harmonies } from '@tiffin/tools/lib/design-palette';
	import { paletteAse, paletteGpl } from '@tiffin/tools/lib/palette';
	import { makeFile, u8Part } from '@tiffin/tools/lib/util';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import PrivateDownload from '../PrivateDownload.svelte';
	import type { Intake } from '../publishing/stills.svelte.js';
	import ColourField from './ColourField.svelte';
	import DesignBoard from './DesignBoard.svelte';
	import TextOutput from './TextOutput.svelte';

	let { takeFiles }: Intake = $props();
	const defaults = {
		seed: '#5146de',
		against: '#ffffff',
		steps: 5,
		harmony: uiLabel('Triadic') as keyof typeof harmonies
	};
	let model = $state({ ...defaults });
	let format = $state<'CSS' | 'JSON'>('CSS');
	const palette = $derived(buildPalette(model.seed, model.harmony, model.steps, model.against));
	const colours = $derived(palette.groups?.flatMap((g) => g.shades) ?? []);

	function reset() {
		model = { ...defaults };
		format = 'CSS';
	}
</script>

<DesignBoard {takeFiles} {reset}>
	<section class="card panel" aria-label={tr('Colour harmony')}>
		<div class="pair">
			<ColourField label={tr('Seed')} bind:value={model.seed} />
			<ColourField label={tr('Compare against')} bind:value={model.against} />
			<label>
				{tr('Harmony')}<select class="input" bind:value={model.harmony}>
					{#each Object.keys(harmonies) as name (name)}<option value={name}>
							{tr(name)}
						</option>{/each}
				</select>
			</label>
			<label>
				{tr('Shade steps · {steps}', { steps: model.steps })}<input
					type="range"
					min="3"
					max="9"
					bind:value={model.steps}
				/>
			</label>
		</div>
		<p class="hint">
			{tr(
				'HSL hue rotations with light and dark OKLCH steps. Contrast is against {against}. Normal text needs 4.5:1 for AA, 7:1 for AAA. Large text needs 3:1 for AA.',
				{ against: model.against }
			)}
		</p>
		{#if palette.error !== undefined}
			<p role="alert">{tr(palette.error)}</p>
		{:else}
			{#if palette.groups.length === 1 && model.harmony !== 'Monochrome'}<p role="status">
					{tr('A neutral seed has no hue to rotate. Showing one ramp.')}
				</p>{/if}
			{#each palette.groups as group, i (i)}
				<h2>
					{i === 0 ? tr('Seed') : tr('Harmony {index}', { index: i + 1 })} ·
					<bdi dir="ltr">{group.base}</bdi>
				</h2>
				<div class="swatches">
					{#each group.shades as shade (shade.token)}
						<div>
							<button
								type="button"
								style:background-color={shade.hex}
								aria-label={tr('Compare against {hex}', { hex: shade.hex })}
								title={tr('Use {hex} as comparison colour', { hex: shade.hex })}
								onclick={() => (model.against = shade.hex)}
							></button>
							<div class="row">
								<code>{shade.hex}</code>
								<CopyButton
									text={shade.hex}
									variant="ghost"
									ariaLabel={tr('Copy {hex}', { hex: shade.hex })}
								/>
							</div>
							<p class="hint">{shade.ratio} · {tr(shade.grade)}</p>
						</div>
					{/each}
				</div>
			{/each}
			<p class="hint">{tr('Select a swatch to compare the entire palette against it.')}</p>
		{/if}
	</section>
	{#if palette.groups}
		<section class="card panel" aria-label={tr('Export palette')}>
			<div class="row">
				<label>
					{tr('Text format')}<select class="input" bind:value={format}>
						<option>CSS</option><option>JSON</option>
					</select>
				</label>
				{#key palette}
					<PrivateDownload
						file={makeFile('palette.ase', 'application/octet-stream', u8Part(paletteAse(colours)))}
						label={tr('Download ASE')}
					/>
					<PrivateDownload
						file={makeFile('palette.gpl', 'text/plain', paletteGpl(colours, 'Colour palette'))}
						label={tr('Download GPL')}
					/>
				{/key}
			</div>
			<TextOutput
				label={tr('Palette · {count} colours', { count: colours.length })}
				{format}
				name="palette.{format.toLowerCase()}"
				text={format === 'CSS'
					? palette.css
					: JSON.stringify({ ...model, groups: palette.groups }, null, 2)}
			/>
		</section>
	{/if}
</DesignBoard>

<style>
	.swatches {
		display: grid;
		gap: var(--s-2);
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 136px), 1fr));
	}
	button {
		display: block;
		border: 1px solid var(--line);
		width: 100%;
		height: 86px;
		border-radius: var(--r-input);
		cursor: pointer;
	}
	.swatches .row {
		gap: 0;
		justify-content: space-between;
	}
</style>
