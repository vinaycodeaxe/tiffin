<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { checks } from '#lib/checks.js';
	import { link } from '#lib/paths.js';
	import { SITE } from '#lib/site.js';
</script>

<!-- Three of them in short. The Privacy center has them all, with links to their results. -->
{#if SITE.checked}
	<ul class="container" aria-label={tr('Independent checks')}>
		{#each checks as { id, name, result } (id)}
			{#if id === 'mozilla'}
				<li><strong translate="no" dir="ltr">{result}</strong> {tr('Mozilla security test')}</li>
			{:else if id === 'google'}
				<li><strong>{tr('No unsafe content')}</strong> <span translate="no">{name}</span></li>
			{:else if id === 'blacklight'}
				<li><strong>{tr('No ad trackers')}</strong> <span translate="no">Blacklight</span></li>
			{/if}
		{/each}
		<li><a href={link('/privacy#checks')}>{tr('See all checks')}</a></li>
	</ul>
{/if}

<style>
	ul {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 2px var(--s-4);
		margin-block: var(--s-3) 0;
		list-style: none;
		color: var(--muted);
		font-size: var(--fs-12);
		line-height: var(--lines, 1.5);
		text-align: center;
	}
	strong {
		color: var(--text);
		font-weight: 600;
	}
	/* 44 px tall for fingers, without moving anything. */
	@media (pointer: coarse) {
		a {
			padding-block: 15px;
		}
	}
	@media (width >= 720px) {
		ul {
			gap: var(--s-1) var(--s-5);
			margin-block-start: var(--s-5);
			font-size: var(--fs-14);
		}
	}
</style>
