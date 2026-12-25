<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Icon from './Icon.svelte';

	interface Props {
		columns: string[];
		/** Row-major cells. Only the visible window is rendered, so 100k+ rows stay smooth. */
		rows: unknown[][];
		height?: number;
		/** Header click sorting (the parent owns the order). */
		sort?: { col: number; dir: 1 | -1 } | null;
		onsort?: (col: number) => void;
		label?: string;
		/** The number shown for a row, when it isn't its place in `rows`: a page of a longer table, say. */
		numberOf?: (index: number) => number;
	}

	let {
		columns,
		rows,
		height = 420,
		sort = null,
		onsort,
		label = 'Data',
		numberOf = (index) => index + 1
	}: Props = $props();

	const ROW = 34;
	const OVERSCAN = 8;
	let scrollTop = $state(0);
	let el: HTMLDivElement | undefined = $state();

	const start = $derived(Math.max(0, Math.floor(scrollTop / ROW) - OVERSCAN));
	const count = $derived(Math.ceil(height / ROW) + OVERSCAN * 2);
	const visible = $derived(rows.slice(start, start + count));
	const top = $derived(start * ROW);
	const bottom = $derived(Math.max(0, (rows.length - start - visible.length) * ROW));
	const numeric = $derived(
		columns.map((_, c) => {
			let seen = 0;
			for (let r = 0; r < rows.length && seen < 50; r++) {
				const v = rows[r]![c];
				if (v === null || v === undefined || v === '') continue;
				if (typeof v !== 'number') return false;
				seen++;
			}
			return seen > 0;
		})
	);

	$effect(() => {
		// Jump back to the top when the data set changes.
		void rows;
		if (el) el.scrollTop = 0;
		scrollTop = 0;
	});

	function cell(v: unknown): string {
		if (v === null || v === undefined) return '';
		if (typeof v === 'object') return JSON.stringify(v);
		return String(v);
	}
</script>

<!-- Scrollable regions must be keyboard-focusable (WCAG 2.1.1). -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
	class="wrap"
	style:max-height="{height}px"
	bind:this={el}
	onscroll={(e) => (scrollTop = (e.currentTarget as HTMLElement).scrollTop)}
	role="region"
	aria-label={label}
	tabindex="0"
>
	<table aria-rowcount={rows.length + 1}>
		<thead>
			<tr>
				<th class="idx" scope="col"><span class="visually-hidden">{tr('Row')}</span>#</th>
				{#each columns as c, i (i)}
					<th
						scope="col"
						class:num={numeric[i]}
						aria-sort={sort?.col === i ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}
					>
						{#if onsort}
							<button type="button" onclick={() => onsort(i)} title={tr('Sort by {c}', { c })}>
								<bdi>{c}</bdi>
								{#if sort?.col === i}<Icon
										name={sort.dir === 1 ? 'arrow-up' : 'arrow-down'}
										size={14}
									/>{/if}
							</button>
						{:else}
							<bdi>{c}</bdi>
						{/if}
					</th>
				{/each}
			</tr>
		</thead>
		<tbody>
			{#if top > 0}<tr class="spacer" style:height="{top}px" aria-hidden="true">
					<td colspan={columns.length + 1}></td>
				</tr>{/if}
			{#each visible as row, k (start + k)}
				<tr aria-rowindex={start + k + 2}>
					<td class="idx">{numberOf(start + k)}</td>
					{#each columns as _, c (c)}
						{@const v = cell(row[c])}
						<td
							class:num={numeric[c]}
							class:empty={v === ''}
							title={v.length > 40 ? v.slice(0, 500) : undefined}
						>
							<!-- In an Arabic page, a phone number would otherwise be read from its end. -->
							<bdi>{v === '' ? '∅' : v}</bdi>
						</td>
					{/each}
				</tr>
			{/each}
			{#if bottom > 0}<tr class="spacer" style:height="{bottom}px" aria-hidden="true">
					<td colspan={columns.length + 1}></td>
				</tr>{/if}
		</tbody>
	</table>
	{#if !rows.length}
		<p class="none muted">{tr('No rows.')}</p>
	{/if}
</div>

<style>
	.wrap {
		overflow: auto;
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		background: var(--surface);
		overscroll-behavior: contain;
	}
	table {
		border-collapse: separate;
		border-spacing: 0;
		font-family: var(--font-mono);
		font-size: var(--fs-12);
		min-width: 100%;
	}
	th,
	td {
		height: 34px;
		padding: 0 12px;
		text-align: start;
		white-space: nowrap;
		max-width: 320px;
		overflow: hidden;
		text-overflow: ellipsis;
		border-bottom: 1px solid var(--line);
	}
	th {
		position: sticky;
		top: 0;
		z-index: 1;
		background: var(--tile);
		color: var(--text);
		font-weight: 600;
	}
	th button {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 0;
		border: 0;
		background: none;
		font: inherit;
		cursor: pointer;
	}
	.num {
		text-align: end;
		font-variant-numeric: tabular-nums;
	}
	.idx {
		color: var(--muted);
		text-align: end;
		position: sticky;
		inset-inline-start: 0;
		background: var(--tile);
		width: 1%;
	}
	th.idx {
		z-index: 2;
	}
	.empty {
		color: var(--muted);
		opacity: 0.6;
	}
	tbody tr:not(.spacer):hover td {
		background: var(--tile-hover);
	}
	.spacer td {
		padding: 0;
		border: 0;
		height: auto;
	}
	.none {
		padding: var(--s-4);
	}
</style>
