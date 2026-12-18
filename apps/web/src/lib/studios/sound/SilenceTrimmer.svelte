<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { Recording, TrimSettings } from '@tiffin/tools/lib/sound';
	import type { Intake } from './job.svelte.js';
	import RecordingInput from './RecordingInput.svelte';
	import EditPreview from './EditPreview.svelte';

	let { takeFiles, accept }: Intake = $props();
	const defaults: TrimSettings = {
		kind: 'trim',
		threshold: -40,
		minimumMs: 300,
		marginMs: 50,
		ends: false
	};
	let trim = $state({ ...defaults });
	const settings = $derived({ ...trim });
</script>

<RecordingInput {takeFiles} {accept} onreset={() => (trim = { ...defaults })}>
	{#snippet children(clip: Recording)}
		<section class="card panel" aria-label={tr('Pause detection')}>
			<h2>{tr('Find quiet pauses')}</h2>
			<p class="hint">
				{tr(
					'A pause stays below the peak threshold in every channel, in 10 ms blocks. Lower the threshold to protect quiet speech. Shorter gaps stay intact.'
				)}
			</p>
			<div class="pair">
				<label>
					{tr('Threshold: {threshold} dBFS', { threshold: trim.threshold })}
					<input type="range" min="-80" max="-10" bind:value={trim.threshold} />
				</label>
				<label>
					{tr('Minimum pause: {minimumMs} ms', { minimumMs: trim.minimumMs })}
					<input type="range" min="50" max="2000" step="10" bind:value={trim.minimumMs} />
				</label>
				<label>
					{tr('Margin beside each sound: {marginMs} ms', { marginMs: trim.marginMs })}
					<input type="range" min="0" max="500" step="10" bind:value={trim.marginMs} />
				</label>
				<label class="check">
					<input type="checkbox" bind:checked={trim.ends} />
					{tr('Also trim the start and end')}
				</label>
			</div>
			<p class="hint">
				{tr(
					'Internal pauses keep two margins. The beginning and end are left alone unless you select them too, in which case each keeps one margin.'
				)}
			</p>
			{#key settings}<EditPreview {clip} {settings} />{/key}
		</section>
	{/snippet}
</RecordingInput>
