<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { plainSigns, source, type ShopPage } from '@tiffin/tools/security/lab/page';
	import Flagged from './Flagged.svelte';

	/** The HTML that a real shop would have sent. Values of hidden fields can be changed, as in developer tools. */
	interface Props {
		page: ShopPage;
		typed: Record<string, string>;
		onflag: (flag: string) => void;
	}
	let { page, typed = $bindable(), onflag }: Props = $props();
	const lines = $derived(source(page));
</script>

<div class="source" role="group" aria-label={tr('Source code')}>
	{#each lines as line, i (i)}
		<div>
			{#each line as { text, kind, box }, j (j)}{#if box}<input
						class="input"
						aria-label={tr('Value of {name}', { name: box })}
						autocomplete="off"
						spellcheck="false"
						maxlength="40"
						size={Math.max(4, (typed[box] ?? '').length)}
						bind:value={() => typed[box] ?? '', (value: string) => (typed[box] = plainSigns(value))}
					/>{:else}<span class={kind}><Flagged {text} {onflag} /></span>{/if}{/each}
		</div>
	{/each}
</div>

<style>
	.source {
		font: var(--fs-14) / 1.7 var(--font-mono);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.source > div {
		padding-inline-start: 2ch;
		text-indent: -2ch;
	}
	.source > div > :global(*) {
		text-indent: 0;
	}
	.tag {
		color: var(--local);
	}
	.memo {
		color: var(--muted);
		font-style: italic;
	}
	input.input {
		display: inline-block;
		width: auto;
		max-width: 100%;
		min-height: 36px;
		padding: 2px 8px;
		border-style: dashed;
		border-color: var(--accent);
		font: inherit;
		field-sizing: content;
	}
	@media (pointer: coarse) {
		input.input {
			min-height: 44px;
			font-size: var(--fs-16);
		}
	}
</style>
