<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { firstButton, keepFocus } from '#lib/focus.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import FileThumb from '#lib/ui/FileThumb.svelte';
	import { limits, smallerNote, type StillSlot } from './stills.svelte.js';

	let {
		source,
		label,
		title,
		hint = limits(),
		action,
		accept,
		paste = true,
		main,
		onfiles
	}: {
		source: StillSlot;
		label: string;
		/** What to add, where that's what to do first. Otherwise this is one quiet row among the fields. */
		title?: string;
		hint?: string;
		action?: string;
		accept: string[];
		paste?: boolean;
		main?: boolean;
		onfiles?: (files: File[]) => void;
	} = $props();
	let offer = $state<HTMLElement>();
	const first = $derived(!!title && !source.file && !source.loading);
	const note = $derived(smallerNote(source.size, source.used));
</script>

{#snippet row(choose: () => void)}
	<div class="row pick">
		{#if source.preview}<FileThumb file={source.preview} />{/if}
		<Button icon="image-plus" onclick={choose}>
			{source.file ? tr('Replace') : tr('Choose')}
			{label}
		</Button>
		<span role="status" class="hint" class:note>
			{#if source.loading}
				{tr('Opening…')}
			{:else if note}
				<bdi>{source.name}</bdi><br />{note}
			{:else if source.size}
				{tr('{name} · {width} × {height} px', { name: source.name, ...source.size })}
			{:else}
				<span class="with-mouse">{paste ? tr('Drop or paste here') : tr('Drop here')}</span>
			{/if}
		</span>
		{#if source.loading || source.file || source.error}
			<Button size="sm" variant="ghost" icon="x" onclick={() => source.clear()}>
				{source.loading ? tr('Cancel') : tr('Clear')}
				{label}
			</Button>
		{/if}
	</div>
{/snippet}

<DropZone
	{accept}
	{paste}
	{hint}
	{action}
	main={source.shrinkToFit ? false : main}
	variant={first ? 'hero' : 'compact'}
	title={first ? title : tr('{label} input', { label })}
	children={first ? undefined : row}
	onfiles={onfiles ?? ((list: File[]) => void source.open(list))}
	onreject={(message: string) => {
		source.clear();
		source.error = message;
	}}
/>
{#if source.error}<p role="alert">{tr(source.error)}</p>{/if}
{#if source.shrinkToFit}
	<div class="row" bind:this={offer}>
		<Button
			variant={main === false ? 'secondary' : 'primary'}
			onclick={() => {
				const area = offer?.parentElement;
				source.shrinkToFit?.();
				void keepFocus(() => firstButton(area?.querySelector('.drop')));
			}}
		>
			{tr('Shrink to fit')}
		</Button>
	</div>
{/if}

<style>
	.pick {
		padding: var(--s-3);
	}
	.pick span {
		flex: 1 1 9rem;
		overflow-wrap: anywhere;
	}
	@media (max-width: 599px) {
		.pick .note {
			order: 1;
			flex-basis: 100%;
		}
	}
</style>
