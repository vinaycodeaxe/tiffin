<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import type { TFile } from '@tiffin/core';
	import { readTable, rowsToDelimited, type Row } from '@tiffin/tools/lib/data';
	import { download } from '#lib/files.js';
	import { profileColumns } from './profile';
	import { toolHref } from '#lib/registry.js';
	import { shelf, toTFile } from '#lib/stores/shelf.svelte.js';
	import { ui } from '#lib/stores/ui.svelte.js';
	import DropZone from '#lib/ui/DropZone.svelte';
	import DataTable from '#lib/ui/DataTable.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';

	let { files = [] }: { files?: TFile[] } = $props();

	type Loaded = {
		name: string;
		headers: string[];
		rows: Row[];
		sheet?: string;
		source: TFile;
		shelfId?: string;
	};
	let table = $state.raw<Loaded | null>(null);
	let loading = $state(false);
	let error = $state<string | null>(null);
	let query = $state('');
	let filter = $state('');
	let sort = $state<{ col: number; dir: 1 | -1 } | null>(null);
	let showStats = $state(false);

	const ACCEPT = [
		'text/csv',
		'text/tab-separated-values',
		'application/json',
		'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
	];

	onMount(() => {
		const f = files.find((x) => ACCEPT.includes(x.type));
		if (f) void open(f);
	});

	async function open(file: TFile, shelfId = (file as { id?: string }).id) {
		loading = true;
		error = null;
		try {
			const t = await readTable(file);
			if (!t.headers.length) throw new Error('No columns found.');
			table = { name: file.name, ...t, source: file, shelfId };
			sort = null;
			query = '';
			filter = '';
		} catch (e) {
			error = `Couldn't read “${file.name}” as a table. ${(e as Error).message}`;
		} finally {
			loading = false;
		}
	}

	async function onfiles(list: File[]) {
		const f = list[0];
		if (!f) return;
		const t = await toTFile(f);
		const [item] = shelf.add([t]);
		await open(t, item?.id);
	}

	function sample() {
		const cities = ['Pune', 'Mumbai', 'Delhi', 'Bengaluru', 'Chennai', 'Kolkata'];
		const items = ['Veg thali', 'Paneer roll', 'Masala dosa', 'Dal makhani', 'Lassi', 'Biryani'];
		const rows: string[] = ['order_id,date,city,item,qty,price,paid'];
		for (let i = 1; i <= 500; i++) {
			const d = new Date(Date.UTC(2025, 0, 1) + ((i * 7919) % 180) * 86_400_000)
				.toISOString()
				.slice(0, 10);
			rows.push(
				`A-${1000 + i},${d},${cities[(i * 31) % cities.length]},${items[(i * 17) % items.length]},${1 + ((i * 13) % 4)},${[180, 120, 90, 220, 60, 250][(i * 17) % items.length]},${i % 9 === 0 ? 'false' : 'true'}`
			);
		}
		const csv = rows.join('\n');
		const file: TFile = {
			name: 'sample-orders.csv',
			type: 'text/csv',
			blob: new Blob([csv], { type: 'text/csv' })
		};
		void open(file);
	}

	$effect(() => {
		const q = query;
		const t = setTimeout(() => (filter = q.trim().toLowerCase()), 150);
		return () => clearTimeout(t);
	});

	const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
	function compare(a: unknown, b: unknown): number {
		const ea = a === null || a === undefined || a === '';
		const eb = b === null || b === undefined || b === '';
		if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1;
		if (typeof a === 'number' && typeof b === 'number') return a - b;
		if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime();
		return collator.compare(String(a), String(b));
	}

	const view = $derived.by((): Row[] => {
		if (!table) return [];
		const { headers } = table;
		let rows = table.rows;
		if (filter)
			rows = rows.filter((r) =>
				headers.some(
					(h) => r[h] !== null && r[h] !== undefined && String(r[h]).toLowerCase().includes(filter)
				)
			);
		if (sort) {
			const h = headers[sort.col]!;
			const dir = sort.dir;
			const emptyLast = (a: Row, b: Row) => {
				const ea = a[h] === null || a[h] === undefined || a[h] === '';
				const eb = b[h] === null || b[h] === undefined || b[h] === '';
				return ea || eb ? (ea === eb ? 0 : ea ? 1 : -1) : compare(a[h], b[h]) * dir;
			};
			rows = [...rows].sort(emptyLast);
		}
		return rows;
	});
	const cells = $derived(
		table
			? view.map((r) =>
					table!.headers.map((h) => {
						const v = r[h];
						return v instanceof Date ? v.toISOString() : v;
					})
				)
			: []
	);

	function onsort(col: number) {
		sort = sort?.col !== col ? { col, dir: 1 } : sort.dir === 1 ? { col, dir: -1 } : null;
	}

	const stats = $derived(table && showStats ? profileColumns(table.headers, table.rows) : []);
	const fmt = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });

	function exportAs(kind: 'csv' | 'tsv' | 'json') {
		if (!table) return;
		const base = table.name.replace(/\.[^.]+$/, '') + (filter || sort ? '-view' : '');
		const text =
			kind === 'json'
				? JSON.stringify(view, null, 2) + '\n'
				: rowsToDelimited(view, kind === 'csv' ? ',' : '\t', true);
		const type =
			kind === 'json'
				? 'application/json'
				: kind === 'csv'
					? 'text/csv'
					: 'text/tab-separated-values';
		download({ name: `${base}.${kind}`, type, blob: new Blob([text], { type }) });
	}

	function openInSql() {
		if (!table) return;
		const id = table.shelfId ?? shelf.add([table.source], 'data.csv-studio')[0]?.id;
		ui.handoff = id ? [id] : [];
		void goto(toolHref('data.sql'));
	}
</script>

<div class="studio">
	{#if !table}
		<DropZone
			{onfiles}
			accept={['.csv', '.tsv', '.json', '.xlsx', ...ACCEPT]}
			multiple={false}
			variant="hero"
			title="Drop a CSV, TSV, Excel or JSON file"
			hint="Opens instantly — sort, filter and profile millions of cells on this device"
		/>
		<div class="row center">
			<Button variant="ghost" icon="table" onclick={sample}>Try with sample data</Button>
		</div>
		{#if loading}<p class="muted center">Reading…</p>{/if}
		{#if error}<p class="err" role="alert">
				<Icon name="triangle-exclamation-point" size={16} />
				{error}
			</p>{/if}
	{:else}
		<div class="card bar">
			<div class="title">
				<Icon name="table" size={18} />
				<strong class="name">{table.name}</strong>
				<span class="muted mono small">
					{view.length === table.rows.length
						? table.rows.length.toLocaleString()
						: `${view.length.toLocaleString()} of ${table.rows.length.toLocaleString()}`} rows · {table
						.headers.length} columns{table.sheet ? ` · sheet “${table.sheet}”` : ''}
				</span>
			</div>
			<div class="search">
				<Icon name="search" size={16} />
				<input
					class="input"
					type="search"
					bind:value={query}
					placeholder="Filter rows…"
					aria-label="Filter rows"
				/>
			</div>
			<div class="actions">
				<Button
					size="sm"
					variant={showStats ? 'primary' : 'secondary'}
					icon="gauge"
					onclick={() => (showStats = !showStats)}
					aria-pressed={showStats}
				>
					Profile
				</Button>
				<Button size="sm" icon="database" onclick={openInSql}>Query with SQL</Button>
				<Button size="sm" icon="download" onclick={() => exportAs('csv')}>CSV</Button>
				<Button size="sm" variant="ghost" onclick={() => exportAs('json')}>JSON</Button>
				<Button size="sm" variant="ghost" onclick={() => exportAs('tsv')}>TSV</Button>
				<Button
					size="sm"
					variant="ghost"
					icon="x"
					onclick={() => (table = null)}
					aria-label="Close file"
				></Button>
			</div>
		</div>

		{#if showStats}
			<div class="stats" role="list" aria-label="Column profile">
				{#each stats as s (s.name)}
					<div class="stat card" role="listitem">
						<div class="s-head">
							<strong class="mono">{s.name}</strong><span class="type">{s.type}</span>
						</div>
						<div
							class="fill"
							aria-label="{Math.round((s.filled / Math.max(1, table.rows.length)) * 100)}% filled"
						>
							<span style:width="{(s.filled / Math.max(1, table.rows.length)) * 100}%"></span>
						</div>
						<dl>
							<dt>Filled</dt>
							<dd>{Math.round((s.filled / Math.max(1, table.rows.length)) * 100)}%</dd>
							<dt>Unique</dt>
							<dd>
								{s.uniqueCapped ? `${(10_000).toLocaleString()}+` : s.unique.toLocaleString()}
							</dd>
							{#if s.mean !== undefined && s.min !== undefined && s.max !== undefined}<dt>
									Min–max
								</dt>
								<dd>{fmt(s.min)} – {fmt(s.max)}</dd>
								<dt>Mean</dt>
								<dd>{fmt(s.mean)}</dd>{/if}
							{#if s.top}<dt>Most common</dt>
								<dd>{s.top.value.slice(0, 30)} ({s.top.count})</dd>{/if}
						</dl>
					</div>
				{/each}
			</div>
		{/if}

		<DataTable
			columns={table.headers}
			rows={cells}
			{sort}
			{onsort}
			height={560}
			label="Table {table.name}"
		/>
		<p class="muted small">
			<Icon name="shield-check" size={14} /> Exports guard against spreadsheet formula injection (cells
			starting with = + − @).
		</p>
	{/if}
</div>

<style>
	.studio {
		display: flex;
		flex-direction: column;
		gap: var(--s-4);
	}
	.row {
		display: flex;
		gap: var(--s-2);
	}
	.center {
		justify-content: center;
		text-align: center;
	}
	.err {
		display: flex;
		gap: 8px;
		color: var(--danger);
	}
	.bar {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--s-3);
		padding: var(--s-3) var(--s-4);
	}
	.title {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
		min-width: 0;
	}
	.name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		max-width: 28ch;
	}
	.search {
		flex: 1;
		min-width: 200px;
		display: flex;
		align-items: center;
		gap: 8px;
		color: var(--muted);
	}
	.search .input {
		min-height: 38px;
	}
	.actions {
		display: flex;
		gap: 6px;
		flex-wrap: wrap;
	}
	.small {
		font-size: var(--fs-12);
	}
	.stats {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
		gap: var(--s-3);
	}
	.stat {
		padding: var(--s-3);
		display: flex;
		flex-direction: column;
		gap: 8px;
		box-shadow: none;
	}
	.s-head {
		display: flex;
		justify-content: space-between;
		gap: 8px;
		align-items: baseline;
	}
	.s-head strong {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: var(--fs-14);
	}
	.type {
		font-size: var(--fs-12);
		color: var(--accent);
		font-family: var(--font-mono);
	}
	.fill {
		height: 4px;
		background: var(--tile);
		border-radius: 2px;
		overflow: hidden;
	}
	.fill span {
		display: block;
		height: 100%;
		background: var(--primary);
	}
	dl {
		display: grid;
		grid-template-columns: max-content 1fr;
		gap: 2px 10px;
		margin: 0;
		font-size: var(--fs-12);
	}
	dt {
		color: var(--muted);
	}
	dd {
		margin: 0;
		font-family: var(--font-mono);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
</style>
