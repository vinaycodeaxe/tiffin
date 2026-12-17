<script lang="ts">
	import Chip from '#lib/ui/Chip.svelte';
	import Workspace from '../publishing/Workspace.svelte';

	const features = [
		['Web workers', 'Worker' in window, 'Run tasks separately from the page.'],
		['WebAssembly', 'WebAssembly' in window, 'Use compiled engines for local file conversions.'],
		[
			'Offscreen canvas',
			'OffscreenCanvas' in window,
			'Draw and process images outside the visible canvas.'
		],
		[
			'Video decoding',
			'VideoDecoder' in window,
			'Read video frames with WebCodecs. Specific formats may vary.'
		],
		[
			'Service workers',
			'serviceWorker' in navigator,
			'Let a website keep tools available offline.'
		],
		['Compression streams', 'CompressionStream' in window, 'Compress data a piece at a time.'],
		[
			'Native dialogs',
			'HTMLDialogElement' in window,
			'Open a modal with built-in keyboard navigation.'
		],
		['CSS grid', CSS.supports('display', 'grid'), 'Lay out content in rows and columns.']
	] as const;
</script>

<Workspace>
	<section class="card panel" aria-label="Local browser features">
		<h2>Available on this page</h2>
		<p class="hint">
			This checks only the presence of built-in features, not permissions, storage, performance or
			individual codecs. Page settings and browser policies can still prevent use. No device details
			are collected and no other browser is tested.
		</p>
		<div class="pair">
			{#each features as [name, present, help] (name)}
				<div class="tile">
					<div class="row between">
						<strong>{name}</strong>
						<Chip tone={present ? 'local' : 'neutral'}>
							{present ? 'Supported' : 'Not detected'}
						</Chip>
					</div>
					<p class="hint">{help}</p>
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
