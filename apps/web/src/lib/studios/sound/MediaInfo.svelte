<script lang="ts">
	import { ltr, tr } from '#lib/i18n/messages.svelte.js';
	import type { MediaReport } from '@tiffin/tools/media/recording';
	import type { Intake } from './job.svelte.js';
	import RecordingInput from './RecordingInput.svelte';

	let { takeFiles, accept }: Intake = $props();
	const duration = (value: number | null) =>
		value === null ? 'Unavailable' : `${value.toFixed(3)} s`;
</script>

<RecordingInput {takeFiles} {accept}>
	{#snippet report(info: MediaReport)}
		<section class="card panel" aria-label={tr('Media details')}>
			<h2>{info.format} · <bdi dir="ltr">{duration(info.seconds)}</bdi></h2>
			<p class="hint">
				{tr(
					info.streams.length === 1
						? 'Read-only · {count} recognised stream. Values come from the file, not your playback device.'
						: 'Read-only · {count} recognised streams. Values come from the file, not your playback device.',
					{ count: info.streams.length }
				)}
			</p>
			<div class="pair">
				{#each info.streams as stream, i (i)}
					<section class="tile">
						<h3>{tr('Stream {index} · {type}', { index: i + 1, type: tr(stream.type) })}</h3>
						<dl>
							<dt>{tr('Codec')}</dt>
							<dd>{stream.codec ?? tr('Unavailable')}</dd>
							<dt>{tr('Duration')}</dt>
							<dd><bdi dir="ltr">{duration(stream.seconds)}</bdi></dd>
							{#if stream.type === 'audio'}
								<dt>{tr('Channels')}</dt>
								<dd>{stream.channels ?? tr('Unavailable')}</dd>
								<dt>{tr('Source sample rate')}</dt>
								<dd>
									{stream.rate ? ltr(`${stream.rate.toLocaleString('en')} Hz`) : tr('Unavailable')}
								</dd>
							{:else if stream.type === 'video'}
								<dt>{tr('Display dimensions')}</dt>
								<dd>
									{stream.width && stream.height
										? tr('{width} × {height} px', { width: stream.width, height: stream.height })
										: tr('Unavailable')}
								</dd>
							{/if}
						</dl>
					</section>
				{:else}
					<p>{tr('Stream details unavailable.')}</p>
				{/each}
			</div>
		</section>
		<section class="card panel" aria-label={tr('Text tags')}>
			<h2>{tr('Text tags')}</h2>
			{#if info.tags?.length}
				<dl>
					{#each info.tags as [key, value], i (i)}
						<dt><bdi>{tr(key)}</bdi></dt>
						<dd><bdi>{value}</bdi></dd>
					{/each}
				</dl>
			{:else}
				<p>
					{info.tags ? tr('No recognised text tags found.') : tr('Tags unavailable for this file.')}
				</p>
			{/if}
			<p class="hint">
				{tr(
					'Up to 40 text values, 512 characters each. Artwork, binary attachments and unrecognised fields aren’t shown. This does not prove the file is free of metadata.'
				)}
			</p>
		</section>
	{/snippet}
</RecordingInput>

<style>
	dl {
		display: grid;
		grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
		gap: var(--s-2);
		overflow-wrap: anywhere;
		margin-block: var(--s-3) 0;
	}
	dd {
		margin: 0;
	}
	dt {
		color: var(--muted);
	}
</style>
