<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';

	let {
		label,
		options,
		value = $bindable(),
		automatic = false,
		onchange
	}: {
		label: string;
		options: MediaDeviceInfo[];
		value: string;
		/** Offer the browser's own choice as well. */
		automatic?: boolean;
		onchange?: () => void;
	} = $props();
</script>

{#if options.length > (automatic ? 0 : 1)}
	<label>
		{label}
		<select class="input" bind:value {onchange}>
			{#if automatic || !options.some((d) => d.deviceId === value)}
				<option value={automatic ? '' : value}>{tr('Browser default')}</option>
			{/if}
			{#each options as d, i (d.deviceId)}
				<option value={d.deviceId}>{d.label || `${label} ${i + 1}`}</option>
			{/each}
		</select>
	</label>
{/if}
