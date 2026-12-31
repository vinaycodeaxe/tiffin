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
		{#if SITE.checked}
			<span>·</span><br />
			<a href={link('/privacy#checks')}>{tr('Independent checks')}</a>
		{/if}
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
	/* Otherwise Safari makes this only as wide as what follows the break. */
	p {
		flex: 1;
	}
	br {
		display: none;
	}
	/* The link has a line of its own where all of it wouldn't fit into one in every language. If that depended on the
	   words, everything below would move when the site's font arrives. */
	@media (width < 600px) {
		span {
			display: none;
		}
		br {
			display: inline;
		}
	}
	/* 44 px tall for fingers, without moving anything. */
	@media (pointer: coarse) {
		a {
			padding-block: 14px;
		}
	}
</style>
