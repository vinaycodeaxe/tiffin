<script lang="ts">
	import { uiLabel } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Button from './Button.svelte';

	interface Props {
		onfiles: (files: File[]) => void;
		/** Which camera phones open: the back camera for documents, the front one for selfies. */
		facing?: 'environment' | 'user';
		label?: string;
	}

	let { onfiles, facing = 'environment', label = uiLabel('Take a photo') }: Props = $props();
	let input: HTMLInputElement | undefined = $state();
</script>

<Button icon="camera" onclick={() => input?.click()}>{tr(label)}</Button>
<input
	bind:this={input}
	class="visually-hidden"
	type="file"
	accept="image/*"
	capture={facing}
	tabindex="-1"
	aria-hidden="true"
	onchange={(e) => {
		const el = e.currentTarget;
		const list = [...(el.files ?? [])];
		el.value = '';
		if (list.length) onfiles(list);
	}}
/>
