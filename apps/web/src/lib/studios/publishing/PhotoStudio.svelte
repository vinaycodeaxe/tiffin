<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import type { SafeSettings } from '#lib/stores/tool-settings.js';
	import ToolSettings from '#lib/ui/ToolSettings.svelte';
	import PhotoEditor from './PhotoEditor.svelte';
	import StillPicker from './StillPicker.svelte';
	import { limits, StillSlot, type Intake } from './stills.svelte.js';
	import Workspace from './Workspace.svelte';

	let { takeFiles, accept }: Intake = $props();
	const source = new StillSlot({ need: 'download' });
	let chosen = $state<'png' | 'jpeg'>();
	/** A photo comes back in its own format, unless the person wants another. */
	const format = $derived(chosen ?? (source.file?.type === 'image/jpeg' ? 'jpeg' : 'png'));
	/** The file has more pixels than the preview. */
	const larger = $derived((source.used?.width ?? 0) > (source.image?.width ?? 0));

	onMount(() => {
		const files = takeFiles();
		if (files.length) void source.open(files);
		return () => source.clear();
	});
</script>

<Workspace>
	<StillPicker {source} {accept} label={tr('photo')} title={tr('Add a photo')} />
	{#if source.image}
		<p class="hint">
			{tr('{value}. Replacing or clearing the photo also clears your edits.', { value: limits() })}
		</p>
		{#key source.image}
			<PhotoEditor {source} image={source.image} {format} />
		{/key}
	{/if}
	<!-- Hidden, not removed: a saved format applies once, not again with every photo. -->
	<div hidden={!source.image}>
		<section class="card panel" aria-label={tr('Export settings')}>
			<div class="row">
				<label>
					{tr('Flattened format')}
					<select class="input" bind:value={() => format, (value) => (chosen = value)}>
						<option value="png">{tr('PNG · lossless')}</option>
						<option value="jpeg">{tr('JPEG · smaller')}</option>
					</select>
				</label>
				<p class="hint">
					{#if format === 'jpeg'}
						{tr('White behind transparency. JPEG compression can change pixels.')}
					{:else if !larger}
						{tr('Keep transparency and the exact preview pixels.')}
					{/if}
				</p>
			</div>
			<ToolSettings
				tool="image.photo-editor"
				label={tr('the export format')}
				values={{ format }}
				onrestore={(s: SafeSettings) => {
					if (s.format === 'png' || s.format === 'jpeg') chosen = s.format;
				}}
			/>
		</section>
	</div>
</Workspace>
