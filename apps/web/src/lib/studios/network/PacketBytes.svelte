<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import Button from '#lib/ui/Button.svelte';

	let {
		bytes,
		from,
		to,
		onpick
	}: {
		bytes: Uint8Array;
		/** Marked, unless `from` is negative. */
		from: number;
		to: number;
		/** Somebody wants to know what this byte belongs to. */
		onpick: (at: number) => void;
	} = $props();
	const FIRST = 1536;
	let all = $state(false);
	const shown = $derived(all ? bytes.length : Math.min(bytes.length, FIRST));
	const rows = $derived(Array.from({ length: Math.ceil(shown / 16) }, (_, i) => i * 16));
	const two = (n: number) => n.toString(16).padStart(2, '0');
	const letter = (n: number) => (n > 31 && n < 127 ? String.fromCharCode(n) : '·');
	let box = $state<HTMLElement>();

	$effect(() => {
		if (from < 0 || from >= shown) return;
		// Only the box moves, never the page.
		const row = box?.querySelector<HTMLElement>(`[data-row="${from - (from % 16)}"]`);
		if (!box || !row) return;
		const top = row.offsetTop - box.offsetTop;
		if (top < box.scrollTop || top + row.offsetHeight > box.scrollTop + box.clientHeight)
			box.scrollTop = top - box.clientHeight / 3;
	});
	function pick(event: MouseEvent) {
		const at = (event.target as HTMLElement).dataset.at;
		if (at) onpick(Number(at));
	}
</script>

<!-- What a click does here, the tree beside it does for the keyboard. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
	class="bytes"
	dir="ltr"
	role="region"
	aria-label={tr('Bytes')}
	tabindex="0"
	bind:this={box}
	onclick={pick}
>
	{#each rows as row (row)}
		<div data-row={row}>
			<span class="at" aria-hidden="true">{row.toString(16).padStart(4, '0')}</span>
			<span class="hex">
				{#each bytes.subarray(row, Math.min(row + 16, shown)) as byte, i (i)}<span
						data-at={row + i}
						class:on={row + i >= from && row + i < to}
					>
						{two(byte)}
					</span>{/each}
			</span>
			<span class="text" aria-hidden="true">
				{#each bytes.subarray(row, Math.min(row + 16, shown)) as byte, i (i)}<span
						data-at={row + i}
						class:on={row + i >= from && row + i < to}
					>
						{letter(byte)}
					</span>{/each}
			</span>
		</div>
	{/each}
</div>
{#if shown < bytes.length}
	<Button size="sm" variant="ghost" icon="chevron-down" onclick={() => (all = true)}>
		{tr('Show all {count}', { count: bytes.length.toLocaleString(language.intl) })}
	</Button>
{/if}

<style>
	.bytes {
		position: relative;
		max-height: 30rem;
		overflow: auto;
		padding: var(--s-2);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		background: var(--tile);
		font-family: var(--font-mono);
		font-size: var(--fs-12);
		line-height: 1.7;
	}
	.bytes > div {
		display: flex;
		gap: var(--s-3);
		width: max-content;
	}
	.at {
		color: var(--muted);
		user-select: none;
	}
	.hex {
		display: inline-grid;
		grid-template-columns: repeat(16, 2.6ch);
	}
	.hex span {
		text-align: center;
	}
	.hex span:nth-child(n + 9) {
		position: relative;
		left: 0.7ch;
	}
	.text {
		white-space: pre;
		color: var(--muted);
	}
	.on {
		background: var(--accent);
		color: var(--surface);
	}
	/* Half as wide, so that nobody has to scroll sideways. */
	@media (max-width: 560px) {
		.bytes > div {
			gap: var(--s-2);
		}
		.hex {
			grid-template-columns: repeat(8, 2.6ch);
		}
		.hex span:nth-child(n + 9) {
			left: 0;
		}
		.text {
			width: 8ch;
			white-space: break-spaces;
			word-break: break-all;
		}
	}
	@media (max-width: 350px) {
		.bytes {
			font-size: 0.6875rem;
		}
		.hex {
			grid-template-columns: repeat(8, 2.4ch);
		}
	}
</style>
