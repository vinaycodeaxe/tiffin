<script lang="ts">
	import { uiLabel } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Chip from '#lib/ui/Chip.svelte';
	import Workspace from '../publishing/Workspace.svelte';

	const features = [
		[uiLabel('Web workers'), 'Worker' in window, uiLabel('Run tasks separately from the page.')],
		[
			'WebAssembly',
			'WebAssembly' in window,
			uiLabel('Use compiled engines for local file conversions.')
		],
		[
			uiLabel('Offscreen canvas'),
			'OffscreenCanvas' in window,
			uiLabel('Draw and process images outside the visible canvas.')
		],
		[
			uiLabel('Video decoding'),
			'VideoDecoder' in window,
			uiLabel('Read video frames with WebCodecs. Specific formats may vary.')
		],
		[
			uiLabel('Service workers'),
			'serviceWorker' in navigator,
			uiLabel('Let a website keep tools available offline.')
		],
		[
			uiLabel('Compression streams'),
			'CompressionStream' in window,
			uiLabel('Compress data a piece at a time.')
		],
		[
			uiLabel('Native dialogs'),
			'HTMLDialogElement' in window,
			uiLabel('Open a modal with built-in keyboard navigation.')
		],
		[
			uiLabel('CSS grid'),
			CSS.supports('display', 'grid'),
			uiLabel('Lay out content in rows and columns.')
		]
	] as const;
</script>

<Workspace>
	<section class="card panel" aria-label={tr('Local browser features')}>
		<h2>{tr('Available on this page')}</h2>
		<p class="hint">
			{tr(
				'This checks only the presence of built-in features, not permissions, storage, performance or individual codecs. Page settings and browser policies can still prevent use. No device details are collected and no other browser is tested.'
			)}
		</p>
		<div class="pair">
			{#each features as [name, present, help] (name)}
				<div class="tile">
					<div class="row between">
						<strong>{tr(name)}</strong>
						<Chip tone={present ? 'local' : 'neutral'}>
							{present ? tr('Supported') : tr('Not detected')}
						</Chip>
					</div>
					<p class="hint">{tr(help)}</p>
				</div>
			{/each}
		</div>
	</section>
</Workspace>

<style>
	.tile p {
		margin-top: var(--s-2);
	}
</style>
