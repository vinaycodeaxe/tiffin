<script lang="ts">
	import type { Snippet } from 'svelte';
	import { formatBytes } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Icon from '#lib/ui/Icon.svelte';
	import type { OfficeLook } from './office-look.js';

	interface Props {
		size: { download: number; disk: number };
		look: OfficeLook;
		children: Snippet;
	}
	/** The Office engine's card. The page is built with it, so nothing moves when the engine's code comes. */
	let { size, look, children }: Props = $props();
</script>

<section
	class="engine"
	class:ready={look.ready}
	class:checked={look.checked}
	aria-labelledby="office-engine-h"
	aria-busy={look.busy}
>
	<h3 id="office-engine-h">
		<Icon name={look.ready ? 'circle-check' : 'package'} size={16} />
		{look.lite ? tr('Lite engine') : tr('Office engine')}
	</h3>
	{#if look.offer}
		<p>
			{tr(
				'LibreOffice for your browser: {download} to download once ({disk} on this device), then it works offline. Your files never leave your device.',
				{ download: formatBytes(size.download), disk: formatBytes(size.disk) }
			)}
		</p>
	{/if}
	{@render children()}
</section>

<style>
	.engine {
		display: grid;
		align-content: start;
		gap: 8px;
		padding: 12px;
		border-radius: 12px;
		background: var(--tile);
		border: 1px solid var(--line);
		font-size: var(--fs-14);
	}
	/* Room for the download button, until it's known whether there is one. */
	.engine:not(.checked) {
		min-height: 178px;
	}
	@media (pointer: coarse) {
		.engine:not(.checked) {
			min-height: 186px;
		}
	}
	.ready {
		background: var(--local-soft);
		border-color: transparent;
	}
	h3 {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: var(--fs-14);
		margin: 0;
	}
	.engine :global(p) {
		margin: 0;
	}
</style>
