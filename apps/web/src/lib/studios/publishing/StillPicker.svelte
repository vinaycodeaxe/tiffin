<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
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
	title={tr('{label} input', { label })}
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
				{source.image ? tr('Replace') : tr('Choose')}
				{label}
			</Button>
			<span role="status" class="hint">
				{#if source.loading}
					{tr('Opening…')}
				{:else if source.image}
					{tr('{name} · {width} × {height} px', {
						name: source.name,
						width: source.image.width,
						height: source.image.height
					})}
				{:else}
					{paste ? tr('Drop or paste here') : tr('Drop here')}
				{/if}
			</span>
			{#if source.loading || source.image || source.error}
				<Button size="sm" variant="ghost" icon="x" onclick={() => source.clear()}>
					{source.loading ? tr('Cancel') : tr('Clear')}
					{label}
				</Button>
			{/if}
		</div>
	{/snippet}
</DropZone>
{#if source.error}<p role="alert">{tr(source.error)}</p>{/if}

<style>
	.pick {
		padding: var(--s-3);
	}
	.pick span {
		flex: 1 1 9rem;
		overflow-wrap: anywhere;
	}
</style>
