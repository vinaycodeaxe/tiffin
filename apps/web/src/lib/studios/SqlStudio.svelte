<script lang="ts">
	import { messageDetail, phrase, type UiMessage, type TFile } from '@tiffin/core';

	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, onMount } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';

	import { readTable, rowsToDelimited } from '@tiffin/tools/lib/data';
	import { tableName } from '@tiffin/tools/lib/sqlite';
	import type { SchemaTable } from './sql.worker';
	import { SqlClient, type QueryOutput } from './sql-client';
	import { download } from '#lib/files.js';
	import { keys } from '#lib/keys.svelte.js';
	import { shelf, toTFile } from '#lib/stores/shelf.svelte.js';
	import DropZone from '#lib/ui/DropZone.svelte';
	import DataTable from '#lib/ui/DataTable.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';

	let { files = [] }: { files?: TFile[] } = $props();

	const client = new SqlClient();
	const taken = new SvelteSet<string>();
	let tables = $state<SchemaTable[]>([]);
	let version = $state('');
	let sql = $state('');
	let result = $state.raw<QueryOutput | null>(null);
	let error = $state<UiMessage | null>(null);
	let running = $state(false);
	let slow = $state(false);
	let loading = $state<string | null>(null);
	const collapsed = new SvelteSet<string>();

	const ACCEPT = [
		'text/csv',
		'text/tab-separated-values',
		'application/json',
		'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
	];

	onMount(() => {
		const usable = files.filter((f) => ACCEPT.includes(f.type));
		if (usable.length) void addFiles(usable);
	});
	onDestroy(() => client.dispose());

	async function refresh() {
		const s = await client.schema();
		tables = s.tables;
		version = s.version;
	}

	async function addFiles(list: TFile[]) {
		error = null;
		for (const f of list) {
			loading = f.name;
			try {
				const t = await readTable(f);
				const name = tableName(f.name, taken);
				await client.load(name, t.headers, t.rows);
				if (!sql.trim())
					sql = `SELECT *\nFROM ${/^[a-z_][a-z0-9_]*$/.test(name) ? name : `"${name}"`}\nLIMIT 100;`;
			} catch (e) {
				error = phrase("Couldn't load “{name}”: {value}", {
					name: f.name,
					value: phrase(messageDetail(e))
				});
			}
		}
		loading = null;
		await refresh().catch((e: Error) => (error = messageDetail(e)));
		if (sql.trim() && !result) void run();
	}

	async function onfiles(list: File[]) {
		const t = await Promise.all(list.map((f) => toTFile(f)));
		shelf.add(t);
		await addFiles(t);
	}

	async function sample() {
		const cities = ['Pune', 'Mumbai', 'Delhi', 'Bengaluru', 'Chennai', 'Kolkata'];
		const items = ['Veg thali', 'Paneer roll', 'Masala dosa', 'Dal makhani', 'Lassi', 'Biryani'];
		const prices = [180, 120, 90, 220, 60, 250];
		const lines = ['order_id,date,city,item,qty,price'];
		for (let i = 1; i <= 2000; i++) {
			const d = new Date(Date.UTC(2025, 0, 1) + ((i * 7919) % 180) * 86_400_000)
				.toISOString()
				.slice(0, 10);
			const k = (i * 17) % items.length;
			lines.push(
				`A-${1000 + i},${d},${cities[(i * 31) % cities.length]},${items[k]},${1 + ((i * 13) % 4)},${prices[k]}`
			);
		}
		sql = `SELECT city,\n       COUNT(*) AS orders,\n       SUM(qty * price) AS revenue\nFROM orders\nGROUP BY city\nORDER BY revenue DESC;`;
		taken.delete('orders');
		await addFiles([
			{
				name: 'orders.csv',
				type: 'text/csv',
				blob: new Blob([lines.join('\n')], { type: 'text/csv' })
			}
		]);
	}

	async function run() {
		if (!sql.trim() || running) return;
		running = true;
		slow = false;
		error = null;
		const timer = setTimeout(() => (slow = true), 400);
		try {
			result = await client.query(sql);
		} catch (e) {
			error = messageDetail(e);
		} finally {
			clearTimeout(timer);
			running = false;
			slow = false;
		}
	}

	function cancel() {
		client.cancel();
	}

	async function remove(name: string) {
		await client.drop(name);
		taken.delete(name);
		await refresh();
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
			e.preventDefault();
			void run();
		}
	}

	function insert(text: string) {
		sql = text;
	}

	function exportAs(kind: 'csv' | 'json') {
		if (!result) return;
		const rows = result.rows.map((r) =>
			Object.fromEntries(result!.columns.map((c, i) => [c, r[i]]))
		);
		const text =
			kind === 'json' ? JSON.stringify(rows, null, 2) + '\n' : rowsToDelimited(rows, ',', true);
		const type = kind === 'json' ? 'application/json' : 'text/csv';
		download({ name: `query-result.${kind}`, type, blob: new Blob([text], { type }) });
	}

	const quoteIdent = (n: string) =>
		/^[a-z_][a-z0-9_]*$/.test(n) ? n : `"${n.replace(/"/g, '""')}"`;
	const examples = $derived.by(() => {
		const t = tables[0];
		if (!t) return [];
		const name = quoteIdent(t.name);
		const num = t.columns.find((c) => c.type === 'INTEGER' || c.type === 'REAL');
		const txt = t.columns.find((c) => c.type === 'TEXT');
		const out = [
			{ label: 'First 100 rows', sql: `SELECT *\nFROM ${name}\nLIMIT 100;` },
			{ label: 'Count rows', sql: `SELECT COUNT(*) AS rows\nFROM ${name};` }
		];
		if (txt)
			out.push({
				label: tr('Group by {name}', { name: txt.name }),
				sql: `SELECT ${quoteIdent(txt.name)}, COUNT(*) AS n${num ? `, ROUND(AVG(${quoteIdent(num.name)}), 2) AS avg_${num.name.replace(/\W/g, '_')}` : ''}\nFROM ${name}\nGROUP BY 1\nORDER BY n DESC;`
			});
		if (txt)
			out.push({
				label: 'Find duplicates',
				sql: `SELECT ${quoteIdent(txt.name)}, COUNT(*) AS copies\nFROM ${name}\nGROUP BY 1\nHAVING COUNT(*) > 1\nORDER BY copies DESC;`
			});
		if (tables[1])
			out.push({
				label: 'Join two tables',
				sql: `SELECT a.*, b.*\nFROM ${name} AS a\nJOIN ${quoteIdent(tables[1].name)} AS b\n  ON a.${quoteIdent(t.columns[0]!.name)} = b.${quoteIdent(tables[1].columns[0]!.name)}\nLIMIT 100;`
			});
		return out;
	});
</script>

{#snippet orders()}
	<Button size="lg" icon="table" onclick={sample}>{tr('Try with sample orders')}</Button>
{/snippet}

<div class="studio">
	<aside class="card side" aria-label={tr('Tables')}>
		<h2 class="h">{tr('Tables')}</h2>
		{#if tables.length}
			<ul class="tables">
				{#each tables as t (t.name)}
					{@const open = !collapsed.has(t.name)}
					<li>
						<div class="thead">
							<button
								type="button"
								class="x"
								aria-expanded={open}
								aria-label={tr('{value} columns of {name}', {
									value: open ? tr('Hide') : tr('Show'),
									name: t.name
								})}
								onclick={() => (open ? collapsed.add(t.name) : collapsed.delete(t.name))}
							>
								<Icon name={open ? 'chevron-down' : 'chevron-right'} size={14} />
							</button>
							<button
								type="button"
								class="tname mono"
								onclick={() => insert(`SELECT *\nFROM ${quoteIdent(t.name)}\nLIMIT 100;`)}
								title={tr('Query this table')}
							>
								<bdi>{t.name}</bdi>
							</button>
							<span class="muted small">{t.rows.toLocaleString(language.intl)}</span>
							<button
								type="button"
								class="x"
								aria-label={tr('Remove table {name}', { name: t.name })}
								onclick={() => remove(t.name)}
							>
								<Icon name="x" size={14} />
							</button>
						</div>
						{#if open}
							<ul class="cols">
								{#each t.columns as c (c.name)}<li>
										<span class="mono"><bdi>{c.name}</bdi></span><span class="type">
											{c.type.toLowerCase() || tr('any')}
										</span>
									</li>{/each}
							</ul>
						{/if}
					</li>
				{/each}
			</ul>
		{:else}
			<p class="muted small">{tr('Each file becomes a table you can query and join.')}</p>
		{/if}
		<DropZone
			{onfiles}
			accept={['.csv', '.tsv', '.json', '.xlsx', ...ACCEPT]}
			variant={tables.length ? 'compact' : 'hero'}
			title={tr('Add CSV, Excel or JSON')}
			alternate={tables.length ? undefined : orders}
		/>
		{#if loading}<p class="muted small">{tr('Loading {loading}…', { loading })}</p>{/if}
		{#if version}<p class="muted small ver">
				{tr('SQLite {version} · in-memory · on this device', { version })}
			</p>{/if}
	</aside>

	<div class="main">
		<div class="card editor">
			<label class="visually-hidden" for="sql-editor">{tr('SQL query')}</label>
			<textarea
				dir="ltr"
				id="sql-editor"
				class="input code"
				bind:value={sql}
				{onkeydown}
				rows="7"
				spellcheck="false"
				autocapitalize="off"
				autocomplete="off"
				placeholder={tables.length
					? 'SELECT * FROM …'
					: tr('Add a file first, then write SQL here.')}></textarea>
			<div class="row">
				<div class="examples">
					{#each examples as ex (ex.sql)}<button
							type="button"
							class="ex"
							onclick={() => insert(ex.sql)}
						>
							{tr(ex.label)}
						</button>{/each}
				</div>
				<div class="actions">
					{#if running && slow}<Button variant="danger" icon="square" onclick={cancel}>
							{tr('Cancel')}
						</Button>{/if}
					<Button
						variant="primary"
						icon="play"
						busy={running}
						onclick={run}
						disabled={!sql.trim() || !tables.length}
					>
						{tr('Run')}
						{#if keys.combo('Enter')}<kbd class="kbd">{keys.combo('Enter')}</kbd>{/if}
					</Button>
				</div>
			</div>
		</div>

		{#if error}<p class="err" role="alert">
				<Icon name="triangle-exclamation-point" size={16} />
				{tr(error)}
			</p>{/if}

		{#if result}
			<div class="row">
				<p class="muted small" aria-live="polite">
					{tr(
						result.rows.length === 1
							? '{count}{value} row · {value3} ms{value4}'
							: '{count}{value} rows · {value3} ms{value4}',
						{
							count: result.rows.length.toLocaleString(language.intl),
							value: result.truncated ? '+' : '',
							value3: result.ms < 1 ? '<1' : Math.round(result.ms),
							value4: result.truncated ? ' ' + tr('· showing the first 5,000') : ''
						}
					)}
				</p>
				{#if result.columns.length}
					<div class="actions">
						<Button size="sm" icon="download" onclick={() => exportAs('csv')}>CSV</Button>
						<Button size="sm" variant="ghost" onclick={() => exportAs('json')}>JSON</Button>
					</div>
				{/if}
			</div>
			{#if result.columns.length}
				<DataTable
					columns={result.columns}
					rows={result.rows}
					height={480}
					label={tr('Query result')}
				/>
			{:else}
				<p class="muted">{tr('Statement ran — no rows returned.')}</p>
			{/if}
		{/if}
	</div>
</div>

<style>
	.studio {
		display: grid;
		gap: var(--s-4);
		grid-template-columns: minmax(0, 1fr);
	}
	@media (min-width: 960px) {
		.studio {
			grid-template-columns: 280px minmax(0, 1fr);
			align-items: start;
		}
	}
	.side {
		padding: var(--s-4);
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
	}
	.h {
		font-size: var(--fs-16);
	}
	.tables,
	.cols {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.tables {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.thead {
		display: flex;
		align-items: center;
		gap: 4px;
		min-height: 36px;
	}
	.tname {
		flex: 1;
		min-width: 0;
		text-align: start;
		border: 0;
		background: none;
		padding: 0;
		font-size: var(--fs-14);
		font-weight: 600;
		color: var(--accent);
		cursor: pointer;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.x {
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		border: 0;
		border-radius: 6px;
		background: none;
		color: var(--muted);
		cursor: pointer;
	}
	.x:hover {
		background: var(--tile-hover);
		color: var(--text);
	}
	.cols {
		padding: 4px 0 6px 22px;
		font-size: var(--fs-12);
	}
	.cols li {
		display: flex;
		justify-content: space-between;
		gap: 8px;
		line-height: 1.8;
	}
	.cols .mono {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.type {
		color: var(--muted);
		font-family: var(--font-mono);
	}
	.small {
		font-size: var(--fs-12);
	}
	.ver {
		margin-top: auto;
	}
	.main {
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
		min-width: 0;
	}
	.editor {
		padding: var(--s-3);
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
	}
	.code {
		font-size: var(--fs-14);
		min-height: 150px;
	}
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: var(--s-2);
	}
	.examples {
		display: flex;
		gap: 6px;
		flex-wrap: wrap;
	}
	.ex {
		min-height: 32px;
		padding: 0 10px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--tile);
		color: var(--muted);
		font-size: var(--fs-12);
		cursor: pointer;
	}
	.ex:hover {
		color: var(--text);
		border-color: var(--line-strong);
	}
	.actions {
		display: flex;
		gap: var(--s-2);
	}
	.kbd {
		font-size: var(--fs-12);
		opacity: 0.7;
		font-family: var(--font-mono);
	}
	.err {
		display: flex;
		gap: 8px;
		color: var(--danger);
		font-family: var(--font-mono);
		font-size: var(--fs-14);
	}
</style>
