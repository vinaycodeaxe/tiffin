<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { checks } from '#lib/checks.js';
	import { SITE } from '#lib/site.js';
	import Icon from './Icon.svelte';

	const site = new URL(SITE.url).host;
</script>

<section class="card" id="checks" aria-labelledby="checks-h">
	<h2 id="checks-h"><Icon name="clipboard-check" size={20} /> {tr('Checked by others')}</h2>
	<p>
		{tr(
			'Independent tests of {site}. Each link shows the current result. Some tests take a few minutes.',
			{ site }
		)}
		{tr("These services test websites. They don't endorse Tiffin.")}
	</p>
	<ul>
		{#each checks as { id, name, url, result } (id)}
			<li>
				<!-- Grades keep their order in languages that are written from right to left. -->
				<span class="result" translate="no" dir="ltr">
					{#if result === 'safe'}<Icon name="check" size={18} />{:else}{result}{/if}
				</span>
				<div>
					<span class="what">
						<strong id="check-{id}" translate="no">{name}</strong>
						{#if id === 'mozilla'}
							{tr('Security settings of this site')}
						{:else if id === 'google'}
							{tr('No unsafe content found')}
						{:else if id === 'blacklight'}
							{tr('No ad trackers found')}
						{:else}
							{tr('Encrypted connection')}
						{/if}
					</span>
					<a
						id="see-{id}"
						href={url}
						target="_blank"
						rel="noopener noreferrer"
						aria-labelledby="see-{id} check-{id}"
					>
						{tr('See the result')}
					</a>
				</div>
			</li>
		{/each}
	</ul>
</section>

<style>
	section {
		display: grid;
		align-content: start;
		gap: var(--s-3);
		padding: var(--s-5);
		box-shadow: none;
	}
	h2 {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: var(--fs-20);
	}
	p,
	.what {
		color: var(--muted);
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		align-items: center;
		gap: var(--s-3);
		padding-block: var(--s-3);
		border-block-start: 1px solid var(--line);
	}
	li:last-child {
		padding-block-end: 0;
	}
	.result {
		display: grid;
		place-items: center;
		inline-size: 52px;
		block-size: 34px;
		border-radius: 10px;
		background: var(--primary-soft);
		color: var(--accent);
		font-weight: 650;
	}
	/* Without room beside the name, the link goes below it. */
	li > div {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 2px var(--s-3);
	}
	.what {
		display: grid;
		flex: 1 1 130px;
		min-inline-size: 0;
		font-size: var(--fs-14);
	}
	strong {
		color: var(--text);
		font-size: var(--fs-16);
	}
	a {
		font-size: var(--fs-14);
	}
	@media (pointer: coarse) {
		a {
			padding-block: 12px;
		}
	}
</style>
