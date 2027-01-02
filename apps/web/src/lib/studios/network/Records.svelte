<script lang="ts" generics="T">
	import { onMount, type Snippet } from 'svelte';
	import { uiLabel, type UiMessage } from '@tiffin/core';
	import { keepFocus } from '#lib/focus.js';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import Pager from '../data/Pager.svelte';
	import { Task } from '../data/task.svelte.js';
	import TaskStatus from '../data/TaskStatus.svelte';
	import type { Found, Listing, Query } from './records.js';

	let {
		title,
		hint,
		sorts,
		few = 6,
		start = '',
		load: read,
		save,
		busy = false,
		row
	}: {
		title: UiMessage;
		hint?: UiMessage;
		sorts: { value: string; label: UiMessage; down: boolean }[];
		/** How many to show at first. 0: all of them, in pages. */
		few?: number;
		/** What it's searched for at first. */
		start?: string;
		busy?: boolean;
		row: Snippet<[T]>;
	} & Listing<T> = $props();

	const SIZE = 25;
	const uid = $props.id();
	const loading = new Task();
	let page = $state.raw<Found<T>>();
	// svelte-ignore state_referenced_locally
	let all = $state(!few);
	// svelte-ignore state_referenced_locally
	let typed = $state(start);
	// svelte-ignore state_referenced_locally
	let search = $state(start);
	// svelte-ignore state_referenced_locally
	let sort = $state(sorts[0]!.value);
	let first = $state(0);
	let heading = $state<HTMLElement>();
	let pause: ReturnType<typeof setTimeout> | undefined;

	const query = (): Query => ({
		search,
		sort,
		down: sorts.find(({ value }) => value === sort)!.down
	});
	async function load(from: number) {
		await loading.run(uiLabel('Reading rows…'), async () => {
			page = await read({ ...query(), from, count: all ? SIZE : few });
			first = from;
		});
	}
	onMount(() => {
		void load(0);
		return () => clearTimeout(pause);
	});
	function find() {
		clearTimeout(pause);
		pause = setTimeout(() => {
			if (search === typed.trim()) return;
			search = typed.trim();
			void load(0);
		}, 250);
	}
	/** The button goes away with what it opens. */
	async function open() {
		all = true;
		await load(0);
		await keepFocus(() => heading, { preventScroll: true });
	}
</script>

{#if !page || page.total || search || !few}
	<section class="card pane records" aria-labelledby={uid}>
		<h3 id={uid} tabindex="-1" bind:this={heading}>
			{tr(title)}
			{#if page}<span class="muted">{page.total.toLocaleString(language.intl)}</span>{/if}
		</h3>
		{#if hint}<p class="hint muted">{tr(hint)}</p>{/if}
		{#if all && ((page?.total ?? 0) > 10 || search)}
			<div class="tools">
				<input
					class="input"
					type="search"
					autocomplete="off"
					spellcheck="false"
					aria-label={tr('Search')}
					placeholder={tr('Search')}
					bind:value={typed}
					oninput={find}
				/>
				{#if sorts.length > 1}
					<select class="input" aria-label={tr('Sort')} bind:value={sort} onchange={() => load(0)}>
						{#each sorts as option (option.value)}
							<option value={option.value}>{tr(option.label)}</option>
						{/each}
					</select>
				{/if}
			</div>
		{/if}
		<ul>
			{#each page?.rows ?? [] as item, i (first + i)}
				<li>{@render row(item)}</li>
			{/each}
		</ul>
		<TaskStatus task={loading} />
		{#if !page}
			<!-- It's on its way. -->
		{:else if !page.total}
			<p class="muted">{tr('No matches')}</p>
		{:else if !all && page.total > few}
			<Button size="sm" variant="ghost" icon="chevron-down" onclick={open}>
				{tr('Show all {count}', { count: page.total.toLocaleString(language.intl) })}
			</Button>
		{:else if all}
			{#if page.total > SIZE}
				<Pager
					{first}
					count={page.rows.length}
					size={SIZE}
					total={page.total}
					disabled={loading.busy}
					onturn={load}
				/>
			{/if}
			<div class="actions">
				<Button size="sm" icon="download" disabled={busy} onclick={() => save(query())}>
					{tr('Save as CSV')}
				</Button>
			</div>
		{/if}
	</section>
{/if}

<style>
	.records {
		display: grid;
		justify-items: start;
		gap: var(--s-2);
		min-width: 0;
		align-content: start;
	}
	h3 span {
		font-weight: 400;
	}
	.tools {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-2);
		width: 100%;
	}
	.tools input {
		flex: 1 1 10rem;
	}
	.tools select {
		flex: 0 1 auto;
	}
	ul {
		width: 100%;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: baseline;
		gap: 2px var(--s-3);
		padding: var(--s-2) 0;
		border-top: 1px solid var(--line);
		font-size: var(--fs-14);
	}
	/* What a row() is made of: a first line that opens something, a figure at its end, and smaller lines below. */
	li :global {
		.main {
			min-width: 0;
			min-height: 24px;
			padding: 0;
			border: 0;
			background: none;
			color: inherit;
			font: inherit;
			font-weight: 600;
			text-align: start;
			overflow-wrap: anywhere;
			cursor: pointer;
		}
		.main:hover {
			text-decoration: underline;
		}
		.side {
			font-variant-numeric: tabular-nums;
			white-space: nowrap;
		}
		.sub {
			grid-column: 1 / -1;
			color: var(--muted);
			overflow-wrap: anywhere;
		}
		.does {
			grid-column: 1 / -1;
			display: flex;
			flex-wrap: wrap;
			gap: var(--s-1);
			margin-inline-start: calc(-1 * var(--s-2));
		}
	}
	@media (pointer: coarse) {
		li :global(.main) {
			min-height: 32px;
		}
	}
</style>
