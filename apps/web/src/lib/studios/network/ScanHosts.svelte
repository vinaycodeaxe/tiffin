<script lang="ts">
	import { uiLabel } from '@tiffin/core';
	import type { HostRow } from '@tiffin/tools/security/nmap/open';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import Chip from '#lib/ui/Chip.svelte';
	import { focusOn } from '../data/focus';
	import Records from './Records.svelte';
	import type { ScanDesk } from './scan-desk.svelte.js';

	let { desk }: { desk: ScanDesk } = $props();

	const host = $derived(desk.host);
	async function open(id: number) {
		await desk.look(id);
		await focusOn('scan-host');
	}
	const open_ = (state: string) => state.startsWith('open');
	const service = (one: { service: string; secure: boolean }) =>
		one.secure && one.service && one.service !== 'https' ? `ssl/${one.service}` : one.service;
</script>

{#snippet scripts(list: { id: string; output: string }[])}
	{#each list as { id, output }, i (i)}
		<details>
			<summary><bdi dir="ltr">{id}</bdi></summary>
			<pre dir="ltr">{output}</pre>
		</details>
	{/each}
{/snippet}

<div class="two">
	{#key desk.search}
		<Records
			{...desk.records('hosts')}
			busy={desk.saving.busy}
			few={0}
			start={desk.search}
			title={uiLabel('Hosts')}
			sorts={[
				{ value: 'address', label: uiLabel('By address'), down: false },
				{ value: 'open', label: uiLabel('Most open ports first'), down: true }
			]}
		>
			{#snippet row(one: HostRow)}
				<button
					type="button"
					class="main"
					aria-current={one.id === desk.id ? 'true' : undefined}
					onclick={() => open(one.id)}
				>
					<bdi dir="ltr">{one.address || one.mac}</bdi>
				</button>
				<span class="side">{one.open.toLocaleString(language.intl)}</span>
				<span class="sub">
					<bdi dir="ltr">
						{[...one.names.slice(0, 2), one.vendor, one.os].filter(Boolean).join(' · ')}
					</bdi>
				</span>
				{#if one.services.length}
					<span class="sub">
						<bdi dir="ltr">
							{one.services.join(', ')}{one.open > one.services.length ? ' …' : ''}
						</bdi>
					</span>
				{/if}
			{/snippet}
		</Records>
	{/key}

	<section class="card pane" aria-labelledby="scan-host">
		<h3 id="scan-host" tabindex="-1">
			{#if host}<bdi dir="ltr">{host.address || host.mac}</bdi>{:else}{tr('Host')}{/if}
		</h3>
		{#if host}
			<dl>
				{#each [[tr('Host name'), host.names.join(', ')], ['MAC', [host.mac, host.vendor]
							.filter(Boolean)
							.join(' · ')], [tr('Operating system'), host.os
							.map(({ name, accuracy }) => `${name}${accuracy < 100 ? ` (${accuracy} %)` : ''}`)
							.join(', ')]] as [name, value] (name)}
					{#if value}
						<div>
							<dt>{name}</dt>
							<dd><bdi dir="ltr">{value}</bdi></dd>
						</div>
					{/if}
				{/each}
			</dl>
			{#if host.ports.length}
				<ul>
					{#each host.ports as port (`${port.number}/${port.protocol}`)}
						<li class:closed={!open_(port.state)}>
							<p class="port">
								<strong dir="ltr">{port.number}/{port.protocol}</strong>
								<bdi dir="ltr">{service(port)}</bdi>
								<Chip>{port.state}</Chip>
							</p>
							{#if port.product || port.extra}
								<p>
									<bdi dir="ltr">
										{[port.product, port.version, port.extra && `(${port.extra})`]
											.filter(Boolean)
											.join(' ')}
									</bdi>
								</p>
							{:else if port.guess && port.service && open_(port.state)}
								<p class="muted">{tr('Only guessed from the number')}</p>
							{/if}
							{@render scripts(port.scripts)}
						</li>
					{/each}
				</ul>
			{:else}
				<p>{tr('No open ports were found.')}</p>
			{/if}
			{#if host.rest.length}
				<p class="hint muted">
					{tr('Not listed')}:
					<bdi dir="ltr">
						{host.rest
							.map(({ count, state }) => `${count.toLocaleString(language.intl)} ${state}`)
							.join(', ')}
					</bdi>
				</p>
			{/if}
			{@render scripts(host.scripts)}
		{:else}
			<p class="muted">{tr('Choose a host to see its ports and what the scripts said.')}</p>
		{/if}
	</section>
</div>

<style>
	.two {
		display: grid;
		gap: var(--s-4);
		align-items: start;
	}
	@media (min-width: 900px) {
		.two {
			grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
		}
	}
	button[aria-current] {
		color: var(--accent);
	}
	dl {
		display: grid;
		gap: var(--s-1);
		margin: 0;
		font-size: var(--fs-14);
	}
	dl div {
		display: grid;
		grid-template-columns: 5rem minmax(0, 1fr);
		gap: var(--s-3);
	}
	dt {
		color: var(--muted);
	}
	dd {
		margin: 0;
		overflow-wrap: anywhere;
	}
	ul {
		display: grid;
		margin: 0;
		padding: 0;
		list-style: none;
		font-size: var(--fs-14);
	}
	li {
		display: grid;
		gap: var(--s-1);
		min-width: 0;
		padding: var(--s-2) 0;
		border-top: 1px solid var(--line);
		overflow-wrap: anywhere;
	}
	li p {
		margin: 0;
	}
	.port {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0 var(--s-2);
	}
	.closed {
		color: var(--muted);
	}
	summary {
		min-height: 24px;
		font-size: var(--fs-14);
	}
	pre {
		max-height: 24rem;
		margin: var(--s-1) 0;
		overflow: auto;
		font-family: var(--font-mono);
		font-size: var(--fs-12);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
</style>
