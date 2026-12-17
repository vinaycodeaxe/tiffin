<script lang="ts">
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import FileThumb from '#lib/ui/FileThumb.svelte';
	import type { StillSlot } from './stills.svelte.js';

	let {
		source,
		label,
		accept,
		paste = true,
		onfiles
	}: {
		source: StillSlot;
		label: string;
		accept: string[];
		paste?: boolean;
		onfiles?: (files: File[]) => void;
	} = $props();
</script>

<DropZone
	{accept}
	{paste}
	title="{label} input"
	onfiles={onfiles ?? ((list: File[]) => void source.open(list))}
	onreject={(message: string) => {
		source.clear();
		source.error = message;
	}}
>
	{#snippet children(choose)}
		<div class="row pick">
			{#if source.preview}<FileThumb file={source.preview} />{/if}
			<Button icon="image-plus" onclick={choose}>
				{source.image ? 'Replace' : 'Choose'}
				{label}
			</Button>
			<span role="status" class="hint">
				{#if source.loading}
					Opening…
				{:else if source.image}
					{source.name} · {source.image.width} × {source.image.height} px
				{:else}
					{paste ? 'Drop or paste here' : 'Drop here'}
				{/if}
			</span>
			{#if source.loading || source.image || source.error}
				<Button size="sm" variant="ghost" icon="x" onclick={() => source.clear()}>
					{source.loading ? 'Cancel' : 'Clear'}
					{label}
				</Button>
			{/if}
		</div>
	{/snippet}
</DropZone>
{#if source.error}<p role="alert">{source.error}</p>{/if}

<style>
	.pick {
		padding: var(--s-3);
	}
	.pick span {
		flex: 1 1 9rem;
		overflow-wrap: anywhere;
	}
</style>
