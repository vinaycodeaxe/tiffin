<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { link } from '#lib/paths.js';
	import { SITE } from '#lib/site.js';
	import Icon from './Icon.svelte';
</script>

<!-- The one place a tool's or recipe's page says this. The header counts what is sent. -->
<div class="no-print">
	<Icon name="shield-check" size={16} />
	<p>
		{tr('Runs on your device')} · {tr('No upload')}
		{#if SITE.checked}· <a href={link('/privacy#checks')}>{tr('Independent checks')}</a>{/if}
	</p>
</div>

<style>
	div {
		display: flex;
		align-items: baseline;
		gap: 7px;
		color: var(--local);
		font-size: var(--fs-14);
	}
	div > :global(svg) {
		flex: none;
		translate: 0 3px;
	}
	/* 44 px tall for fingers, without moving anything. */
	@media (pointer: coarse) {
		a {
			padding-block: 12px;
		}
	}
</style>
