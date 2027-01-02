<script lang="ts">
	import { formatBytes, formatDuration, uiLabel } from '@tiffin/core';
	import type { Rows, TalkState } from '@tiffin/tools/security/pcap/lists';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { focusOn } from '../data/focus';
	import TaskStatus from '../data/TaskStatus.svelte';
	import type { CaptureDesk } from './capture-desk.svelte.js';
	import { placeText } from './findings.js';
	import Records from './Records.svelte';
	import { hexRows, readable } from './text.js';

	let { desk }: { desk: CaptureDesk } = $props();
	let as = $state<'text' | 'hex'>('text');
	/** Longer pieces are cut on screen. Saving keeps all of them. */
	const MOST = { text: 20_000, hex: 4096 };

	/** How it ended, when that's worth knowing. */
	const STATES: Partial<Record<TalkState, string>> = {
		refused: uiLabel('refused'),
		unanswered: uiLabel('no answer')
	};
	const SECRET = ['TLS', 'DTLS', 'QUIC', 'SSH', 'WireGuard', 'OpenVPN', 'ESP', 'IKE', 'RTP'];
	const talk = $derived(desk.talk);
	const said = $derived(desk.conversation);
	const port = (n: number) => (n < 0 ? '' : `:${n}`);
	const filter = $derived(
		talk ? (talk.stream < 0 ? '' : `${talk.kind.toLowerCase()}.stream == ${talk.stream}`) : ''
	);

	async function open(id: number) {
		await desk.listen(id);
		await focusOn('pcap-talk');
	}
</script>

<div class="two">
	<Records
		{...desk.records('talks')}
		busy={desk.saving.busy}
		few={0}
		title={uiLabel('Network conversations')}
		sorts={[
			{ value: 'start', label: uiLabel('In order of time'), down: false },
			{ value: 'bytes', label: uiLabel('Largest first'), down: true },
			{ value: 'length', label: uiLabel('Longest lasting first'), down: true }
		]}
	>
		{#snippet row(one: Rows['talks'])}
			<button
				type="button"
				class="main"
				aria-current={one.id === talk?.id ? 'true' : undefined}
				onclick={() => open(one.id)}
			>
				<bdi dir="ltr">
					{one.client.name || one.client.address} → {one.server.name || one.server.address}{port(
						one.serverPort
					)}
				</bdi>
			</button>
			<span class="side"><bdi>{formatBytes(one.sent + one.got)}</bdi></span>
			<span class="sub">
				{[
					one.protocol,
					tr(STATES[one.state]),
					tr('Data packets: {count}', { count: one.packets.toLocaleString(language.intl) })
				]
					.filter(Boolean)
					.join(' · ')} · <bdi>{formatDuration(one.length * 1000)}</bdi>
			</span>
		{/snippet}
	</Records>

	<section class="card pane" aria-labelledby="pcap-talk">
		<h3 id="pcap-talk" tabindex="-1">
			{#if talk}
				<bdi dir="ltr">
					{placeText(talk.client)}{port(talk.clientPort)} → {placeText(talk.server)}{port(
						talk.serverPort
					)}
				</bdi>
			{:else}
				{tr('Network conversation')}
			{/if}
		</h3>
		<TaskStatus task={desk.listening} oncancel={desk.stop} />
		{#if talk && said}
			{#if talk.software}<p class="hint mono"><bdi>{talk.software}</bdi></p>{/if}
			{#if SECRET.includes(talk.protocol) && said.turns.length}
				<p class="hint muted">
					{tr('This is encrypted ({protocol}). Only what’s at its start can be read.', {
						protocol: talk.protocol
					})}
				</p>
			{/if}
			<div class="actions">
				{#if said.turns.length}
					<Segmented
						size="sm"
						label={tr('View')}
						bind:value={as}
						options={[
							{ value: 'text', label: uiLabel('Text') },
							{ value: 'hex', label: uiLabel('Bytes') }
						]}
					/>
				{/if}
				{#if filter}
					<Button size="sm" variant="ghost" icon="list" onclick={() => desk.show(filter)}>
						{tr('Data packets')}
					</Button>
				{/if}
			</div>
			{#if said.turns.length}
				<ol>
					{#each said.turns as turn, i (i)}
						{@const cut = turn.bytes.length > MOST[as]}
						{@const bytes = cut ? turn.bytes.subarray(0, MOST[as]) : turn.bytes}
						{#if turn.missing}
							<li class="gap muted">
								{tr('{count} bytes are missing here', {
									count: turn.missing.toLocaleString(language.intl)
								})}
							</li>
						{/if}
						<li class:server={turn.side === 1}>
							<p class="who">
								<strong>{turn.side ? tr('Server (answers)') : tr('Client (asks)')}</strong>
								<bdi dir="ltr" class="muted">
									{turn.time.toFixed(3)} s · {formatBytes(turn.bytes.length)}
								</bdi>
							</p>
							<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
							<pre dir="ltr" tabindex={as === 'hex' ? 0 : undefined}>{as === 'text'
									? readable(bytes)
									: hexRows(bytes)}{cut ? '…' : ''}</pre>
						</li>
					{/each}
				</ol>
				<div class="actions">
					{#if said.more}
						<Button
							size="sm"
							icon="chevron-down"
							disabled={desk.listening.busy}
							onclick={() => desk.listen(talk.id, true)}
						>
							{tr('Show more')}
						</Button>
					{/if}
					<Button
						size="sm"
						variant="ghost"
						icon="download"
						disabled={desk.saving.busy}
						onclick={() => desk.saveSide(talk.id, 0)}
					>
						{tr('Save')}: {tr('Client (asks)')}
					</Button>
					<Button
						size="sm"
						variant="ghost"
						icon="download"
						disabled={desk.saving.busy}
						onclick={() => desk.saveSide(talk.id, 1)}
					>
						{tr('Save')}: {tr('Server (answers)')}
					</Button>
				</div>
			{:else}
				<p class="muted">{tr('Nothing to show here.')}</p>
			{/if}
		{:else if !desk.listening.busy && !desk.listening.error}
			<p class="muted">{tr('Choose a conversation to read both sides of it.')}</p>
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
	ol {
		display: grid;
		gap: var(--s-3);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		min-width: 0;
		padding-inline-start: var(--s-3);
		border-inline-start: 3px solid var(--line-strong);
	}
	.server {
		border-color: var(--cat-security);
	}
	.gap {
		font-size: var(--fs-14);
		border-inline-start-style: dotted;
	}
	.who {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: var(--s-2);
		font-size: var(--fs-12);
		font-variant-numeric: tabular-nums;
	}
	pre {
		max-height: 28rem;
		margin: var(--s-1) 0 0;
		overflow: auto;
		font-family: var(--font-mono);
		font-size: var(--fs-12);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	pre[tabindex] {
		white-space: pre;
		overflow-wrap: normal;
	}
</style>
