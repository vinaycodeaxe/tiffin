<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { channelModes, type EditSettings, type Recording } from '@tiffin/tools/lib/sound';
	import type { Intake } from './job.svelte.js';
	import RecordingInput from './RecordingInput.svelte';
	import EditPreview from './EditPreview.svelte';

	let { takeFiles, accept }: Intake = $props();
	const rates = [0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
	const defaults: EditSettings = {
		kind: 'edit',
		speed: 1,
		tempo: 1,
		pitch: 0,
		channels: 'keep',
		gain: 0,
		reverse: false
	};
	let edit = $state({ ...defaults });
	const settings = $derived({ ...edit });
</script>

<RecordingInput {takeFiles} {accept} onreset={() => (edit = { ...defaults })}>
	{#snippet children(clip: Recording)}
		<section class="card panel" aria-label={tr('Audio edits')}>
			<h2>{tr('Timing & pitch')}</h2>
			<div class="pair">
				<label>
					{tr('Speed (timing and pitch)')}
					<select class="input" bind:value={edit.speed}>
						{#each rates as rate (rate)}<option value={rate}>{rate}×</option>{/each}
					</select>
				</label>
				<label>
					{tr('Tempo (timing only)')}
					<select class="input" bind:value={edit.tempo}>
						{#each rates as rate (rate)}<option value={rate}>{rate}×</option>{/each}
					</select>
				</label>
				<label>
					{tr('Pitch (semitones)')}
					<select class="input" bind:value={edit.pitch}>
						{#each Array.from({ length: 25 }, (_, i) => i - 12) as step (step)}
							<option value={step}>{step > 0 ? '+' : ''}{step}</option>
						{/each}
					</select>
				</label>
				{#if clip.planes.length === 2}
					<label>
						{tr('Channels')}
						<select class="input" bind:value={edit.channels}>
							{#each channelModes as mode (mode.value)}
								<option value={mode.value}>{tr(mode.label)}</option>
							{/each}
						</select>
					</label>
				{/if}
			</div>
			<p class="hint">
				{tr(
					'Speed and tempo multiply. Pitch adds a separate shift: +12 is one octave up. Estimated length: {value} s.',
					{ value: (clip.frames / clip.rate / (edit.speed * edit.tempo)).toFixed(3) }
				)}
			</p>
			<div class="pair">
				<label>
					{tr('Gain: {gain} dB', { gain: edit.gain })}
					<input type="range" min="-24" max="12" bind:value={edit.gain} />
				</label>
				<label class="check">
					<input type="checkbox" bind:checked={edit.reverse} />
					{tr('Reverse audio')}
				</label>
			</div>
			{#key settings}<EditPreview {clip} {settings} />{/key}
		</section>
	{/snippet}
</RecordingInput>
