<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Icon from './Icon.svelte';
</script>

<!-- The one place a tool's or recipe's page says this. The header counts what is sent. -->
<p class="no-print">
	<Icon name="shield-check" size={16} />
	{tr('Runs on your device')} · {tr('No upload')}
</p>

<style>
	p {
		display: flex;
		align-items: baseline;
		gap: 7px;
		color: var(--local);
		font-size: var(--fs-14);
	}
	p > :global(svg) {
		flex: none;
		translate: 0 3px;
	}
</style>
