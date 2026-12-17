<script lang="ts">
	import { onMount } from 'svelte';
	import type { SafeSettings } from '#lib/stores/tool-settings.js';
	import ToolSettings from '#lib/ui/ToolSettings.svelte';
	import PhotoEditor from './PhotoEditor.svelte';
	import StillPicker from './StillPicker.svelte';
	import { limits, StillSlot, type Intake } from './stills.svelte.js';
	import Workspace from './Workspace.svelte';

	let { takeFiles, accept }: Intake = $props();
	const source = new StillSlot();
	let format = $state<'png' | 'jpeg'>('png');

	onMount(() => {
		const files = takeFiles();
		if (files.length) void source.open(files);
		return () => source.clear();
	});
</script>

<Workspace>
	<StillPicker {source} {accept} label="photo" />
	<p class="hint">{limits()}. Replacing or clearing the photo also clears your edits.</p>
	{#if source.image}
		{#key source.image}
			<PhotoEditor image={source.image} {format} />
		{/key}
	{/if}
	<section class="card panel" aria-label="Export settings">
		<div class="row">
			<label>
				Flattened format
				<select class="input" bind:value={format}>
					<option value="png">PNG · lossless</option>
					<option value="jpeg">JPEG · smaller</option>
				</select>
			</label>
			<p class="hint">
				{format === 'png'
					? 'Keep transparency and the exact preview pixels.'
					: 'White behind transparency. JPEG compression can change pixels.'}
			</p>
		</div>
		<ToolSettings
			tool="image.photo-editor"
			label="the export format"
			values={{ format }}
			onrestore={(s: SafeSettings) => {
				if (s.format === 'png' || s.format === 'jpeg') format = s.format;
			}}
		/>
	</section>
</Workspace>
