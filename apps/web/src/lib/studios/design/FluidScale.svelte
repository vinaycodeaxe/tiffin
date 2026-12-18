<script lang="ts">
	import { uiLabel } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { fluidScale, type ScaleSettings } from '@tiffin/tools/lib/fluid-scale';
	import type { Intake } from '../publishing/stills.svelte.js';
	import DesignBoard from './DesignBoard.svelte';
	import { revealField } from './reveal-field.js';
	import TextOutput from './TextOutput.svelte';

	let { takeFiles }: Intake = $props();
	const defaults: ScaleSettings = {
		minWidth: 320,
		maxWidth: 1280,
		minType: 16,
		maxType: 24,
		minSpace: 4,
		maxSpace: 8,
		columns: 12,
		ratio: 1.25
	};
	let model = $state({ ...defaults });
	let requested = $state(800);
	const width = $derived(Math.max(240, Math.min(7680, requested)));
	const result = $derived(fluidScale(model, width));
	const values = [
		['minWidth', uiLabel('Minimum viewport (px)'), 240, 7680, 1],
		['maxWidth', uiLabel('Maximum viewport (px)'), 240, 7680, 1],
		['minType', uiLabel('Minimum body (px)'), 16, 48, 0.5],
		['maxType', uiLabel('Maximum body (px)'), 16, 48, 0.5],
		['minSpace', uiLabel('Minimum space (px)'), 1, 32, 0.5],
		['maxSpace', uiLabel('Maximum space (px)'), 1, 32, 0.5],
		['ratio', uiLabel('Type ratio'), 1.05, 1.5, 0.01],
		['columns', uiLabel('Grid columns'), 1, 24, 1]
	] as const;

	function reset() {
		model = { ...defaults };
		requested = 800;
	}
</script>

<DesignBoard {takeFiles} {reset}>
	<div class="split">
		<section class="card panel" aria-label={tr('Scale preview')}>
			<h2>{tr('Preview at {width} px', { width })}</h2>
			<label>
				{tr('Preview width')}<input type="range" min="240" max="7680" bind:value={requested} />
			</label>
			{#if result.error !== undefined}
				<p role="alert">{tr(result.error)}</p>
			{:else}
				{#each result.type as item (item.token)}
					<div class="sample">
						<code>{item.token} · {Number(item.pixels.toFixed(2))} px</code>
						<p style:font-size="{item.pixels / 16}rem">
							{item.token === '--type-body'
								? tr('Body text scales with the viewport.')
								: tr('Design')}
						</p>
					</div>
				{/each}
				<h2>{tr('Spacing and grid')}</h2>
				<div class="tile fields">
					{#each result.spacing as space (space.token)}
						<div>
							<code>{space.token} · {Number(space.pixels.toFixed(2))} px</code>
							<div class="bar" style:width="{space.pixels / 16}rem"></div>
						</div>
					{/each}
				</div>
				{@const gap = result.spacing[1]!.pixels}
				{#if width > (model.columns + 3) * gap}
					<div
						class="columns"
						style:padding-inline="{(200 * gap) / width}%"
						style:gap="{(100 * gap) / (width - gap * 4)}%"
						style:grid-template-columns="repeat({model.columns}, minmax(0,1fr))"
						aria-hidden="true"
					>
						{#each Array(model.columns) as _, i (i)}<span></span>{/each}
					</div>
				{:else}
					<p role="status">{tr('Not enough space for this grid below the minimum viewport.')}</p>
				{/if}
				<p class="hint">
					{tr(
						'{columns} columns · {toFixed} px gutter · {value} px side padding. Grid shown to scale within the preview.',
						{
							columns: model.columns,
							toFixed: Number(gap.toFixed(2)),
							value: Number((gap * 2).toFixed(2))
						}
					)}
				</p>
			{/if}
		</section>
		<section class="card panel" aria-label={tr('Responsive bounds')}>
			<h2>{tr('Bounds and rhythm')}</h2>
			<div class="controls" onfocusin={revealField} oninput={revealField}>
				{#each values as [key, label, min, max, step] (key)}
					<label>
						{tr(label)}<input
							class="input"
							type="number"
							{min}
							{max}
							{step}
							bind:value={model[key]}
						/>
					</label>
				{/each}
			</div>
			<p class="hint">
				{tr(
					'Use a 16 px reference for these numbers. The CSS uses rem and vw, not a fixed root size. Text stays within rem bounds. Check zoom, spacing and reflow with your actual content.'
				)}
			</p>
		</section>
	</div>
	{#if result.css}
		<section class="card panel" aria-label={tr('Fluid styles')}>
			<TextOutput
				label={tr('Type, spacing and grid CSS')}
				format="CSS"
				name="scale.css"
				text={result.css}
			/>
		</section>
	{/if}
</DesignBoard>

<style>
	.controls {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
		align-items: end;
		gap: var(--s-3);
	}
	.sample {
		overflow-wrap: anywhere;
	}
	.sample p {
		line-height: 1.25;
	}
	.bar {
		max-width: 100%;
		border-radius: 4px;
		height: 8px;
		margin-top: 4px;
		background: var(--accent);
	}
	.columns {
		display: grid;
	}
	.columns span {
		height: 48px;
		background: var(--accent);
		opacity: 0.7;
	}
</style>
