<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';

	/** How common each letter is in a text, beside a language. Uneven letters give a simple cipher away. */
	let { own, usual, language }: { own: number[]; usual?: number[]; language: string } = $props();
	const AZ = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
	const top = $derived(Math.max(...own, ...(usual ?? [])));
	const common = $derived(
		own
			.map((share, i) => ({ share, letter: AZ[i]! }))
			.sort((a, b) => b.share - a.share)
			.slice(0, 5)
			.map(({ share, letter }) => `${letter} ${Math.round(share * 100)} %`)
			.join(', ')
	);
</script>

<figure>
	<div class="chart" dir="ltr" aria-hidden="true">
		{#each own as share, i (i)}
			<div class="bar">
				<span class="own" style:height="{(share / top) * 100}%"></span>
				{#if usual}<span class="usual" style:height="{(usual[i]! / top) * 100}%"></span>{/if}
			</div>
		{/each}
		{#each AZ as letter (letter)}<small>{letter}</small>{/each}
	</div>
	<figcaption>
		<span>{tr('Most common letters: {letters}', { letters: common })}</span>
		{#if usual}<span class="key"><i></i> {tr('This text')}</span>
			<span class="key line"><i></i> {language}</span>{/if}
	</figcaption>
</figure>

<style>
	figure {
		display: grid;
		gap: var(--s-2);
		margin: 0;
	}
	.chart {
		display: grid;
		grid-template-columns: repeat(26, minmax(0, 1fr));
		gap: 2px;
	}
	.bar {
		position: relative;
		height: 96px;
		border-bottom: 1px solid var(--line-strong);
	}
	.own,
	.usual {
		position: absolute;
		inset-inline: 0;
		bottom: 0;
	}
	.own {
		background: var(--accent);
		opacity: 0.75;
		border-radius: 2px 2px 0 0;
	}
	.usual {
		border-top: 2px solid var(--text);
	}
	small {
		text-align: center;
		font: 10px var(--font-label-mono);
		color: var(--muted);
	}
	figcaption {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-1) var(--s-4);
		font-size: var(--fs-14);
		color: var(--muted);
	}
	.key {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	i {
		width: 12px;
		height: 12px;
		background: var(--accent);
		opacity: 0.75;
		border-radius: 2px;
	}
	.line i {
		height: 2px;
		background: var(--text);
		opacity: 1;
	}
</style>
