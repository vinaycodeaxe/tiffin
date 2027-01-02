<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';

	/** The shop's code before and after a repair. Lines that changed have a sign, not only a colour. */
	let { before, after }: { before: string; after: string } = $props();
	const lines = (text: string, other: string, sign: string) =>
		text.split('\n').map((line) => ({ line, sign: other.split('\n').includes(line) ? ' ' : sign }));
	const sides = $derived([
		{ name: tr('Before the repair'), kind: 'gone', lines: lines(before, after, '−') },
		{ name: tr('After the repair'), kind: 'new', lines: lines(after, before, '+') }
	]);
</script>

<div class="pair">
	{#each sides as { name, kind, lines } (kind)}
		<div>
			<h4>{name}</h4>
			<pre dir="ltr" lang="en">{#each lines as { line, sign }, i (i)}<span
						class={sign.trim() && kind}>{`${sign} ${line}\n`}</span
					>{/each}</pre>
		</div>
	{/each}
</div>

<style>
	h4 {
		margin-bottom: var(--s-1);
		font-size: var(--fs-14);
		color: var(--muted);
	}
	pre {
		margin: 0;
		padding: var(--s-3) 0;
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		background: var(--tile);
		font: var(--fs-14) / 1.7 var(--font-mono);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		text-align: start;
		overflow: hidden;
	}
	span {
		display: block;
		padding-inline: calc(var(--s-3) + 2ch) var(--s-3);
		text-indent: -2ch;
	}
	.gone {
		background: var(--danger-soft);
		box-shadow: inset 3px 0 0 var(--danger);
	}
	.new {
		background: var(--local-soft);
		box-shadow: inset 3px 0 0 var(--local);
	}
</style>
