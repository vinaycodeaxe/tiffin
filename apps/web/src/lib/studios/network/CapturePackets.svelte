<script lang="ts">
	import { uiLabel } from '@tiffin/core';
	import type { Detail } from '@tiffin/tools/security/pcap/explain';
	import type { Row } from '@tiffin/tools/security/pcap/capture';
	import type { Overview } from '@tiffin/tools/security/pcap/overview';
	import { NOTE } from '@tiffin/tools/security/pcap/notes';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import FormulaGuard from '../data/FormulaGuard.svelte';
	import Pager from '../data/Pager.svelte';
	import TaskStatus from '../data/TaskStatus.svelte';
	import { PAGE, type CaptureDesk } from './capture-desk.svelte.js';
	import PacketBytes from './PacketBytes.svelte';
	import PacketTree from './PacketTree.svelte';
	import { hexRows } from './text.js';
	import { exact, utc } from './time.js';

	let { desk, overview }: { desk: CaptureDesk; overview: Overview } = $props();
	let chosen = $state.raw<Detail>();
	let tree = $state<{ reveal: (detail: Detail) => Promise<void> }>();
	let table = $state<HTMLElement>();

	const packet = $derived(desk.packet);
	$effect(() => {
		void packet;
		chosen = undefined;
	});
	const device = $derived(
		overview.devices.find((one) => !one.router)?.addresses[0] ?? overview.pairs[0]?.a.address
	);
	const examples = $derived(
		[
			device ? `${device.includes(':') ? 'ipv6.addr' : 'ip.addr'} == ${device}` : '',
			overview.counts.names ? 'dns' : '',
			overview.counts.web ? 'http.request' : '',
			overview.counts.tls ? 'tls.handshake.type == 1' : '',
			'tcp.flags.reset == 1'
		].filter(Boolean)
	);
	const EXAMPLE = 'ip.addr == 10.0.0.5 and tcp.port == 443';
	const GUIDE: [string, string][] = [
		['ip.addr == 10.0.0.0/8', uiLabel('From or to an address, or a whole network')],
		['dns or tcp.port == 443', uiLabel('Protocols and ports, joined with “and”, “or” and “not”')],
		['http.request.method == "POST"', uiLabel('Any field: open a packet and choose one')],
		['"invoice"', uiLabel('Text anywhere in a packet')]
	];

	const notes = (row: Row) =>
		[
			row.notes & NOTE.again ? tr('sent again') : '',
			row.notes & NOTE.missing ? tr('gap before') : '',
			row.notes & NOTE.broken ? tr('damaged') : ''
		].filter(Boolean);
	const place = (address: string, port: number) => (port < 0 ? address : `${address}:${port}`);

	function keydown(event: KeyboardEvent) {
		if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
		const buttons = [...(table?.querySelectorAll<HTMLElement>('tbody button') ?? [])];
		const next =
			buttons[buttons.indexOf(event.target as HTMLElement) + (event.key === 'ArrowDown' ? 1 : -1)];
		if (!next) return;
		event.preventDefault();
		next.focus();
		next.click();
	}

	/** The smallest part that a byte belongs to. */
	function pick(at: number) {
		let best: Detail | undefined;
		const walk = (list: Detail[]) => {
			for (const one of list) {
				if (
					one.at >= 0 &&
					at >= one.at &&
					at < one.end &&
					(!best || one.end - one.at <= best.end - best.at) &&
					one !== packet?.layers[0]
				)
					best = one;
				if (one.inside) walk(one.inside);
			}
		};
		walk(packet?.layers ?? []);
		if (!best) return;
		chosen = best;
		void tree?.reveal(best);
	}
	/** The filter that finds packets with the same value. */
	const filter = $derived.by(() => {
		const key = chosen?.keys?.[0];
		if (!key || key === 'frame') return '';
		const { raw, value } = chosen!;
		if (raw === key) return key;
		// Addresses are numbers inside, and are written as everybody knows them.
		if (
			/^(?:\d+\.\d+\.\d+\.\d+|[0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,}|[0-9a-f]{2}(?::[0-9a-f]{2}){5})$/i.test(
				value
			)
		)
			return `${key} == ${value}`;
		return `${key} == ${typeof raw === 'number' ? raw : `"${String(raw).replace(/["\\]/g, '\\$&')}"`}`;
	});
	const lines = (list: Detail[], deep = 0): string =>
		list
			.map(
				(one) =>
					`${'  '.repeat(deep)}${one.name}${one.value ? `: ${one.value}` : ''}\n${one.inside ? lines(one.inside, deep + 1) : ''}`
			)
			.join('');
	const position = $derived(desk.rows.findIndex((row) => row.number === packet?.number));
</script>

<section class="card pane" aria-labelledby="pcap-packets">
	<h2 id="pcap-packets" tabindex="-1">{tr('Data packets')}</h2>
	<form
		onsubmit={(event) => {
			event.preventDefault();
			void desk.show(desk.typed.trim());
		}}
	>
		<label for="pcap-filter">{tr('Filter')}</label>
		<div class="line">
			<input
				id="pcap-filter"
				class="input mono"
				type="search"
				dir="ltr"
				autocomplete="off"
				autocapitalize="off"
				spellcheck="false"
				placeholder={EXAMPLE}
				bind:value={desk.typed}
			/>
			<Button type="submit" variant="primary" icon="list-filter">{tr('Apply filter')}</Button>
		</div>
	</form>
	<div class="actions examples">
		{#each examples as example (example)}
			<Button size="sm" onclick={() => desk.show(example)}><code>{example}</code></Button>
		{/each}
	</div>
	<details>
		<summary>{tr('What can I type here?')}</summary>
		<dl class="facts">
			{#each GUIDE as [example, meaning] (example)}
				<div>
					<dt><code dir="ltr">{example}</code></dt>
					<dd>{tr(meaning)}</dd>
				</div>
			{/each}
		</dl>
		<p class="hint muted">
			{tr('It’s a part of the filter language of Wireshark. Anything else is looked for as text.')}
		</p>
	</details>
	<TaskStatus task={desk.reading} oncancel={desk.stop} />
	<div class="actions between">
		<p role="status">
			{#if desk.text}
				{tr('Data packets: {count} of {total}', {
					count: desk.count.toLocaleString(language.intl),
					total: overview.packets.toLocaleString(language.intl)
				})}
				{#if desk.said !== desk.text}<span class="muted mono">
						<bdi dir="ltr">{desk.said}</bdi>
					</span>{/if}
			{:else}
				{tr('Data packets: {count}', { count: overview.packets.toLocaleString(language.intl) })}
			{/if}
		</p>
		{#if desk.text}
			<Button size="sm" variant="ghost" icon="x" onclick={() => desk.show('')}>
				{tr('Clear')}
			</Button>
		{/if}
	</div>

	{#if desk.rows.length}
		<!-- Each row is opened by the button with its number. A click anywhere else in it does the same. -->
		<div class="wrap" bind:this={table} onkeydown={keydown} role="presentation">
			<table dir="ltr">
				<thead>
					<tr>
						<th scope="col" class="num">{tr('Packet number')}</th>
						<th scope="col" class="num">{tr('Seconds')}</th>
						<th scope="col">{tr('Sending address')}</th>
						<th scope="col">{tr('Receiving address')}</th>
						<th scope="col">{tr('Protocol')}</th>
						<th scope="col" class="num">{tr('Bytes')}</th>
						<th scope="col">{tr('Content')}</th>
					</tr>
				</thead>
				<tbody>
					{#each desk.rows as row (row.number)}
						{@const from = place(row.from, row.fromPort)}
						{@const to = place(row.to, row.toPort)}
						<tr
							class:on={row.number === packet?.number}
							onclick={(event) => {
								if (!(event.target as HTMLElement).closest('button')) void desk.look(row.number);
							}}
						>
							<th scope="row" class="num">
								<button
									type="button"
									aria-label={tr('Data packet {number}', { number: row.number })}
									aria-pressed={row.number === packet?.number}
									onclick={() => desk.look(row.number)}
								>
									{row.number}
								</button>
							</th>
							<td class="num time">{row.time.toFixed(6)}</td>
							<td class="end from" title={from}><bdi>{from}</bdi></td>
							<td class="end to" title={to}><bdi>{to}</bdi></td>
							<td class="proto">{row.protocol}</td>
							<td class="num size">{row.size}</td>
							<td class="info" title={row.info}>
								{#each notes(row) as note (note)}<span class="note">{note}</span>{/each}
								<bdi>{row.info}</bdi>
							</td>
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
	{:else if desk.text && !desk.reading.busy && !desk.reading.error}
		<p>{tr('No matches')}</p>
	{/if}
</section>

{#if packet}
	<section class="card pane" aria-labelledby="pcap-packet">
		<div class="actions between">
			<h3 id="pcap-packet" tabindex="-1">
				{tr('Data packet {number}', { number: packet.number.toLocaleString(language.intl) })}
			</h3>
			<div class="actions">
				<Button
					size="sm"
					disabled={position < 1}
					onclick={() => desk.look(desk.rows[position - 1]!.number)}
				>
					{tr('Previous')}
				</Button>
				<Button
					size="sm"
					disabled={position < 0 || position >= desk.rows.length - 1}
					onclick={() => desk.look(desk.rows[position + 1]!.number)}
				>
					{tr('Next')}
				</Button>
			</div>
		</div>
		<p class="hint">
			<bdi class="mono">{packet.info}</bdi><br />
			<span class="muted">{exact(packet.time)} · <bdi dir="ltr">{utc(packet.time)}</bdi></span>
		</p>
		<div class="both">
			<PacketTree
				bind:this={tree}
				layers={packet.layers}
				{chosen}
				onchoose={(detail: Detail) => (chosen = detail)}
			/>
			<div>
				<PacketBytes
					bytes={packet.bytes}
					from={chosen?.at ?? -1}
					to={chosen?.end ?? -1}
					onpick={pick}
				/>
			</div>
		</div>
		<div class="actions">
			{#if filter}
				<Button size="sm" icon="list-filter" onclick={() => desk.show(filter)}>
					<span>
						{tr('Filter')}:
						<code dir="ltr">{filter.length > 80 ? `${filter.slice(0, 80)}…` : filter}</code>
					</span>
				</Button>
			{/if}
			{#if packet.talk >= 0}
				<Button
					size="sm"
					variant="ghost"
					icon="messages-square"
					onclick={() => desk.listen(packet.talk)}
				>
					{tr('Network conversation')}
				</Button>
			{/if}
			<CopyButton
				variant="ghost"
				label={uiLabel('Copy details')}
				text={() => lines(packet.layers)}
			/>
			<CopyButton
				variant="ghost"
				label={uiLabel('Copy bytes')}
				text={() => hexRows(packet.bytes)}
			/>
		</div>
	</section>
{/if}

<section class="card pane" aria-labelledby="pcap-save">
	<h3 id="pcap-save">{tr('Save these packets')}</h3>
	<div class="actions">
		<Button
			icon="download"
			disabled={desk.saving.busy || !desk.count}
			onclick={() => desk.savePackets('csv')}
		>
			{tr('Save as CSV')}
		</Button>
		<Button
			icon="download"
			disabled={desk.saving.busy || !desk.count}
			onclick={() => desk.savePackets('capture')}
		>
			{tr('Save as PCAP')}
		</Button>
		<Button
			icon="eye-off"
			disabled={desk.saving.busy || !desk.count}
			onclick={() => desk.savePackets('share')}
		>
			{tr('Save a copy to share')}
		</Button>
	</div>
	<p class="hint muted">
		{tr(
			'A copy to share has only headers, with other addresses. Names, pages and passwords are left out. Ports, sizes and times stay.'
		)}
	</p>
	<FormulaGuard bind:checked={desk.safe} />
</section>

<style>
	form {
		display: grid;
		gap: var(--s-1);
	}
	.line {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-2);
	}
	.line .input {
		flex: 1 1 14rem;
	}
	code {
		font-size: var(--fs-12);
		overflow-wrap: anywhere;
	}
	.between {
		justify-content: space-between;
	}
	dt code {
		color: var(--text);
	}
	dd {
		font-size: var(--fs-14);
		font-weight: 400;
	}
	.wrap {
		max-height: 34rem;
		overflow: auto;
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		overflow-wrap: normal;
	}
	table {
		width: 100%;
		border-collapse: separate;
		border-spacing: 0;
		table-layout: fixed;
		font-family: var(--font-mono);
		font-size: var(--fs-12);
	}
	th,
	td {
		padding: 5px var(--s-2);
		border-bottom: 1px solid var(--line);
		overflow: hidden;
		text-align: start;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	thead th {
		position: sticky;
		top: 0;
		z-index: 1;
		background: var(--tile);
	}
	thead th:nth-child(1) {
		width: 5.5rem;
	}
	thead th:nth-child(2) {
		width: 7rem;
	}
	thead th:nth-child(3),
	thead th:nth-child(4) {
		width: 11.5rem;
	}
	thead th:nth-child(5) {
		width: 6rem;
	}
	thead th:nth-child(6) {
		width: 4.5rem;
	}
	.num {
		text-align: end;
		font-variant-numeric: tabular-nums;
	}
	tbody tr {
		cursor: pointer;
	}
	tbody tr:hover > * {
		background: var(--tile);
	}
	tbody tr.on > * {
		background: var(--primary-soft);
	}
	tbody button {
		min-width: 24px;
		min-height: 24px;
		padding: 0;
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		cursor: pointer;
	}
	.note {
		margin-inline-end: var(--s-1);
		padding: 0 5px;
		border: 1px solid var(--line-strong);
		border-radius: 999px;
		color: var(--muted);
	}
	.both {
		display: grid;
		gap: var(--s-3);
		align-items: start;
	}
	.both > div {
		display: grid;
		justify-items: start;
		gap: var(--s-2);
		min-width: 0;
	}
	.both :global(.bytes) {
		max-width: 100%;
	}
	@media (min-width: 900px) {
		.both {
			grid-template-columns: minmax(0, 1fr) auto;
		}
	}
	/* Two lines for each packet, because seven columns don't fit. */
	@media (max-width: 760px) {
		table,
		tbody {
			display: block;
		}
		thead {
			display: none;
		}
		tbody tr {
			display: grid;
			grid-template-columns: auto auto minmax(0, 1fr) auto;
			align-items: baseline;
			gap: 0 var(--s-3);
			padding: var(--s-2);
			border-bottom: 1px solid var(--line);
		}
		tbody tr.on {
			background: var(--primary-soft);
		}
		tbody tr > * {
			padding: 0;
			border: 0;
			background: none !important;
			white-space: normal;
			overflow-wrap: anywhere;
		}
		/* Protocol, number, time and size share the first line. */
		.proto,
		tbody th,
		.time,
		.size {
			grid-row: 1;
			white-space: nowrap;
		}
		.proto {
			font-weight: 600;
		}
		.time,
		.size {
			color: var(--muted);
		}
		.end,
		.info {
			grid-column: 1 / -1;
		}
		.to::before {
			content: '→ ';
		}
		.info {
			max-height: 3.4em;
		}
		tbody button {
			min-width: 44px;
			min-height: 24px;
			text-align: start;
		}
	}
</style>
