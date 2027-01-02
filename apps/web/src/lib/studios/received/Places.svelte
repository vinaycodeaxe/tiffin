<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { readable } from '@tiffin/tools/security/macros/code';
	import type { Place } from '@tiffin/tools/security/macros/meaning';

	let {
		places,
		names,
		few = Infinity,
		onpick
	}: {
		places: Place[];
		/** What each module is called on the page. */
		names: string[];
		/** How many are shown at first. */
		few?: number;
		onpick: (place: Place, from: HTMLElement) => void;
	} = $props();
</script>

{#snippet list(shown: Place[])}
	<ul>
		{#each shown as place, i (i)}
			<li>
				<button type="button" onclick={(event) => onpick(place, event.currentTarget)}>
					<span>
						{tr('{name}, line {line}', { name: names[place.module] ?? '', line: place.line })}
					</span>
					<code dir="ltr">{readable(place.code)}</code>
				</button>
			</li>
		{/each}
	</ul>
{/snippet}

{@render list(places.slice(0, few))}
{#if places.length > few}
	<details>
		<summary>{tr('and {count} more', { count: places.length - few })}</summary>
		{@render list(places.slice(few))}
	</details>
{/if}

<style>
	ul {
		display: grid;
		gap: var(--s-1);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	button {
		display: grid;
		gap: 2px;
		width: 100%;
		min-height: 44px;
		padding: var(--s-2) var(--s-3);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		background: none;
		color: var(--text);
		font: inherit;
		text-align: start;
		cursor: pointer;
	}
	button:hover {
		border-color: var(--muted);
		background: var(--tile);
	}
	span {
		color: var(--muted);
		font-size: var(--fs-12);
	}
	code {
		overflow: hidden;
		font-family: var(--font-mono);
		font-size: var(--fs-12);
		text-align: start;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	summary {
		font-size: var(--fs-14);
	}
	@media (forced-colors: active) {
		button:hover {
			outline: 1px solid;
		}
	}
</style>
