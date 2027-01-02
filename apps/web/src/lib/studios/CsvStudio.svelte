<script lang="ts">
	import { messageDetail, phrase, type UiMessage, type TFile } from '@tiffin/core';

	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';

	import { readTable, rowsToDelimited, type Row } from '@tiffin/tools/lib/data';
	import { studioDownloads } from './downloads';
	import CsvColumns from './data/CsvColumns.svelte';
	import { profileColumns } from './profile';
	import { catalogue } from '#lib/catalogue.js';
	import { toTFile } from '#lib/stores/shelf.svelte.js';
	import { ui } from '#lib/stores/ui.svelte.js';
	import DropZone from '#lib/ui/DropZone.svelte';
	import DataTable from '#lib/ui/DataTable.svelte';
	import { loadError } from '#lib/offline.js';
	import { firstButton, focusFile } from '#lib/focus.js';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import LoadFailed from '#lib/ui/LoadFailed.svelte';

	let { takeFiles, accept }: { takeFiles: () => TFile[]; accept: string[] } = $props();
	const downloads = studioDownloads();

	type Loaded = {
		name: string;
		headers: string[];
		rows: Row[];
		sheet?: string;
		source: TFile;
	};
	let table = $state.raw<Loaded | null>(null);
	let loading = $state(false);
	let error = $state<UiMessage | null>(null);
	let query = $state('');
	let bar = $state<HTMLElement>();
	let filter = $state('');
	let sort = $state<{ col: number; dir: 1 | -1 } | null>(null);
	let showStats = $state(false);
	let showOutliers = $state(false);
	let editing = $state(false);
	let revision = 0;

	onMount(() => {
		const files = takeFiles();
		if (files.length) void open(files);
		return clear;
	});

	function clear() {
		revision++;
		downloads.reset();
		table = null;
		loading = showStats = showOutliers = editing = false;
		error = sort = null;
		query = filter = '';
	}

	async function open(files: (TFile | File)[]) {
		clear();
		const job = revision;
		const source = files[0];
		if (!source || files.length !== 1) {
			error = 'Choose one table at a time.';
			return;
		}
		loading = true;
		try {
			const file = 'blob' in source ? source : await toTFile(source);
			if (job !== revision) return;
			if (!accept.includes(file.type)) throw new Error('Choose CSV, TSV, JSON or XLSX.');
			const t = await readTable(file);
			if (job !== revision) return;
			if (!t.headers.length) throw new Error('No columns found.');
			table = { name: file.name, ...t, source: file };
		} catch (e) {
			if (job === revision)
				error = phrase("Couldn't read “{name}” as a table. {value}", {
					name: source.name,
					value: phrase(messageDetail(e))
				});
		} finally {
			if (job === revision) loading = false;
		}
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
		void open([file]);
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

	const profileLimit = $derived(
		table && (table.headers.length > 256 || table.headers.length * table.rows.length > 2_000_000)
	);
	const stats = $derived(
		table && showStats && !profileLimit
			? profileColumns(table.headers, table.rows, showOutliers)
			: []
	);
	const fmt = (n: number) => n.toLocaleString(language.intl, { maximumFractionDigits: 2 });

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
		downloads.save({ name: `${base}.${kind}`, type, blob: new Blob([text], { type }) });
	}

	async function openInSql() {
		const job = revision;
		error = null;
		const cat = await catalogue().catch((e: unknown) => {
			if (job === revision) error = loadError(e);
		});
		if (!cat || !table || job !== revision) return;
		const target = cat.registry.require('data.sql');
		await ui.openWithFiles(cat.toolHref(target), [table.source], target, 'data.csv-studio');
	}
</script>

<div class="studio">
	{#if !table}
		<DropZone
			onfiles={open}
			onreject={(message: string) => {
				clear();
				error = message;
			}}
			accept={['.csv', '.tsv', '.json', '.xlsx', ...accept]}
			paste
			multiple={false}
			variant="hero"
			title={tr('Add CSV, Excel or JSON')}
			hint={tr('Opens instantly — sort, filter and profile millions of cells on this device')}
			next={() => firstButton(bar)}
		>
			{#snippet alternate()}
				<Button size="lg" icon="table" onclick={sample}>{tr('Try with sample data')}</Button>
			{/snippet}
		</DropZone>
		{#if loading}<div class="row center">
				<span role="status">{tr('Reading…')}</span><Button onclick={clear}>{tr('Cancel')}</Button>
			</div>{/if}
		{#if error}<p class="err" role="alert">
				<Icon name="triangle-exclamation-point" size={16} />
				{tr(error)}
			</p>{/if}
	{:else}
		<div class="card bar">
			<div class="title">
				<Icon name="table" size={18} />
				<strong class="name"><bdi>{table.name}</bdi></strong>
				<span class="muted mono small">
					{tr('{value} rows · {value2} columns{value3}', {
						value:
							view.length === table.rows.length
								? table.rows.length.toLocaleString(language.intl)
								: tr('{count} of {count2}', {
										count: view.length.toLocaleString(language.intl),
										count2: table.rows.length.toLocaleString(language.intl)
									}),
						value2: table.headers.length,
						value3: table.sheet ? ' ' + tr('· sheet “{sheet}”', { sheet: table.sheet }) : ''
					})}
				</span>
			</div>
			<div class="search">
				<Icon name="search" size={16} />
				<input
					class="input"
					type="search"
					autocomplete="off"
					bind:value={query}
					placeholder={tr('Filter rows…')}
					aria-label={tr('Filter rows')}
				/>
			</div>
			<div class="actions" bind:this={bar}>
				<Button
					size="sm"
					variant={showStats ? 'primary' : 'secondary'}
					icon="gauge"
					onclick={() => (showStats = !showStats)}
					aria-pressed={showStats}
				>
					{tr('Profile')}
				</Button>
				{#if table.source.type === 'text/csv' || table.source.type === 'text/tab-separated-values'}
					<Button size="sm" aria-pressed={editing} onclick={() => (editing = !editing)}>
						{tr('Edit columns')}
					</Button>
				{/if}
				<Button size="sm" icon="database" onclick={openInSql}>{tr('Query with SQL')}</Button>
				<Button size="sm" icon="download" onclick={() => exportAs('csv')}>CSV</Button>
				<Button size="sm" variant="ghost" onclick={() => exportAs('json')}>JSON</Button>
				<Button size="sm" variant="ghost" onclick={() => exportAs('tsv')}>TSV</Button>
				<Button
					size="sm"
					variant="ghost"
					icon="x"
					aria-label={tr('Close file')}
					onclick={() => {
						clear();
						void focusFile();
					}}
				/>
			</div>
		</div>
		<p class="muted small">
			{tr(
				'This view is temporary. Query with SQL sends the original to SQL on files and adds it to your shelf.'
			)}
		</p>
		<LoadFailed bind:error onretry={openInSql} />
		{#if editing}<CsvColumns source={table.source} />{/if}

		{#if showStats && profileLimit}
			<p role="alert">
				{tr('Profile supports up to 256 columns and 2 million cells. Export a smaller view first.')}
			</p>
		{:else if showStats}
			<p class="muted small">
				{tr(
					'Profile covers all original rows, including filtered-out rows. Missing means blank or null. Frequencies exclude missing values; above 10,000 distinct values the distribution is omitted.'
				)}
			</p>
			<label class="row">
				<input type="checkbox" bind:checked={showOutliers} />
				{tr('Show possible outliers')}
			</label>
			{#if showOutliers}
				<p class="muted small">
					{tr(
						'Numbers more than 1.5 interquartile ranges outside the middle half. Requires at least four supported numbers, no mixed types and up to 10,000 rows. No rows are removed.'
					)}
				</p>
			{/if}
			<div class="stats" role="list" aria-label={tr('Column profile')}>
				{#each stats as s, i (i)}
					<div class="stat card" role="listitem">
						<div class="s-head">
							<strong class="mono"><bdi>{s.name}</bdi></strong><span class="type">
								{tr(s.type)}
							</span>
						</div>
						<div class="fill" aria-hidden="true">
							<span style:width="{(s.filled / Math.max(1, table.rows.length)) * 100}%"></span>
						</div>
						<dl>
							<dt>{tr('Filled')}</dt>
							<dd>{Math.round((s.filled / Math.max(1, table.rows.length)) * 100)}%</dd>
							<dt>{tr('Missing')}</dt>
							<dd>{s.missing.toLocaleString(language.intl)}</dd>
							<dt>{tr('Unique')}</dt>
							<dd>
								{s.uniqueCapped
									? `${(10_000).toLocaleString(language.intl)}+`
									: s.unique.toLocaleString(language.intl)}
							</dd>
							{#if s.mean !== undefined && s.min !== undefined && s.max !== undefined}<dt>
									{tr('Min–max')}
								</dt>
								<dd>{fmt(s.min)} – {fmt(s.max)}</dd>
								<dt>{tr('Mean')}</dt>
								<dd>{fmt(s.mean)}</dd>{/if}
							{#if s.top}<dt>{tr('Most common')}</dt>
								<dd>{s.top.value.slice(0, 30)} ({s.top.count})</dd>{/if}
							{#if showOutliers && s.type === 'number'}
								<dt>{tr('Outliers')}</dt>
								<dd>{s.outliers ? s.outliers.below + s.outliers.above : tr('Unavailable')}</dd>
							{/if}
						</dl>
						{#if s.outliers}<p class="small">
								{tr('{below} below {value} · {above} above {value2}', {
									below: s.outliers.below,
									value: fmt(s.outliers.low),
									above: s.outliers.above,
									value2: fmt(s.outliers.high)
								})}
							</p>{/if}
						{#if s.distribution.length}
							<strong class="small">
								{tr('Distribution · top {count}', { count: s.distribution.length })}
							</strong>
							{#each s.distribution as item (item.value)}
								<div class="freq small">
									<span title={item.value}>{item.value}</span>
									<meter
										min="0"
										max={s.filled}
										value={item.count}
										aria-label={tr('Frequency of {value}', { value: item.value })}
									></meter>
									<span>{item.count}</span>
								</div>
							{/each}
						{/if}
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
			label={tr('Table {name}', { name: table.name })}
		/>
		<p class="muted small">
			<Icon name="shield-check" size={14} />
			{tr('Exports guard against spreadsheet formula injection (cells starting with = + − @).')}
		</p>
	{/if}
</div>

<style>
	.studio {
		display: flex;
		flex-direction: column;
		gap: var(--s-4);
		min-width: 0;
		overflow-wrap: anywhere;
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
		max-width: min(100%, 28ch);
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
		min-width: 0;
		padding: var(--s-3);
		display: flex;
		flex-direction: column;
		gap: 8px;
		box-shadow: none;
	}
	.freq {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 30% auto;
		gap: var(--s-1);
		align-items: center;
	}
	.freq span {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.freq meter {
		width: 100%;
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
