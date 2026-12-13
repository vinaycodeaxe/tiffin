<script lang="ts">
	import { icons } from './icons';

	let {
		name,
		size = 20,
		stroke = 1.75,
		label
	}: { name: string; size?: number; stroke?: number; label?: string } = $props();
	const Cmp = $derived(icons[name] ?? icons['file']!);
</script>

{#if label}
	<span class="icon" role="img" aria-label={label}>
		<Cmp {size} strokeWidth={stroke} aria-hidden="true" />
	</span>
{:else}
	<Cmp {size} strokeWidth={stroke} aria-hidden="true" />
{/if}

<style>
	.icon {
		display: inline-flex;
	}
</style>
