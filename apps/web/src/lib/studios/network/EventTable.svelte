<script lang="ts">
	import { uiLabel } from '@tiffin/core';
	import { UNREADABLE } from '@tiffin/tools/security/evtx/codes';
	import type { LogOverview } from '@tiffin/tools/security/evtx/overview';
	import { isoTime } from '@tiffin/tools/security/when';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import FormulaGuard from '../data/FormulaGuard.svelte';
	import { focusOn } from '../data/focus';
	import Pager from '../data/Pager.svelte';
	import TaskStatus from '../data/TaskStatus.svelte';
	import { PAGE, type LogDesk } from './log-desk.svelte.js';
	import { levelText, sought } from './log-words.js';
	import { exact, utc } from './time.js';

	let { desk, overview }: { desk: LogDesk; overview: LogOverview } = $props();

	const { wanted } = $derived(desk);
	const event = $derived(desk.event);
	const LEVELS = [
		{ value: 'failure', label: uiLabel('Failure') },
		{ value: 'success', label: uiLabel('Success') },
		{ value: '1', label: uiLabel('Critical') },
		{ value: '2', label: uiLabel('Error') },
		{ value: '3', label: uiLabel('Warning') },
		{ value: '4', label: uiLabel('Information') },
		{ value: '5', label: uiLabel('Verbose') }
	];
	const two = (n: number) => String(n).padStart(2, '0');
	/** One form in every language, so that times can be compared with other logs. */
	const stamp = (ms: number, universal = desk.utc) => {
		const exact = isoTime(ms);
		if (!exact || universal) return exact.slice(0, 19).replace('T', ' ') || '–';
		const d = new Date(ms);
		return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
	};
	const field = (ms: number | undefined) =>
		ms === undefined ? '' : stamp(ms).replace(' ', 'T').slice(0, 19);
	const timeOf = (text: string) => {
		const ms = Date.parse(desk.utc ? `${text}Z` : text);
		return text && Number.isFinite(ms) ? ms : undefined;
	};
	const several = $derived(overview.computers.length > 1);
	const position = $derived(desk.rows.findIndex((row) => row.row === event?.row));

	let table = $state<HTMLElement>();
	/** Up and down go through the events, as in a list. */
	function keydown(key: KeyboardEvent) {
		if (key.key !== 'ArrowDown' && key.key !== 'ArrowUp') return;
		if (!(key.target as HTMLElement).closest('tbody button')) return;
		const all = [...(table?.querySelectorAll<HTMLElement>('tbody button') ?? [])];
		const next = all[all.indexOf(key.target as HTMLElement) + (key.key === 'ArrowDown' ? 1 : -1)];
		if (!next) return;
		key.preventDefault();
		next.focus();
		void desk.look(desk.rows[all.indexOf(next)]!.row);
	}
	async function same(value: string) {
		await desk.show({ text: sought(value) });
		await focusOn('evtx-events');
	}
	const system = $derived(
		event
			? ([
					['Source', event.source],
					['Log', event.channel],
					['Computer', event.computer],
					['User', event.who ? `${event.user} (${event.who})` : event.user],
					['Record', event.record],
					['Process', event.process],
					['Activity', event.activity],
					['File', event.file]
				].filter(([, value]) => value) as [string, string][])
			: []
	);
</script>

<section class="card pane" aria-labelledby="evtx-events">
	<h2 id="evtx-events" tabindex="-1">{tr('Log entries')}</h2>
	<form
		onsubmit={(submit) => {
			submit.preventDefault();
			void desk.find();
		}}
	>
		<div class="wide">
			<label for="evtx-text">{tr('Search')}</label>
			<input
				id="evtx-text"
				class="input"
				type="search"
				autocomplete="off"
				spellcheck="false"
				bind:value={desk.wanted.text}
			/>
		</div>
		<div>
			<label for="evtx-ids">{tr('Event ID')}</label>
			<input
				id="evtx-ids"
				class="input"
				dir="ltr"
				autocomplete="off"
				placeholder="4624, 4720-4740"
				bind:value={desk.wanted.ids}
			/>
		</div>
		<div>
			<label for="evtx-level">{tr('Severity')}</label>
			<select
				id="evtx-level"
				class="input"
				bind:value={desk.wanted.level}
				onchange={() => desk.find()}
			>
				<option value="">{tr('All')}</option>
				{#each LEVELS as { value, label } (value)}
					<option {value}>{tr(label)}</option>
				{/each}
			</select>
		</div>
		<div>
			<label for="evtx-source">{tr('Event source')}</label>
			<select
				id="evtx-source"
				class="input"
				bind:value={desk.wanted.source}
				onchange={() => desk.find()}
			>
				<option value="">{tr('All')}</option>
				{#each overview.sources as { name } (name)}
					{#if name}<option value={name}>{name}</option>{/if}
				{/each}
			</select>
		</div>
		<div>
			<label for="evtx-from">{tr('Start time')}</label>
			<input
				id="evtx-from"
				class="input"
				type="datetime-local"
				step="1"
				bind:value={() => field(wanted.from), (text) => (desk.wanted.from = timeOf(text))}
			/>
		</div>
		<div>
			<label for="evtx-to">{tr('End time')}</label>
			<input
				id="evtx-to"
				class="input"
				type="datetime-local"
				step="1"
				bind:value={() => field(wanted.to), (text) => (desk.wanted.to = timeOf(text))}
			/>
		</div>
		<Button type="submit" variant="primary" icon="list-filter">{tr('Apply filter')}</Button>
	</form>
	<TaskStatus task={desk.reading} oncancel={desk.stop} />
	<div class="actions between">
		<p role="status">
			{desk.filtered
				? tr('Log entries: {count} of {total}', {
						count: desk.count.toLocaleString(language.intl),
						total: overview.events.toLocaleString(language.intl)
					})
				: tr('Log entries: {count}', { count: overview.events.toLocaleString(language.intl) })}
			{#if wanted.user}· <bdi>{wanted.user}</bdi>{/if}
		</p>
		<div class="actions">
			{#if desk.filtered}
				<Button size="sm" variant="ghost" icon="x" onclick={() => desk.show({})}>
					{tr('Clear')}
				</Button>
			{/if}
			<label class="check">
				<input
					type="checkbox"
					bind:checked={() => wanted.newest, (on) => (desk.wanted.newest = on)}
					onchange={() => desk.find()}
				/>
				{tr('Newest first')}
			</label>
			<label class="check">
				<input type="checkbox" bind:checked={desk.utc} />
				UTC
			</label>
		</div>
	</div>

	{#if desk.rows.length}
		<!-- Each row is opened by the button with its number. A click anywhere else in it does the same. -->
		<div class="wrap" bind:this={table} onkeydown={keydown} role="presentation">
			<table>
				<thead>
					<tr>
						<th scope="col">{desk.utc ? 'UTC' : tr('Date and time')}</th>
						<th scope="col">{tr('Severity')}</th>
						<th scope="col">{tr('Event ID')}</th>
						<th scope="col">{tr('Description')}</th>
						{#if several}<th scope="col">{tr('Computer')}</th>{/if}
						<th scope="col">{tr('User account')}</th>
					</tr>
				</thead>
				<tbody>
					{#each desk.rows as row (row.row)}
						<tr
							class:on={row.row === event?.row}
							onclick={(click) => {
								if (!(click.target as HTMLElement).closest('button')) void desk.look(row.row);
							}}
						>
							<td class="time" dir="ltr">{stamp(row.time)}</td>
							<td class="level" class:bad={row.result === 2 || (row.level > 0 && row.level < 3)}>
								{levelText(row.level, row.result)}
							</td>
							<td>
								<button
									type="button"
									aria-label={tr('Log entry {number}', {
										number: `${row.id === UNREADABLE ? '–' : row.id}, ${stamp(row.time)}`
									})}
									aria-pressed={row.row === event?.row}
									onclick={() => desk.look(row.row)}
								>
									{row.id === UNREADABLE ? '–' : row.id}
								</button>
							</td>
							<td class="what">
								<span>{row.means ? tr(row.means) : row.source}</span>
								{#if row.gist}<span class="gist muted"><bdi>{row.gist}</bdi></span>{/if}
							</td>
							{#if several}<td class="end"><bdi>{row.computer}</bdi></td>{/if}
							<td class="end"><bdi>{row.user}</bdi></td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
		<Pager
			first={desk.first}
			count={desk.rows.length}
			size={PAGE}
			total={desk.count}
			disabled={desk.reading.busy}
			onturn={(first: number) => desk.turn(first)}
		/>
	{:else if !desk.reading.busy && !desk.reading.error}
		<p>{tr('No matches')}</p>
	{/if}
</section>

{#if event || desk.looking.error}
	<section class="card pane" aria-labelledby="evtx-event">
		<div class="actions between">
			<h3 id="evtx-event" tabindex="-1">
				{tr('Log entry {number}', { number: event ? event.id : '–' })}
				{#if event}<span class="muted">· {levelText(event.level, event.result)}</span>{/if}
			</h3>
			<div class="actions">
				<Button
					size="sm"
					disabled={position < 1}
					onclick={() => desk.look(desk.rows[position - 1]!.row)}
				>
					{tr('Previous')}
				</Button>
				<Button
					size="sm"
					disabled={position < 0 || position >= desk.rows.length - 1}
					onclick={() => desk.look(desk.rows[position + 1]!.row)}
				>
					{tr('Next')}
				</Button>
			</div>
		</div>
		<TaskStatus task={desk.looking} />
		{#if event}
			{#if event.means}<p>{tr(event.means)}</p>{/if}
			{#if event.message}<p class="message">{event.message}</p>{/if}
			<p class="hint muted">
				{exact(event.time)} · <bdi dir="ltr">{utc(event.time)}</bdi>
			</p>
			{#if event.values.length}
				<dl class="values">
					{#each event.values as { name, value, note }, i (i)}
						<div>
							<dt><bdi dir="ltr">{name || 'Data'}</bdi></dt>
							<dd>
								{#if value && value !== '-'}
									<button
										type="button"
										title={tr('Show all log entries with this value')}
										onclick={() => same(value)}
									>
										<bdi>{value.length > 2000 ? `${value.slice(0, 2000)}…` : value}</bdi>
									</button>
								{:else}–{/if}
								{#if note}<span class="muted">{tr(note)}</span>{/if}
							</dd>
						</div>
					{/each}
				</dl>
				<p class="hint muted">
					{tr(
						'Choose a value to see all log entries with it, such as an address or a sign-in number.'
					)}
				</p>
			{/if}
			<dl class="values system">
				{#each system as [name, value] (name)}
					<div>
						<dt><bdi dir="ltr">{name}</bdi></dt>
						<dd><bdi>{value}</bdi></dd>
					</div>
				{/each}
			</dl>
			<details>
				<summary>XML</summary>
				<pre dir="ltr">{event.xml}</pre>
			</details>
			<div class="actions">
				<CopyButton variant="ghost" label={uiLabel('Copy XML')} text={() => event.xml} />
			</div>
		{/if}
	</section>
{/if}

<section class="card pane" aria-labelledby="evtx-save">
	<h3 id="evtx-save">{tr('Save these log entries')}</h3>
	<div class="actions">
		<Button
			icon="download"
			disabled={desk.saving.busy || !desk.count}
			onclick={() => desk.saveEvents('csv')}
		>
			{tr('Save as CSV')}
		</Button>
		<Button
			icon="download"
			disabled={desk.saving.busy || !desk.count}
			onclick={() => desk.saveEvents('xlsx')}
		>
			{tr('Save for Excel')}
		</Button>
		<Button
			icon="download"
			disabled={desk.saving.busy || !desk.count}
			onclick={() => desk.saveEvents('json')}
		>
			{tr('Save as JSON')}
		</Button>
	</div>
	<p class="hint muted">
		{tr('Filter by one event ID first, and each of its values gets a column of its own.')}
	</p>
	<FormulaGuard bind:checked={desk.safe} />
</section>

<style>
	form {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 11rem), 1fr));
		gap: var(--s-3);
		align-items: end;
	}
	form > div {
		display: grid;
		gap: var(--s-1);
		min-width: 0;
	}
	form label {
		font-size: var(--fs-14);
		font-weight: 550;
	}
	form .input {
		width: 100%;
		min-width: 0;
	}
	@media (min-width: 700px) {
		.wide {
			grid-column: span 2;
		}
	}
	.between {
		justify-content: space-between;
	}
	.wrap {
		max-height: 38rem;
		overflow: auto;
		border: 1px solid var(--line);
		border-radius: var(--r-input);
	}
	table {
		width: 100%;
		border-collapse: collapse;
		font-size: var(--fs-14);
	}
	th,
	td {
		padding: var(--s-1) var(--s-2);
		border-bottom: 1px solid var(--line);
		text-align: start;
		vertical-align: top;
	}
	thead th {
		position: sticky;
		z-index: 1;
		top: 0;
		background: var(--tile);
		white-space: nowrap;
	}
	tbody tr {
		cursor: pointer;
	}
	tbody tr:hover {
		background: var(--tile);
	}
	tbody tr.on {
		background: var(--primary-soft);
	}
	.time {
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
	}
	.level {
		color: var(--muted);
		white-space: nowrap;
	}
	.bad {
		color: inherit;
		font-weight: 600;
	}
	/* Large enough to hit, and still on one line with the text beside it. */
	td button {
		min-width: 24px;
		min-height: 24px;
		margin-block: -1.5px;
		padding: 0;
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		font-weight: 600;
		text-align: start;
		cursor: pointer;
	}
	.what {
		width: 60%;
		overflow-wrap: anywhere;
	}
	.what > * {
		display: block;
	}
	.gist {
		display: -webkit-box;
		overflow: hidden;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
	}
	.end {
		max-width: 14rem;
		overflow-wrap: anywhere;
	}
	.message {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		max-height: 24rem;
		overflow: auto;
	}
	.values {
		display: grid;
		gap: 0;
		margin: 0;
		font-size: var(--fs-14);
	}
	.values > div {
		display: grid;
		grid-template-columns: minmax(8rem, 14rem) minmax(0, 1fr);
		gap: 0 var(--s-3);
		padding: var(--s-1) 0;
		border-top: 1px solid var(--line);
	}
	.values dt {
		color: var(--muted);
		overflow-wrap: anywhere;
	}
	.values .muted {
		font-weight: 400;
	}
	.values dd {
		display: flex;
		flex-wrap: wrap;
		gap: 0 var(--s-3);
		margin: 0;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.values button {
		min-width: 24px;
		max-width: 100%;
		min-height: 24px;
		margin-block: -1.5px;
		padding: 0;
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		text-align: start;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		cursor: pointer;
	}
	.values button:hover {
		text-decoration: underline;
	}
	pre {
		max-height: 32rem;
		overflow: auto;
		font-family: var(--font-mono);
		font-size: var(--fs-12);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		tab-size: 2;
	}
	/* Cards instead of columns, because a phone is too narrow for a table. */
	@media (max-width: 640px) {
		thead {
			display: none;
		}
		table,
		tbody {
			display: block;
		}
		tbody tr {
			display: grid;
			grid-template-columns: auto auto minmax(0, 1fr);
			gap: 0 var(--s-3);
			padding: var(--s-2);
			border-bottom: 1px solid var(--line);
		}
		td {
			padding: 0;
			border: 0;
		}
		.what,
		.end {
			grid-column: 1 / -1;
			width: auto;
			max-width: none;
		}
		.values > div {
			grid-template-columns: minmax(0, 1fr);
		}
	}
</style>
