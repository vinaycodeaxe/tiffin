<script lang="ts">
	import { formatBytes, uiLabel } from '@tiffin/core';
	import { AIMS, type Aim } from '@tiffin/tools/security/serverlog/attempts';
	import type { Overview, Timeline as Times } from '@tiffin/tools/security/serverlog/open';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import Findings from './Findings.svelte';
	import Records from './Records.svelte';
	import type { ServerDesk, ServerRow } from './server-desk.svelte.js';
	import { linesBehind, puzzling, stamp, tellServer } from './server-findings.js';
	import Shares from './Shares.svelte';
	import Timeline from './Timeline.svelte';

	let { desk, overview }: { desk: ServerDesk; overview: Overview } = $props();

	const { web, ssh } = $derived(overview);
	const told = $derived(overview.findings.map(tellServer));
	const counted = (count: number) => `× ${count.toLocaleString(language.intl)}`;
	const quoted = (text: string) => `"${text.replaceAll('"', ' ').trim().slice(0, 200)}"`;
	const OFTEN = { value: 'count', label: uiLabel('Most often first'), down: true };
	const NEWEST = { value: 'last', label: uiLabel('Newest first'), down: true };
	const FAILED = { value: 'failed', label: uiLabel('Most failures first'), down: true };
	const aims = (all: Partial<Record<Aim, number>>) =>
		Object.entries(all)
			.sort(([, a], [, b]) => b - a)
			.map(([aim]) => tr(AIMS[aim as Aim]))
			.join(' · ');

	/** As RFC 9110 and Nginx call them. */
	const ANSWERS: Record<number, string> = {
		200: 'OK',
		204: 'No Content',
		206: 'Partial Content',
		301: 'Moved Permanently',
		302: 'Found',
		304: 'Not Modified',
		307: 'Temporary Redirect',
		308: 'Permanent Redirect',
		400: 'Bad Request',
		401: 'Unauthorized',
		403: 'Forbidden',
		404: 'Not Found',
		405: 'Method Not Allowed',
		408: 'Request Timeout',
		410: 'Gone',
		416: 'Range Not Satisfiable',
		429: 'Too Many Requests',
		444: 'No Response',
		499: 'Client Closed Request',
		500: 'Internal Server Error',
		502: 'Bad Gateway',
		503: 'Service Unavailable',
		504: 'Gateway Timeout'
	};
	const answers = $derived(
		(web?.statuses ?? []).slice(0, 12).map(([code, count]) => ({
			code,
			name: `${code} ${ANSWERS[code] ?? ''}`,
			share: count / web!.count,
			text: count.toLocaleString(language.intl)
		}))
	);
	/** One day of the log needs no date, and a year of it no time. */
	const edges = ({ start, step, all }: Times) => {
		const end = start + step * all.length;
		const from = stamp(start);
		const to = stamp(end);
		return from.slice(0, 10) === to.slice(0, 10)
			? [from.slice(11, 16), to.slice(11, 16)]
			: [from.slice(0, 10), to.slice(0, 10)];
	};
	const top = (values: number[]) => values.reduce((a, b) => Math.max(a, b), 0);
	const two = (n: number) => String(n).padStart(2, '0');
</script>

{#snippet lines(text: string, show: () => unknown)}
	<button type="button" class="main" onclick={show}>
		<bdi dir="ltr">{text}</bdi><span class="visually-hidden">: {tr('Log lines')}</span>
	</button>
{/snippet}

<Findings
	id="log-look"
	{told}
	unseen={!told.length && puzzling(overview.files)}
	leads={uiLabel('Log lines')}
	onopen={(i: number) => desk.show(...linesBehind(overview.findings[i]!))}
/>

<div class="columns">
	{#if web}
		<div>
			<section class="card pane" aria-labelledby="log-time">
				<h3 id="log-time">{tr('Web requests over time')}</h3>
				{#if web.timeline.all.length > 1}
					{@const most = top(web.timeline.all)}
					{@const [start = '', end = ''] = edges(web.timeline)}
					<Timeline
						values={web.timeline.all}
						marked={web.timeline.bad}
						label={tr('Web requests over time. Most were at {time}: {count}.', {
							time: stamp(web.timeline.start + web.timeline.all.indexOf(most) * web.timeline.step),
							count: most.toLocaleString(language.intl)
						})}
						{start}
						most={most.toLocaleString(language.intl)}
						{end}
					/>
					{#if web.timeline.bad.some(Boolean)}
						<p class="hint muted">
							<span class="key" aria-hidden="true"></span>
							{tr('Server errors')}
						</p>
					{/if}
				{/if}
				<Shares
					rows={answers}
					onopen={(i: number) =>
						desk.show(`"${answers[i]!.code}"`, answers[i]!.code < 400 ? '' : 'errors')}
				/>
			</section>
			<Records
				{...desk.records('pages')}
				busy={desk.saving.busy}
				title={uiLabel('Web pages')}
				few={8}
				sorts={[
					OFTEN,
					{ value: 'bad', label: uiLabel('Most errors first'), down: true },
					{ value: 'bytes', label: uiLabel('Largest first'), down: true }
				]}
			>
				{#snippet row(one: ServerRow<'pages'>)}
					{@render lines(one.path || '–', () => desk.show(quoted(one.path)))}
					<span class="side"><bdi>{counted(one.count)}</bdi></span>
					<span class="sub">
						<bdi>{formatBytes(one.bytes)}</bdi>{one.bad
							? ` · ${tr('Errors: {count}', { count: one.bad.toLocaleString(language.intl) })}`
							: ''}
					</span>
				{/snippet}
			</Records>
			{#if overview.counts.errors}
				<Records
					{...desk.records('errors')}
					busy={desk.saving.busy}
					title={uiLabel('Errors')}
					sorts={[OFTEN, { value: 'status', label: uiLabel('By number'), down: true }]}
				>
					{#snippet row(one: ServerRow<'errors'>)}
						{@render lines(`${one.status} ${one.path || '–'}`, () =>
							desk.show(quoted(one.path), 'errors')
						)}
						<span class="side"><bdi>{counted(one.count)}</bdi></span>
					{/snippet}
				</Records>
			{/if}
		</div>
	{/if}
	<div>
		{#if overview.counts.attempts}
			<Records
				{...desk.records('attempts')}
				busy={desk.saving.busy}
				title={uiLabel('Who tried to get in')}
				sorts={[
					{ value: 'answered', label: uiLabel('Answered with success first'), down: true },
					{ value: 'attempts', label: uiLabel('Most often first'), down: true },
					NEWEST
				]}
			>
				{#snippet row(one: ServerRow<'attempts'>)}
					{@render lines(one.from, () => desk.show(one.from, one.attempts ? 'attempts' : ''))}
					<span class="side"><bdi>{counted(one.attempts + one.posts)}</bdi></span>
					<span class="sub">
						{#if one.answered}
							<strong>
								{tr('Attempts answered with success: {count}', {
									count: one.answered.toLocaleString(language.intl)
								})}
							</strong> ·
						{/if}
						{aims(one.aims)}{#if one.posts}{one.attempts ? ' · ' : ''}<bdi dir="ltr">
								{one.page} × {one.posts.toLocaleString(language.intl)}
							</bdi>{/if}
					</span>
				{/snippet}
			</Records>
		{/if}
		{#if web}
			<Records
				{...desk.records('visitors')}
				busy={desk.saving.busy}
				title={uiLabel('Visitors')}
				sorts={[OFTEN, { value: 'bytes', label: uiLabel('Largest first'), down: true }, NEWEST]}
			>
				{#snippet row(one: ServerRow<'visitors'>)}
					{@render lines(one.from, () => desk.show(one.from))}
					<span class="side"><bdi>{counted(one.count)}</bdi></span>
					<span class="sub">
						<bdi>{formatBytes(one.bytes)}</bdi> · <bdi>{stamp(one.last)}</bdi>
					</span>
				{/snippet}
			</Records>
			<Records
				{...desk.records('browsers')}
				busy={desk.saving.busy}
				title={uiLabel('Browsers and programs')}
				sorts={[OFTEN]}
			>
				{#snippet row(one: ServerRow<'browsers'>)}
					<span><bdi>{one.name}</bdi></span>
					<span class="side"><bdi>{counted(one.count)}</bdi></span>
				{/snippet}
			</Records>
			{#if overview.counts.bots}
				<Records
					{...desk.records('bots')}
					busy={desk.saving.busy}
					title={uiLabel('Bots')}
					hint={uiLabel('By what they call themselves. Anybody can pretend to be one of them.')}
					sorts={[OFTEN]}
				>
					{#snippet row(one: ServerRow<'bots'>)}
						{@render lines(one.name, () => desk.show(quoted(one.name)))}
						<span class="side"><bdi>{counted(one.count)}</bdi></span>
					{/snippet}
				</Records>
			{/if}
		{/if}
	</div>
	{#if ssh}
		<div>
			<section class="card pane" aria-labelledby="log-ssh">
				<h3 id="log-ssh">{tr('Sign-ins with SSH over time')}</h3>
				{#if ssh.timeline.all.length > 1}
					{@const most = top(ssh.timeline.all)}
					{@const [start = '', end = ''] = edges(ssh.timeline)}
					<Timeline
						values={ssh.timeline.all}
						marked={ssh.timeline.bad}
						label={tr('Sign-ins over time. Most were at {time}: {count}.', {
							time: stamp(ssh.timeline.start + ssh.timeline.all.indexOf(most) * ssh.timeline.step),
							count: most.toLocaleString(language.intl)
						})}
						{start}
						most={most.toLocaleString(language.intl)}
						{end}
					/>
				{/if}
				{#if ssh.failed}
					<h4>{tr('Failures by hour of the day')}</h4>
					<Timeline
						values={ssh.hours}
						marked={ssh.hours}
						label={ssh.hours.map((n, hour) => `${two(hour)}:00 ${n}`).join(', ')}
						start="00:00"
						most={top(ssh.hours).toLocaleString(language.intl)}
						end="24:00"
					/>
				{/if}
				<p class="hint muted">
					<span class="key" aria-hidden="true"></span>
					{tr('Failed sign-ins')}
				</p>
			</section>
			{#if overview.counts.signIns}
				<Records
					{...desk.records('signIns')}
					busy={desk.saving.busy}
					title={uiLabel('Who signed in')}
					few={8}
					sorts={[
						{ value: 'after', label: uiLabel('After many failures first'), down: true },
						{ value: 'time', label: uiLabel('Newest first'), down: true }
					]}
				>
					{#snippet row(one: ServerRow<'signIns'>)}
						{@render lines(`${one.user} ← ${one.from}`, () =>
							desk.show(`${quoted(one.user)} ${one.from}`)
						)}
						<span class="side"><bdi>{counted(one.times)}</bdi></span>
						<span class="sub">
							{#if one.after}
								<strong>
									{tr('after {count} failures', { count: one.after.toLocaleString(language.intl) })}
								</strong>
								·
							{/if}
							<bdi dir="ltr">{[one.how, stamp(one.time), one.key].filter(Boolean).join(' · ')}</bdi>
						</span>
					{/snippet}
				</Records>
			{/if}
		</div>
		<div>
			{#if overview.counts.knocks}
				<Records
					{...desk.records('knocks')}
					busy={desk.saving.busy}
					title={uiLabel('Failed sign-ins by address')}
					few={8}
					sorts={[
						FAILED,
						{ value: 'users', label: uiLabel('Most names first'), down: true },
						NEWEST
					]}
				>
					{#snippet row(one: ServerRow<'knocks'>)}
						{@render lines(one.from, () => desk.show(one.from))}
						<span class="side"><bdi>{counted(one.failed)}</bdi></span>
						<span class="sub">
							{#if one.worked}<strong>{tr('also signed in')}</strong> ·{/if}
							<bdi dir="ltr">{one.names.join(', ')}{one.users > one.names.length ? ' …' : ''}</bdi>
						</span>
					{/snippet}
				</Records>
				<Records
					{...desk.records('users')}
					busy={desk.saving.busy}
					title={uiLabel('Names that were tried')}
					few={8}
					sorts={[FAILED, { value: 'from', label: uiLabel('Most addresses first'), down: true }]}
				>
					{#snippet row(one: ServerRow<'users'>)}
						{@render lines(one.user || '–', () => desk.show(`"${one.user} from"`, 'failed'))}
						<span class="side"><bdi>{counted(one.failed)}</bdi></span>
						<span class="sub">
							{tr('Addresses: {count}', {
								count: one.from.toLocaleString(language.intl)
							})}{one.unknown ? ` · ${tr('no such account')}` : ''}
						</span>
					{/snippet}
				</Records>
			{/if}
		</div>
	{/if}
</div>

<style>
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
	h4 {
		margin: 0;
		font-size: var(--fs-14);
	}
	.key {
		display: inline-block;
		width: 0.7em;
		height: 0.7em;
		margin-inline-end: 0.3em;
		background: var(--warning);
	}
</style>
