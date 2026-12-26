<script lang="ts">
	import { type UiMessage } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { artSize, characterArt } from '@tiffin/tools/lib/image-pixels';
	import { context, limits, problem, useStill, type Intake } from '../publishing/stills.svelte.js';
	import StillPicker from '../publishing/StillPicker.svelte';
	import Workspace from '../publishing/Workspace.svelte';
	import TextOutput from './TextOutput.svelte';

	let { takeFiles, accept }: Intake = $props();
	const source = useStill(() => takeFiles());
	let columns = $state(80);
	let contrast = $state(100);
	let palette = $state('@%#*+=-:. ');
	let inverse = $state(false);
	let custom = $state('#+. ');
	let text = $state('');
	let error = $state<UiMessage>('');
	const size = $derived(source.image && artSize(source.image.width, source.image.height, columns));

	$effect(() => {
		if (!source.image) custom = '#+. ';
	});

	$effect(() => {
		const image = source.image;
		const chars = palette || custom;
		const shades = inverse ? [...chars].reverse().join('') : chars;
		text = error = '';
		if (!image || !size) return;
		if (size.error !== undefined) {
			error = size.error;
			return;
		}
		if ((!palette && !/^[ -~]{2,32}$/.test(chars)) || new Set(chars).size < 2) {
			error = 'Use 2–32 printable ASCII characters with at least two different shades.';
			return;
		}
		const canvas = document.createElement('canvas');
		try {
			const g = context(canvas, size.columns, size.rows);
			g.fillStyle = '#fff';
			g.fillRect(0, 0, size.columns, size.rows);
			g.imageSmoothingQuality = 'high';
			g.drawImage(image, 0, 0, size.columns, size.rows);
			text = characterArt(
				g.getImageData(0, 0, size.columns, size.rows).data,
				size.columns,
				shades,
				contrast
			);
		} catch (e) {
			error = problem(e, 'Could not sample the image. Try another one.');
		} finally {
			canvas.width = canvas.height = 0;
		}
	});
</script>

<Workspace>
	<StillPicker {source} {accept} label={tr('image')} title={tr('Add a picture')} />
	{#if source.image}
		<p class="hint">
			{tr(
				'{value}. Transparency is placed over white. Keep line wrapping off in your text editor.',
				{ value: limits() }
			)}
		</p>
		<div class="split">
			<section class="card panel" aria-label={tr('Monospaced preview')}>
				<h2>{tr('Text art')}</h2>
				{#if error}
					<p role="alert">{tr(error)}</p>
				{:else if size && !('error' in size) && text}
					<TextOutput
						label={tr('{columns} characters × {rows} lines', {
							columns: size.columns,
							rows: size.rows
						})}
						format="TXT"
						name="image-art.txt"
						{text}
					/>
				{:else}
					<p class="hint">{tr('Choose an image to preview the text.')}</p>
				{/if}
			</section>
			<section class="card panel" aria-label={tr('Text settings')}>
				<label>
					{tr('Width in characters')}<input
						class="input"
						type="number"
						min="8"
						max="240"
						bind:value={columns}
					/>
				</label>
				<label>
					{tr('Character palette')}
					<select class="input" bind:value={palette}>
						<option value="@%#*+=-:. ">{tr('ASCII · ten shades')}</option>
						<option value="█▓▒░ ">{tr('Blocks')}</option><option value="10">{tr('Binary')}</option>
						<option value="">{tr('Custom ASCII')}</option>
					</select>
				</label>
				{#if !palette}
					<label>
						{tr('Dark to light')}<input
							dir="ltr"
							class="input mono"
							maxlength="32"
							spellcheck="false"
							autocomplete="off"
							bind:value={custom}
						/>
					</label>
				{/if}
				<label>
					{tr('Contrast · {contrast}%', { contrast })}<input
						type="range"
						min="25"
						max="300"
						bind:value={contrast}
					/>
				</label>
				<label class="check">
					<input type="checkbox" bind:checked={inverse} />{tr('Reverse shades')}
				</label>
			</section>
		</div>
	{/if}
</Workspace>
