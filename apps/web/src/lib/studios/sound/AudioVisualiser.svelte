<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { Recording } from '@tiffin/tools/lib/sound';
	import type { Intake } from './job.svelte.js';
	import RecordingInput from './RecordingInput.svelte';
	import Plot from './Plot.svelte';
	import Puzzle from './Puzzle.svelte';

	let { takeFiles, accept }: Intake = $props();
</script>

<RecordingInput {takeFiles} {accept} puzzle>
	{#snippet children(clip: Recording, practice: boolean)}
		{#if practice}
			<p>
				{tr(
					'Find the four-letter word in the spectrogram. You can solve it without playing any sound.'
				)}
			</p>
		{/if}
		<Plot {clip} />
		{#if practice}<Puzzle />{/if}
	{/snippet}
</RecordingInput>
