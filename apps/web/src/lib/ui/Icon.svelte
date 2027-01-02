<script lang="ts">
	import { browser, dev } from '$app/env';
	import sprite from '../../../.svelte-kit/tiffin/ui.svg';
	import { icons } from './icons';

	let {
		name,
		size = 20,
		stroke = 1.75,
		label
	}: { name: string; size?: number; stroke?: number; label?: string } = $props();
	// The list grows with the tools, so what people load comes without it.
	const id = $derived((browser && !dev) || icons.has(name) ? name : 'file');
</script>

<svg
	class="lucide-{id}"
	width={size}
	height={size}
	stroke-width={stroke}
	role={label ? 'img' : undefined}
	aria-label={label}
	aria-hidden={label ? undefined : true}
>
	<use href="{sprite}#{id}" />
</svg>
