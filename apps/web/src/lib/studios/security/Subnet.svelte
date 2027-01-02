<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { messageDetail, phrase, uiLabel, type UiMessage } from '@tiffin/core';
	import { csvField } from '@tiffin/tools/lib/money';
	import {
		bitsOf,
		blocksOf,
		classOf,
		CLOUDS,
		factsOf,
		fit,
		halvingsOf,
		kindOf,
		lastOf,
		maskOf,
		merge,
		overlapsIn,
		readAddress,
		readList,
		readNeeds,
		readNetwork,
		reverseZone,
		showAddress,
		showNetwork,
		showWhole,
		split,
		type Network,
		type Overlap
	} from '@tiffin/tools/lib/subnet';
	import { makeFile } from '@tiffin/tools/lib/util';
	import { plain } from '#lib/i18n/languages.js';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { cancelQueryWrite, queryChoice, readQuery, writeQuery } from '#lib/url-state.js';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import CalcActions from '../CalcActions.svelte';
	import { studioDownloads } from '../downloads';
	import AddressBits from './AddressBits.svelte';

	const MODES = ['one', 'list'] as const;
	const WAYS = ['equal', 'need'] as const;
	const PLACES = ['own', 'aws', 'azure', 'google'] as const;
	const START = '192.168.1.10/24';
	const NEEDS = 'Office 50, Guests 20, Cameras 10';
	const LIST = '10.0.0.0/24\n10.0.1.0/24\n10.0.1.128/25\n10.0.2.0 - 10.0.2.99';
	/** Rows on the page. A file has them all. */
	const SHOWN = 256;
	/** A longer list makes no link that anybody can send. */
	const LINKED = 1500;

	const downloads = studioDownloads();
	let mode = $state<(typeof MODES)[number]>('one');
	let text = $state(START);
	let place = $state<(typeof PLACES)[number]>('own');
	let way = $state<(typeof WAYS)[number]>('equal');
	let doubled = $state(2);
	let needs = $state(NEEDS);
	let list = $state(LIST);
	let inside = $state('');

	/** The result, or what's wrong with what was typed. */
	function attempt<T>(run: () => T): { value?: T; error?: UiMessage } {
		try {
			return { value: run() };
		} catch (e) {
			return { error: messageDetail(e) };
		}
	}
	const read = $derived(attempt(() => readNetwork(text)));
	const network = $derived(read.value?.network);
	const cloud = $derived(CLOUDS[place]);
	const facts = $derived(network && factsOf(network, cloud));

	const number = (value: bigint | number) => value.toLocaleString(language.intl);
	/** 2⁸ */
	const power = (bits: number) =>
		`2${String(bits).replace(/\d/g, (digit) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(digit)]!)}`;
	const range = (family: Network['family'], first: bigint, last: bigint) =>
		first === last
			? showAddress(family, first)
			: `${showAddress(family, first)} – ${showAddress(family, last)}`;

	const rows = $derived.by((): [label: string, value: string][] => {
		if (!network || !facts) return [];
		const { family, base, prefix } = network;
		const rest = bitsOf(family) - prefix;
		const { kind, source } = kindOf(network);
		const all: [string, string | false][] = [
			[tr('Network'), showNetwork(network)],
			[tr('For devices'), facts.usable ? range(family, facts.first, facts.last) : '–'],
			[tr('Broadcast address'), family === 4 && prefix < 31 && showAddress(4, lastOf(network))],
			[tr('Subnet mask'), family === 4 && showAddress(4, maskOf(prefix))],
			[tr('Wildcard mask'), family === 4 && showAddress(4, maskOf(prefix) ^ 0xffffffffn)],
			[tr('Number of addresses'), `${number(facts.total)} = ${power(rest)}`],
			[
				tr('Left for devices'),
				facts.usable === facts.total
					? number(facts.usable)
					: `${number(facts.usable)} = ${power(rest)} − ${facts.total - facts.usable}`
			],
			[tr('Kind'), [tr(kind), source].filter(Boolean).join(' · ')],
			[tr('Class (before 1993)'), classOf(network)],
			[tr('Written in full'), family === 6 && showWhole(base)],
			[
				tr('As a number'),
				family === 4 && `${base} · 0x${base.toString(16).toUpperCase().padStart(8, '0')}`
			],
			[tr('Reverse DNS zone'), reverseZone(network)]
		];
		return all.filter((row): row is [string, string] => !!row[1]);
	});
	/** Its own address and the broadcast look like any other, but no device can have them. */
	const isTaken = $derived(
		!!network &&
			!!read.value &&
			network.family === 4 &&
			network.prefix < 31 &&
			/[/\s]/.test(text.trim()) &&
			[network.base, lastOf(network)].includes(read.value.address.value)
	);

	// ── Parts ──────────────────────────────────────────────────────────────
	const room = $derived(network ? bitsOf(network.family) - network.prefix : 0);
	const choices = $derived(network ? halvingsOf(network, cloud) : []);
	const halvings = $derived(choices.findLast((count) => count <= doubled) ?? choices[0] ?? 0);
	interface Row {
		name: string;
		needed?: number;
		network: Network;
	}
	const plan = $derived(
		attempt((): { parts: Row[]; free: Network[]; needed?: number } => {
			if (!network || !room) return { parts: [], free: [] };
			if (way === 'equal' || network.family === 6)
				return !halvings
					? { parts: [], free: [] }
					: {
							parts: split(network, network.prefix + halvings, 2 ** halvings).map((part, i) => ({
								name: String(i + 1),
								network: part
							})),
							free: []
						};
			const found = fit(network, readNeeds(needs), cloud);
			if ('needed' in found) return { parts: [], free: [], needed: found.needed };
			return {
				parts: found.parts.map(({ name, devices, network: part }, i) => ({
					name: name || String(i + 1),
					needed: devices,
					network: part
				})),
				free: found.free
			};
		})
	);
	const parts = $derived(plan.value?.parts ?? []);
	const columns = $derived([
		tr('Name'),
		...(parts[0]?.needed === undefined ? [] : [tr('Needed')]),
		tr('Network'),
		tr('For devices'),
		...(network?.family === 4 ? [tr('Broadcast address')] : []),
		tr('Left for devices')
	]);
	function cells({ name, needed, network: part }: Row): string[] {
		const { first, last, usable } = factsOf(part, cloud);
		return [
			name,
			...(needed === undefined ? [] : [String(needed)]),
			showNetwork(part),
			usable ? range(part.family, first, last) : '–',
			...(part.family === 4 ? [part.prefix < 31 ? showAddress(4, lastOf(part)) : '–'] : []),
			String(usable)
		];
	}
	function saveParts() {
		const lines = [columns, ...parts.map(cells)].map((row) => row.map(csvField).join(','));
		downloads.save(makeFile('subnets.csv', 'text/csv', plain(`\ufeff${lines.join('\r\n')}\r\n`)));
	}

	// ── Lists ──────────────────────────────────────────────────────────────
	const items = $derived(attempt(() => readList(list)));
	const ranges = $derived(merge(items.value ?? []));
	const merged = $derived(ranges.flatMap(blocksOf));
	const total = $derived(ranges.reduce((sum, { first, last }) => sum + last - first + 1n, 0n));
	const overlaps = $derived(overlapsIn(items.value ?? []));
	const searched = $derived(inside.trim() ? attempt(() => readAddress(inside)) : undefined);
	const holders = $derived(
		(items.value ?? []).filter(
			({ family, first, last }) =>
				searched?.value?.family === family &&
				searched.value.value >= first &&
				searched.value.value <= last
		)
	);
	const HOW: Record<Overlap['how'], UiMessage> = {
		same: uiLabel('{a} and {b} are the same.'),
		inside: uiLabel('{b} lies inside {a}.'),
		part: uiLabel('{a} and {b} have some addresses in common.')
	};

	// ── The link ───────────────────────────────────────────────────────────
	onMount(() => {
		const q = readQuery();
		mode = queryChoice(q, 'mode', MODES, 'one');
		place = queryChoice(q, 'cloud', PLACES, 'own');
		way = queryChoice(q, 'by', WAYS, 'equal');
		text = q.get('net')?.slice(0, 100) || START;
		needs = q.get('needs')?.slice(0, LINKED) || NEEDS;
		list = q.get('list')?.slice(0, LINKED).replaceAll(',', '\n') || LIST;
		const count = Math.log2(Number(q.get('parts')));
		if (Number.isInteger(count) && count > 0) doubled = count;
	});
	onDestroy(cancelQueryWrite);
	let untouched = true;
	$effect(() => {
		const values =
			mode === 'one'
				? {
						net: text.trim(),
						cloud: place === 'own' ? '' : place,
						by: way === 'equal' ? '' : way,
						parts: way === 'equal' && doubled !== 2 ? 2 ** doubled : '',
						needs: way === 'need' && needs.length < LINKED ? needs.trim() : ''
					}
				: { mode, list: list.length < LINKED ? list.trim().replace(/\s*\n\s*/g, ',') : '' };
		// The address stays as it is until somebody changes something.
		if (untouched) untouched = false;
		else writeQuery(values);
	});
	function reset() {
		[text, place, way, doubled, needs, list, inside] = [START, 'own', 'equal', 2, NEEDS, LIST, ''];
	}
	function setPrefix(prefix: number) {
		if (read.value)
			text = `${showAddress(read.value.address.family, read.value.address.value)}/${prefix}`;
	}
</script>

{#snippet problem(error: UiMessage | undefined)}
	{#if error}
		<p class="problem" role="alert">
			<Icon name="triangle-exclamation-point" size={16} />
			{tr(error)}
		</p>
	{/if}
{/snippet}

<div class="studio">
	<Segmented
		label={tr('Mode')}
		bind:value={mode}
		options={[
			{ value: 'one', label: uiLabel('One network') },
			{ value: 'list', label: uiLabel('Ranges and lists') }
		]}
	/>
	{#if mode === 'one'}
		<section class="card pane" aria-label={tr('One network')}>
			<div class="row">
				<label class="field grow">
					{tr('Address and size')}
					<input
						class="input mono big"
						dir="ltr"
						autocomplete="off"
						autocapitalize="off"
						spellcheck="false"
						aria-invalid={!!read.error}
						bind:value={text}
					/>
				</label>
				<label class="field grow">
					<span>
						{tr('Size')}
						{#if network}<span class="mono" dir="ltr">/{network.prefix}</span>{/if}
					</span>
					<input
						type="range"
						min="0"
						max={network ? bitsOf(network.family) : 32}
						disabled={!network}
						bind:value={() => network?.prefix ?? 24, setPrefix}
					/>
				</label>
				<label class="field">
					{tr('Used in')}
					<select class="input" bind:value={place}>
						<option value="own">{tr('Own network')}</option>
						{#each Object.entries(CLOUDS) as [id, { name }] (id)}
							<option value={id}>{name}</option>
						{/each}
					</select>
				</label>
			</div>
			{@render problem(read.error)}
			{#if network && facts && read.value}
				<AddressBits {network} address={read.value.address.value} />
				{#if isTaken}
					<p class="note">
						{tr(
							'{address} stands for the network itself or for all its devices. No device can have it.',
							{ address: showAddress(4, read.value.address.value) }
						)}
					</p>
				{/if}
				{#if cloud && facts.allowed}
					<p class="note">
						{tr('{cloud} allows subnets from /{largest} to /{smallest}.', {
							cloud: cloud.name,
							largest: facts.allowed[0],
							smallest: facts.allowed[1]
						})}
					</p>
				{:else if cloud && facts.taken.length}
					<p class="note">
						{tr('{cloud} keeps {count} addresses of every subnet for itself: {addresses}', {
							cloud: cloud.name,
							count: facts.taken.length,
							addresses: facts.taken
								.map((address) => showAddress(network.family, address))
								.join(', ')
						})}
					</p>
				{/if}
				<dl>
					{#each rows as [label, value] (label)}
						<div>
							<dt>{label}</dt>
							<dd><bdi>{value}</bdi></dd>
						</div>
					{/each}
				</dl>
				<div class="row">
					<CopyButton
						text={() => plain(rows.map((row) => row.join(': ')).join('\n'))}
						label={tr('Copy result')}
					/>
				</div>
			{/if}
		</section>
		{#if network && room}
			<section class="card pane" aria-labelledby="subnet-split">
				<h2 id="subnet-split">{tr('Split it')}</h2>
				{#if network.family === 4}
					<Segmented
						label={tr('Split it')}
						size="sm"
						bind:value={way}
						options={[
							{ value: 'equal', label: uiLabel('Parts of equal size') },
							{ value: 'need', label: uiLabel('By number of devices') }
						]}
					/>
				{/if}
				{#if (way === 'equal' || network.family === 6) && cloud && !choices.length}
					<p class="note">
						{tr('{cloud} allows subnets from /{largest} to /{smallest}.', {
							cloud: cloud.name,
							largest: cloud.sizes[network.family][0],
							smallest: cloud.sizes[network.family][1]
						})}
					</p>
				{:else if way === 'equal' || network.family === 6}
					<label class="field">
						{tr('How many parts')}
						<select class="input" bind:value={() => halvings, (value) => (doubled = value)}>
							{#each choices as choice (choice)}
								{@const part = { ...network, prefix: network.prefix + choice }}
								<option value={choice}>
									{tr('{count} × /{prefix}, each with {devices} devices', {
										count: number(2 ** choice),
										prefix: part.prefix,
										devices: number(factsOf(part, cloud).usable)
									})}
								</option>
							{/each}
						</select>
					</label>
				{:else}
					<label class="field">
						{tr('Devices in each part')}
						<textarea class="input" rows="2" dir="auto" bind:value={needs}></textarea>
					</label>
				{/if}
				{@render problem(plan.error)}
				{#if plan.value?.needed !== undefined}
					<p class="problem" role="alert">
						<Icon name="triangle-exclamation-point" size={16} />
						{plan.value.needed < 0
							? tr('No network has room for that many.')
							: tr('There isn’t enough room. It takes a /{prefix}.', {
									prefix: plan.value.needed
								})}
					</p>
				{/if}
				{#if parts.length}
					<!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard scrolling) -->
					<div class="table" role="region" aria-label={tr('Parts')} tabindex="0">
						<table>
							<thead>
								<tr>
									{#each columns as column (column)}<th scope="col">{column}</th>{/each}
								</tr>
							</thead>
							<tbody>
								{#each parts.slice(0, SHOWN) as part, i (i)}
									<tr>
										{#each cells(part) as cell, j (j)}
											<td class:mono={j > 0}><bdi>{cell}</bdi></td>
										{/each}
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
					{#if parts.length > SHOWN}
						<p class="muted">{tr('and {count} more', { count: number(parts.length - SHOWN) })}</p>
					{/if}
					{#if plan.value?.free.length}
						<p>
							{tr('Still free: {networks}', {
								networks: plan.value.free.map(showNetwork).join(', ')
							})}
						</p>
					{/if}
					<div class="row">
						<Button size="sm" icon="download" onclick={saveParts}>{tr('Download CSV')}</Button>
						<CopyButton
							text={() => parts.map((part) => showNetwork(part.network)).join('\n')}
							label={tr('Copy networks')}
						/>
					</div>
				{/if}
			</section>
		{/if}
	{:else}
		<section class="card pane" aria-label={tr('Ranges and lists')}>
			<label class="field">
				{tr('Networks, addresses or ranges, one on each line')}
				<textarea
					class="input mono"
					dir="ltr"
					rows="6"
					autocomplete="off"
					autocapitalize="off"
					spellcheck="false"
					bind:value={list}></textarea>
			</label>
			{@render problem(items.error)}
			{#if merged.length}
				<h2>{tr('As few networks as possible')}</h2>
				<ul class="chips mono" dir="ltr">
					{#each merged.slice(0, SHOWN) as block (showNetwork(block))}
						<li>{showNetwork(block)}</li>
					{/each}
				</ul>
				{#if merged.length > SHOWN}
					<p class="muted">{tr('and {count} more', { count: number(merged.length - SHOWN) })}</p>
				{/if}
				<p>{tr('Number of addresses')}: {number(total)}</p>
				<div class="row">
					<CopyButton text={() => merged.map(showNetwork).join('\n')} label={tr('Copy networks')} />
				</div>
				<h2>{tr('Overlaps')}</h2>
				{#if overlaps.length}
					<ul>
						{#each overlaps as { a, b, how }, i (i)}
							<li>{tr(phrase(HOW[how], { a: a.text, b: b.text }))}</li>
						{/each}
					</ul>
				{:else}
					<p>{tr('None of them overlap.')}</p>
				{/if}
				<label class="field">
					{tr('Is this address in the list?')}
					<input
						class="input mono"
						dir="ltr"
						autocomplete="off"
						autocapitalize="off"
						spellcheck="false"
						placeholder="10.0.1.200"
						bind:value={inside}
					/>
				</label>
				{@render problem(searched?.error)}
				{#if searched?.value}
					<p role="status">
						{holders.length
							? tr('Yes, in {networks}.', { networks: holders.map((item) => item.text).join(', ') })
							: tr('No, it isn’t.')}
					</p>
				{/if}
			{/if}
		</section>
	{/if}
	<CalcActions onreset={reset} />
</div>

<style>
	.studio,
	.pane,
	.field {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
	}
	.studio {
		gap: var(--s-4);
	}
	.pane {
		gap: var(--s-3);
		padding: clamp(12px, 3vw, 24px);
	}
	.field {
		gap: 6px;
		align-content: space-between;
		font-size: var(--fs-14);
		font-weight: 600;
	}
	.field :global(.input) {
		font-weight: 400;
		font-size: var(--fs-16);
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-3);
	}
	.grow {
		flex: 1;
		min-inline-size: min(100%, 220px);
	}
	.field .big {
		font-size: var(--fs-20);
	}
	input[type='range'] {
		inline-size: 100%;
		min-block-size: 44px;
	}
	h2 {
		font-size: var(--fs-20);
	}
	.problem {
		display: flex;
		gap: var(--s-2);
		color: var(--danger);
	}
	.problem :global(svg) {
		flex: none;
		margin-block-start: 4px;
	}
	.note {
		padding: var(--s-2) var(--s-3);
		border-inline-start: 3px solid var(--local);
		background: var(--tile);
		overflow-wrap: anywhere;
	}
	dl {
		display: grid;
		gap: 4px var(--s-5);
		margin: 0;
	}
	@media (width >= 900px) {
		dl {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	dl div {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 0 var(--s-4);
		padding-block: 6px;
		border-block-end: 1px solid var(--line);
	}
	dt {
		color: var(--muted);
		font-size: var(--fs-14);
	}
	dd {
		margin: 0;
		font-family: var(--font-mono);
		font-size: var(--fs-14);
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	.table {
		overflow-x: auto;
		max-block-size: 30rem;
		border: 1px solid var(--line);
		border-radius: var(--r-input);
	}
	table {
		inline-size: 100%;
		border-collapse: collapse;
		font-size: var(--fs-14);
		white-space: nowrap;
	}
	th,
	td {
		padding: 6px 12px;
		border-block-end: 1px solid var(--line);
		text-align: start;
	}
	th {
		position: sticky;
		inset-block-start: 0;
		background: var(--tile);
	}
	ul {
		display: grid;
		gap: 6px;
		margin: 0;
		padding-inline-start: 1.2em;
		overflow-wrap: anywhere;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		padding: 0;
		list-style: none;
	}
	.chips li {
		padding: 4px 10px;
		border-radius: 8px;
		background: var(--tile);
		font-size: var(--fs-14);
	}
</style>
