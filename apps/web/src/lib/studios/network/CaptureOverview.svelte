<script lang="ts">
	import { formatBytes, uiLabel } from '@tiffin/core';
	import type { Rows } from '@tiffin/tools/security/pcap/lists';
	import type { Overview } from '@tiffin/tools/security/pcap/overview';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import type { CaptureDesk } from './capture-desk.svelte.js';
	import { placeText, tell } from './findings.js';
	import Findings from './Findings.svelte';
	import Records from './Records.svelte';
	import Shares from './Shares.svelte';
	import Timeline from './Timeline.svelte';
	import { clock, day } from './time.js';

	let { desk, overview }: { desk: CaptureDesk; overview: Overview } = $props();

	const told = $derived(overview.findings.map(tell));
	const most = $derived(Math.max(1, ...overview.timeline.bytes));
	const busiest = $derived(
		clock(overview.start + overview.timeline.bytes.indexOf(most) * overview.timeline.step)
	);
	const shares = $derived(overview.protocols.slice(0, 8));
	const others = $derived(overview.protocols.slice(8).map(({ name }) => name));
	let devices = $state(8);
	const counted = (count: number) => `× ${count.toLocaleString(language.intl)}`;
	const only = (address: string) =>
		`${/^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(address) ? 'eth.addr' : address.includes(':') ? 'ipv6.addr' : 'ip.addr'} == ${address}`;
	const quoted = (text: string) => `"${text.replace(/["\\]/g, '\\$&')}"`;
	const dots = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(' · ');
	const OFTEN = { value: 'times', label: uiLabel('Most often first'), down: true };
	const TIME = { value: 'first', label: uiLabel('In order of time'), down: false };
	const SIZE = { value: 'size', label: uiLabel('Largest first'), down: true };
</script>

<!-- What a row opens is said only to screen readers, because its look and place tell everybody else. -->
{#snippet packets(text: string, filter: string)}
	<button type="button" class="main" onclick={() => desk.show(filter)}>
		<bdi>{text}</bdi><span class="visually-hidden">: {tr('Data packets')}</span>
	</button>
{/snippet}
{#snippet listen(text: string, talk: number)}
	<button type="button" class="main" onclick={() => desk.listen(talk)}>
		<bdi>{text}</bdi><span class="visually-hidden">: {tr('Network conversation')}</span>
	</button>
{/snippet}

<Findings
	id="pcap-look"
	{told}
	unseen={overview.unseen}
	leads={uiLabel('Data packets')}
	onopen={(i: number) => desk.show(overview.findings[i]!.packets)}
/>

<div class="columns">
	<div>
		<section class="card pane" aria-labelledby="pcap-time">
			<h3 id="pcap-time">{tr('Network traffic')}</h3>
			{#if overview.timeline.bytes.length > 2}
				<Timeline
					values={overview.timeline.bytes}
					label={tr('Bytes over time. Most were sent at {time}: {size}.', {
						time: busiest,
						size: formatBytes(most)
					})}
					start={clock(overview.start)}
					most={formatBytes(most)}
					end={clock(overview.start + overview.length)}
				/>
			{/if}
			<Shares
				rows={shares.map(({ name, bytes }) => ({
					name,
					share: bytes / overview.bytes,
					text: formatBytes(bytes)
				}))}
				onopen={(i: number) => desk.show(shares[i]!.word)}
			/>
			{#if others.length}<p class="hint muted">… {others.join(', ')}</p>{/if}
		</section>

		{#if overview.devices.length}
			<section class="card pane" aria-labelledby="pcap-devices">
				<h3 id="pcap-devices">
					{tr('Devices in this network')}
					<span class="muted">{overview.devices.length.toLocaleString(language.intl)}</span>
				</h3>
				<ul class="devices">
					{#each overview.devices.slice(0, devices) as device (device.mac || device.addresses[0])}
						{@const title = device.names[0] || device.addresses[0] || device.mac}
						<li>
							{@render packets(title, only(device.mac || device.addresses[0]!))}
							{#if device.router}<Chip>{tr('Router')}</Chip>{/if}
							{#if device.random}<Chip>{tr('Private MAC address')}</Chip>{/if}
							<span class="muted">
								<bdi>
									{dots(
										...device.names.slice(1),
										...(device.names.length ? device.addresses : device.addresses.slice(1)),
										title === device.mac ? '' : device.mac,
										device.system,
										device.users.length ? `${tr('User account')}: ${device.users.join(', ')}` : ''
									)}
								</bdi>
							</span>
						</li>
					{/each}
				</ul>
				{#if overview.devices.length > devices}
					<Button size="sm" variant="ghost" icon="chevron-down" onclick={() => (devices += 100)}>
						{tr('Show more ({count} left)', {
							count: (overview.devices.length - devices).toLocaleString(language.intl)
						})}
					</Button>
				{/if}
			</section>
		{/if}

		{#if overview.counts.tls}
			<Records
				{...desk.records('tls')}
				busy={desk.saving.busy}
				title={uiLabel('Encrypted connections (TLS)')}
				hint={uiLabel(
					'What was said stays secret. Names, versions and fingerprints are sent openly at the start.'
				)}
				sorts={[OFTEN, TIME]}
			>
				{#snippet row(one: Rows['tls'])}
					{@render listen(one.name || one.servers[0]!, one.talk)}
					<span class="side"><bdi>{counted(one.times)}</bdi></span>
					<span class="sub">
						<bdi>
							{dots(
								one.quic ? 'QUIC' : '',
								...one.versions,
								...one.ciphers.slice(0, 2),
								...(one.name ? one.servers.slice(0, 3) : []),
								one.alert ? `alert: ${one.alert}` : ''
							)}
						</bdi>
					</span>
					{#if one.ja4.length}
						<span class="sub mono"><bdi>JA4 {one.ja4.join(', ')}</bdi></span>
					{/if}
					{#if one.leaf}
						<span class="sub">
							{tr('Certificate of {name}, issued by {issuer}, valid until {date}', {
								name: one.leaf.name,
								issuer: one.leaf.issuer,
								date: day(one.leaf.to)
							})}
						</span>
					{/if}
				{/snippet}
			</Records>
		{/if}

		{#if overview.radios.length}
			<section class="card pane" aria-labelledby="pcap-radios">
				<h3 id="pcap-radios">
					{tr('Wi-Fi networks')}
					<span class="muted">{overview.radios.length.toLocaleString(language.intl)}</span>
				</h3>
				<ul class="devices">
					{#each overview.radios.slice(0, 100) as radio (radio.station)}
						<li>
							{@render packets(radio.name || radio.station, `wlan.bssid == ${radio.station}`)}
							<span class="muted">
								<bdi>
									{dots(
										radio.security || tr('Not encrypted'),
										radio.channel ? `ch ${radio.channel}` : '',
										radio.station
									)}
								</bdi>
							</span>
						</li>
					{/each}
				</ul>
			</section>
		{/if}
	</div>
	<div>
		<Records
			{...desk.records('pairs')}
			busy={desk.saving.busy}
			title={uiLabel('Who talked with whom')}
			few={8}
			sorts={[{ ...SIZE, value: 'bytes' }]}
		>
			{#snippet row({ a, b, bytes, protocols }: Rows['pairs'])}
				{@render packets(
					`${a.name || a.address} ↔ ${b.name || b.address}`,
					`${only(a.address)} and ${only(b.address)}`
				)}
				<span class="side"><bdi>{formatBytes(bytes)}</bdi></span>
				<span class="sub">
					<bdi>
						{dots(a.name || b.name ? `${a.address} ↔ ${b.address}` : '', protocols.join(', '))}
					</bdi>
				</span>
			{/snippet}
		</Records>

		{#if overview.counts.names}
			<Records
				{...desk.records('names')}
				busy={desk.saving.busy}
				title={uiLabel('Names asked for (DNS)')}
				sorts={[OFTEN, TIME]}
			>
				{#snippet row(one: Rows['names'])}
					{@render packets(
						one.name,
						`${one.source === 'NBNS' ? 'nbns.name' : 'dns.qry.name'} == ${quoted(one.name)}`
					)}
					<span class="side"><bdi>{counted(one.asked)}</bdi></span>
					<span class="sub">
						<bdi dir="ltr">
							{one.source}
							{one.types.join(', ')} →
							{#if one.answered}
								{one.failed || one.answers.slice(0, 6).join(', ') || '∅'}{one.answers.length > 6
									? ' …'
									: ''}
							{:else}
								{tr('no answer')}
							{/if}
						</bdi>
					</span>
				{/snippet}
			</Records>
		{/if}

		{#if overview.counts.web}
			<Records
				{...desk.records('web')}
				busy={desk.saving.busy}
				title={uiLabel('Web requests without encryption (HTTP)')}
				hint={uiLabel('Files from a recording can be harmful. Don’t open what you don’t know.')}
				sorts={[TIME, SIZE]}
			>
				{#snippet row(one: Rows['web'])}
					{@const target = one.target.length > 120 ? `${one.target.slice(0, 120)}…` : one.target}
					{@render listen(`${one.method} ${one.host}${target}`, one.talk)}
					<span class="side">{one.status || '–'}</span>
					<span class="sub">
						<bdi dir="ltr">
							{dots(
								one.answered ? one.type : tr('no answer'),
								one.answered ? formatBytes(one.length) : '',
								`${one.client} → ${one.server}`
							)}
						</bdi>
					</span>
					{#if (one.answered && one.length) || one.sent}
						<div class="does">
							{#if one.answered && one.length}
								<Button
									size="sm"
									variant="ghost"
									icon="download"
									disabled={desk.saving.busy}
									aria-label="{tr('Save')}: {one.name || target}"
									onclick={() => desk.saveWeb(one.id, false)}
								>
									{tr('Save')}
								</Button>
							{/if}
							{#if one.sent}
								<Button
									size="sm"
									variant="ghost"
									icon="upload"
									disabled={desk.saving.busy}
									onclick={() => desk.saveWeb(one.id, true)}
								>
									{tr('Save what was sent')}
								</Button>
							{/if}
						</div>
					{/if}
				{/snippet}
			</Records>
		{/if}

		{#if overview.counts.signIns}
			<Records
				{...desk.records('signIns')}
				busy={desk.saving.busy}
				title={uiLabel('Sign-ins')}
				hint={uiLabel('The list only says whether a password could be read, and never shows it.')}
				sorts={[TIME, OFTEN]}
			>
				{#snippet row(one: Rows['signIns'])}
					{@render listen(`${one.how} · ${one.user || '–'}`, one.talk)}
					<span class="side"><bdi>{counted(one.times)}</bdi></span>
					<span class="sub">
						<bdi dir="ltr">{one.client} → {placeText(one.server)}:{one.port}</bdi>
						{#if one.clear}· {tr('password readable')}{/if}
						{#if one.worked}· {tr('Signed in')}{:else if one.worked === false}· {tr('refused')}{/if}
					</span>
				{/snippet}
			</Records>
		{/if}
	</div>
</div>

<style>
	ul {
		display: grid;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.columns,
	.columns > div {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-4);
		align-items: start;
		align-content: start;
	}
	@media (min-width: 900px) {
		.columns {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	@media (pointer: coarse) {
		.devices .main {
			min-height: 44px;
		}
	}
	h3 span {
		font-weight: 400;
	}
	.devices li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 2px var(--s-2);
		padding: var(--s-2) 0;
		border-top: 1px solid var(--line);
		font-size: var(--fs-14);
	}
	.devices .main {
		min-height: 24px;
		padding: 0;
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		font-weight: 600;
		text-align: start;
		cursor: pointer;
	}
	.devices .main:hover {
		text-decoration: underline;
	}
	.devices .muted {
		flex: 1 1 100%;
	}
</style>
