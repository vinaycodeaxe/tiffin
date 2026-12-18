<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { ToolError } from '@tiffin/core';
	import { contrastRatio, formatRatio, parseColor } from '@tiffin/tools/lib/color';
	import { fontFor } from '@tiffin/tools/lib/watermark';
	import type { Intake } from '../publishing/stills.svelte.js';
	import BitmapPreview from './BitmapPreview.svelte';
	import ColourField from './ColourField.svelte';
	import DesignBoard from './DesignBoard.svelte';

	let { takeFiles }: Intake = $props();
	const defaults = {
		width: 1200,
		height: 630,
		paper: '#e6e5ff',
		ink: '#312e81',
		label: '',
		font: 'sans-bold' as Parameters<typeof fontFor>[0]
	};
	let options = $state({ ...defaults });
	const valid = $derived([options.paper, options.ink].every((c) => /^#[a-f0-9]{6}$/i.test(c)));

	function draw(g: CanvasRenderingContext2D) {
		const { width, height, ink, paper, font } = options;
		const label = options.label.trim();
		if (!valid) throw new ToolError('Enter both colours as six-digit HEX codes.');
		if (ink.toLowerCase() === paper.toLowerCase())
			throw new ToolError('Choose different text and background colours.');
		g.fillStyle = paper;
		g.fillRect(0, 0, width, height);
		g.fillStyle = ink;
		const line = (text: string, centre: number, limit: number) => {
			g.font = fontFor(font, 100);
			const metrics = g.measureText(text);
			const w = metrics.actualBoundingBoxRight + metrics.actualBoundingBoxLeft;
			const h = metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent;
			if (!w || !h) throw new ToolError('Use visible text. Check the characters in your label.');
			const scale = Math.min((width * 0.88) / w, (height * limit) / h);
			if (h * scale < 6)
				throw new ToolError(
					'The label won’t fit legibly. Choose a larger size or a shorter label.'
				);
			g.save();
			g.translate(width / 2, centre * height);
			g.scale(scale, scale);
			g.fillText(
				text,
				metrics.actualBoundingBoxLeft - w / 2,
				metrics.actualBoundingBoxAscent - h / 2
			);
			g.restore();
		};
		line(`${width} × ${height}`, label ? 0.39 : 0.5, 0.26);
		if (label) line(label, 0.7, 0.14);
	}
</script>

<DesignBoard {takeFiles} reset={() => (options = { ...defaults })}>
	<div class="split">
		<section class="card panel" aria-label={tr('Placeholder preview')}>
			<h2>{tr('Size-labelled image')}</h2>
			<BitmapPreview
				width={options.width}
				height={options.height}
				{draw}
				name="placeholder-{options.width}x{options.height}"
				label={tr('Size label and optional caption')}
			/>
			{#if valid}
				<p class="hint">
					{tr('Label contrast · {contrastRatio}. Aim for at least 4.5:1.', {
						contrastRatio: formatRatio(
							contrastRatio(parseColor(options.ink)!, parseColor(options.paper)!)
						)
					})}
				</p>
			{/if}
		</section>
		<section class="card panel" aria-label={tr('Placeholder settings')}>
			<div class="pair">
				<label>
					{tr('Width (px)')}<input
						type="number"
						class="input"
						min="1"
						max="4096"
						bind:value={options.width}
					/>
				</label>
				<label>
					{tr('Height (px)')}<input
						type="number"
						class="input"
						min="1"
						max="4096"
						bind:value={options.height}
					/>
				</label>
			</div>
			<label>
				{tr('Caption (optional)')}<input
					class="input"
					maxlength="80"
					autocomplete="off"
					spellcheck="false"
					bind:value={options.label}
				/>
			</label>
			<label>
				{tr('Local type')}<select class="input" bind:value={options.font}>
					<option value="sans-bold">{tr('Bold sans')}</option><option value="sans">
						{tr('Sans')}
					</option>
					<option value="serif">{tr('Serif')}</option><option value="mono">
						{tr('Monospace')}
					</option>
				</select>
			</label>
			<ColourField label={tr('Background')} bind:value={options.paper} />
			<ColourField label={tr('Text')} bind:value={options.ink} />
		</section>
	</div>
</DesignBoard>
