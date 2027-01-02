<script lang="ts">
	import type { UiMessage } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import { endOf, type Told } from './told.js';

	let {
		id,
		told,
		unseen = false,
		leads,
		icon = 'list',
		onopen
	}: {
		/** Of the heading, so that the keyboard can be sent there. */
		id: string;
		told: Told[];
		/** Something couldn't be read, so it isn't called harmless. */
		unseen?: boolean | UiMessage;
		/** Where the button under each of them leads. */
		leads: UiMessage;
		icon?: string;
		onopen: (index: number) => void;
	} = $props();
</script>

<section class="card pane" aria-labelledby={id}>
	<h2 {id} tabindex="-1">{tr('Worth a look')}</h2>
	{#if told.length}
		<ul>
			{#each told as { title, hint, evidence }, i (i)}
				<li>
					<h3>{tr(title)}</h3>
					{#each evidence.filter(Boolean) as line, n (n)}
						<p class="mono"><bdi dir="ltr">{line}</bdi></p>
					{/each}
					<p class="muted">{tr(hint)}</p>
					<Button
						size="sm"
						variant="ghost"
						{icon}
						aria-label="{tr(leads)}: {tr(title)}"
						onclick={() => onopen(i)}
					>
						{tr(leads)}
					</Button>
				</li>
			{/each}
		</ul>
	{/if}
	{#if unseen || !told.length}<p class:warning={!!unseen}>{tr(endOf(unseen))}</p>{/if}
</section>

<style>
	ul {
		display: grid;
		gap: var(--s-4);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: grid;
		justify-items: start;
		gap: var(--s-1);
		padding-inline-start: var(--s-3);
		border-inline-start: 3px solid var(--line-strong);
		font-size: var(--fs-14);
	}
	p {
		overflow-wrap: anywhere;
	}
	li :global(.btn) {
		margin-inline-start: calc(-1 * var(--s-2));
	}
</style>
