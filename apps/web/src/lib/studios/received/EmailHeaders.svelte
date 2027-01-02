<script lang="ts">
	import { plain } from '#lib/i18n/languages.js';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import { phrase, uiLabel, type TFile, type UiMessage } from '@tiffin/core';
	import {
		isOpen,
		type Analysis,
		type Party,
		type Row,
		type State
	} from '@tiffin/tools/security/mail/analyse';
	import type { Signature, Verdict } from '@tiffin/tools/security/mail/dkim';
	import type { Hop } from '@tiffin/tools/security/mail/servers';
	import { makeFile } from '@tiffin/tools/lib/util';
	import { StudioWorker } from '#lib/engine/studio-worker.js';
	import Button from '#lib/ui/Button.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import DataDesk from '../DataDesk.svelte';
	import { focusOn } from '../data/focus';
	import { Task } from '../data/task.svelte.js';
	import TaskStatus from '../data/TaskStatus.svelte';
	import { studioDownloads } from '../downloads';
	import PrivateFile from '../PrivateFile.svelte';

	let { takeFiles, accept }: { takeFiles: () => TFile[]; accept: string[] } = $props();

	const TITLES: Record<State, UiMessage> = {
		confirmed: uiLabel('It comes from {domain}'),
		other: uiLabel('It says {domain}, but {other} sent it'),
		failed: uiLabel('Nobody confirms that it’s from {domain}'),
		unknown: uiLabel('These headers don’t say who sent it')
	};
	const MEANINGS: Record<State, string> = {
		confirmed: uiLabel(
			'The mail provider checked that. It doesn’t say who’s behind this name, so read it letter by letter.'
		),
		other: uiLabel(
			'Companies often send newsletters and invoices through others. Fake mails look like this, too.'
		),
		failed: uiLabel('The address in From can be made up, and the mail provider’s checks failed.'),
		unknown: uiLabel(
			'The results of a mail provider are missing. Copy all headers from your own mailbox, from the first line to the last.'
		)
	};
	const UNSURE = uiLabel(
		'The results in it may be from {provider}, but a sender can write such lines at that place, too. To be sure, check the signature below, or ask the sender.'
	);
	const ROLES: Record<Party['role'], string> = {
		from: uiLabel('Sender (From)'),
		sender: uiLabel('Sent for them by (Sender)'),
		reply: uiLabel('Answers go to (Reply-To)'),
		return: uiLabel('Errors go to (Return-Path)'),
		signed: uiLabel('Signed by (DKIM)')
	};
	const VERDICTS: Record<Verdict, string> = {
		yes: uiLabel(
			'The signature fits. {domain} signed these lines, and nobody changed them: {names}'
		),
		weak: uiLabel(
			'The signature fits, but it’s of a kind that’s too weak. Others could have made it.'
		),
		no: uiLabel(
			'The signature doesn’t fit this key. The headers were changed, or the key is another.'
		),
		record: uiLabel('That isn’t a DKIM record. It has “p=” in it, and then a long key.'),
		damaged: uiLabel('This key can’t be read. Copy the whole TXT record again.'),
		revoked: uiLabel('{domain} doesn’t use this key any more, so nothing can be checked with it.'),
		unknown: uiLabel('This browser can’t check this kind of signature.')
	};
	const PLACES: [app: string, where: string][] = [
		['Gmail', uiLabel('Open the mail on a computer, then ⋮ and “Show original”.')],
		[
			'Outlook',
			uiLabel('On the web: ⋯, View, “View message source”. In the app: File, Properties.')
		],
		['Apple Mail', uiLabel('View, Message, “Raw Source”.')],
		['Yahoo Mail', uiLabel('Open the mail, then ⋯ and “View raw message”.')]
	];
	/** What headers and a key look like. */
	const EXAMPLE = 'Received: from …\nAuthentication-Results: …\nFrom: …';
	const RECORD = 'v=DKIM1; k=rsa; p=…';
	const LONGEST = 2_000_000;
	const MANY = 300;

	const worker = new StudioWorker('mail-headers');
	const downloads = studioDownloads();
	const reading = new Task();
	let text = $state('');
	let file = $state('');
	let result = $state.raw<Analysis | null>(null);
	let records = $state<string[]>([]);
	let verdicts = $state<(Verdict | undefined)[]>([]);
	let refused = $state<UiMessage>('');
	let timer: ReturnType<typeof setTimeout> | undefined;

	const clock = $derived(
		new Intl.DateTimeFormat(language.intl, { dateStyle: 'medium', timeStyle: 'medium' })
	);
	const title = $derived(
		result ? tr(TITLES[result.state], { domain: result.domain, other: result.other }) : ''
	);
	const meaning = $derived(
		result
			? result.unsure
				? tr(UNSURE, { provider: result.provider })
				: tr(MEANINGS[result.state])
			: ''
	);
	/** What a signature covers, by the names that stand in the mail. */
	const covered = (signature: Signature) =>
		[...new Set(signature.covers)]
			.map((name) => result?.headers.find((header) => header.name.toLowerCase() === name)?.name)
			.filter(Boolean)
			.slice(0, 20)
			.join(', ');
	const outside = $derived(result?.hops.filter(({ trusted }) => !trusted) ?? []);
	const inside = $derived(result?.hops.filter(({ trusted }) => trusted) ?? []);
	const signatures = $derived(
		result?.signatures
			.map((signature, index) => ({ ...signature, index, same: result!.same[index] }))
			.filter(({ arc }) => !arc) ?? []
	);

	onMount(() => () => worker.close());

	function clear() {
		clearTimeout(timer);
		worker.close();
		downloads.reset();
		reading.clear();
		result = null;
		records = [];
		verdicts = [];
		file = '';
		refused = '';
	}
	function reset() {
		clear();
		text = '';
	}
	function close() {
		reset();
		void focusOn('headers-text');
	}

	function show(opened: Analysis, key = '') {
		result = opened;
		records = opened.signatures.map(() => key);
		verdicts = [];
		if (key) void check(0);
	}
	/** While somebody types, only the last state counts. */
	function typed(value: string) {
		clear();
		text = value;
		if (value.trim()) timer = setTimeout(() => void read(value), 300);
	}
	const read = (value: string, key?: string) =>
		reading.run(uiLabel('Reading the headers…'), async () =>
			show(await worker.run('read', { text: value }, { keep: 'mail' }), key)
		);
	async function open(own: TFile) {
		reset();
		await reading.run(phrase('Opening {name}…', { name: own.name }), async () => {
			const opened = await worker.run('open', { file: own }, { keep: 'mail' });
			file = own.name;
			show(opened);
		});
	}
	async function sample() {
		reset();
		const own = await worker.run('sample', undefined);
		text = own.text;
		await read(own.text, own.record);
	}
	async function check(index: number) {
		const record = records[index] ?? '';
		verdicts[index] = undefined;
		if (!record.trim()) return;
		const verdict = await worker.run('signed', { index, record }).catch(() => undefined);
		if (records[index] === record) verdicts[index] = verdict;
	}

	/** In the largest unit that fits. */
	function span(ms: number): string {
		const seconds = Math.round(Math.abs(ms) / 1000);
		const [value, unit]: [number, string] =
			seconds < 100
				? [seconds, 'second']
				: seconds < 6000
					? [Math.round(seconds / 60), 'minute']
					: seconds < 172_800
						? [Math.round(seconds / 3600), 'hour']
						: [Math.round(seconds / 86_400), 'day'];
		return new Intl.NumberFormat(language.intl, {
			style: 'unit',
			unit,
			unitDisplay: 'short'
		}).format(ms < 0 ? -value : value);
	}
	const server = ({ name, said, ip }: Hop) =>
		[name || said, ip && (name || said) !== ip ? `(${ip})` : ''].filter(Boolean).join(' ') || ip;

	function save(kind: 'txt' | 'json') {
		if (!result) return;
		const name = `email-headers-report.${kind}`;
		if (kind === 'json') {
			const report = { ...result, signatureChecks: verdicts.map((verdict) => verdict ?? null) };
			downloads.save(makeFile(name, 'application/json', JSON.stringify(report, null, 2)));
			return;
		}
		const section = (heading: string, lines: string[]) =>
			lines.length ? ['', heading, ...lines.map((line) => `- ${line}`)] : [];
		const row = ({ method, result: own, text: said, by }: Row) =>
			`${method.toUpperCase()} ${own}: ${tr(said)}${by ? ` (${by})` : ''}`;
		const hop = (own: Hop) =>
			`${own.time === null ? '?' : new Date(own.time).toISOString()}  ${server(own)} → ${own.by}${own.protocol ? `  ${own.protocol}` : ''}${own.tls ? ` ${own.tls}` : ''}${own.took === null ? '' : `  ${span(own.took)}`}`;
		const lines = [
			title,
			meaning,
			...(result.subject ? [`${tr('Subject')}: ${result.subject}`] : []),
			...(result.date ? [`${tr('Date')}: ${result.date}`] : []),
			...result.parties.map((party) => `${tr(ROLES[party.role])}: ${party.text}`),
			...(result.handed ? [`${tr('Handed over by')}: ${server(result.handed)}`] : []),
			...section(
				tr('What doesn’t fit'),
				result.signs.map((sign) => tr(sign.text))
			),
			...section(tr('What the mail provider found out'), result.rows.map(row)),
			...section(tr('Results that it brought along'), result.claims.map(row)),
			...section(tr('The way it took'), result.hops.map(hop)),
			...section(
				tr('What spam filters say'),
				result.scores.map(
					(score) =>
						`${score.name}: ${[score.score && `${score.score}${score.limit ? ` / ${score.limit}` : ''}`, score.text && tr(score.text), score.details].filter(Boolean).join(' · ')}`
				)
			)
		];
		downloads.save(makeFile(name, 'text/plain', plain(`${lines.join('\n')}\n`)));
	}
</script>

<svelte:window onpagehide={reset} />

{#snippet results(rows: Row[])}
	{@const writers = [...new Set(rows.map(({ by }) => by).filter(Boolean))]}
	{#if writers.length}
		<p class="hint">{tr('Written by {server}', { server: writers.slice(0, 5).join(', ') })}</p>
	{/if}
	<ul class="list">
		{#each rows as row, i (i)}
			<li>
				<span class="head">
					<strong>{row.method.toUpperCase()}</strong>
					<Chip tone={row.good === false ? 'warning' : 'neutral'}>{row.result}</Chip>
				</span>
				<span>{tr(row.text)}</span>
				{#if row.facts}<small class="mono"><bdi dir="ltr">{row.facts}</bdi></small>{/if}
			</li>
		{/each}
	</ul>
{/snippet}

{#snippet way(hops: Hop[])}
	<ol class="list">
		{#each hops as hop, i (i)}
			<li>
				<span class="mono servers"><bdi dir="ltr">{server(hop)} → {hop.by}</bdi></span>
				<small>
					{#if hop.time !== null}{clock.format(hop.time)}{/if}
					{#if hop.took !== null}
						· {hop.took >= 0 ? `+${span(hop.took)}` : span(hop.took)}
					{/if}
					{#if hop.encrypted}
						· {tr('Encrypted')}{hop.tls ? ` (${hop.tls})` : ''}
					{:else if isOpen(hop)}
						· {tr('Not encrypted')}
					{/if}
				</small>
			</li>
		{/each}
	</ol>
{/snippet}

<DataDesk single={!result}>
	<section class="card pane" aria-label={tr('Email headers')}>
		<label>
			{tr('Paste the headers')}
			<textarea
				id="headers-text"
				class="input mono"
				dir="ltr"
				rows={result ? 4 : 10}
				maxlength={LONGEST}
				autocomplete="off"
				autocapitalize="off"
				spellcheck="false"
				placeholder={EXAMPLE}
				bind:value={() => text, typed}></textarea>
		</label>
		<PrivateFile
			{takeFiles}
			variant="compact"
			title={tr('Or open the email file')}
			hint={tr('With .eml, its text can be checked, too')}
			accept={['.eml', '.emlx', '.msg', ...accept]}
			main={false}
			onfile={(own: TFile) => void open(own)}
			onreject={(reason: string) => (refused = reason)}
			onsample={result ? undefined : () => void sample()}
		/>
		{#if refused}<p role="alert">{tr(refused)}</p>{/if}
		<TaskStatus task={reading} oncancel={() => worker.cancel()} />
		{#if file}<p class="file"><Icon name="mail" size={18} /><bdi>{file}</bdi></p>{/if}
		{#if result}
			<div class="actions">
				<Button variant="ghost" icon="x" onclick={close}>{tr('Clear')}</Button>
			</div>
		{/if}
		<details open={!result}>
			<summary>{tr('Where are the headers?')}</summary>
			<dl class="places">
				{#each PLACES as [app, where] (app)}
					<div>
						<dt>{app}</dt>
						<dd>{tr(where)}</dd>
					</div>
				{/each}
			</dl>
		</details>
	</section>

	{#if result}
		<div class="findings">
			<section class="card pane" aria-labelledby="mail-who">
				<h2 id="mail-who">{title}</h2>
				<p>
					{meaning}
					{#if result.free && result.state !== 'unknown'}
						{tr('Anybody can get an address at {domain}.', { domain: result.domain })}
					{/if}
				</p>
				<dl class="facts">
					{#if result.subject}
						<div>
							<dt>{tr('Subject')}</dt>
							<dd><bdi>{result.subject}</bdi></dd>
						</div>
					{/if}
					{#if result.date}
						<div>
							<dt>{tr('Date')}</dt>
							<dd><bdi dir="ltr">{result.date}</bdi></dd>
						</div>
					{/if}
					{#each result.parties.slice(0, 20) as party, i (i)}
						<div>
							<dt>{tr(ROLES[party.role])}</dt>
							<dd>
								<bdi>{party.text}</bdi>
								{#if !party.fits && party.domain}<Chip>{tr('Another domain')}</Chip>{/if}
							</dd>
						</div>
					{/each}
					{#if result.handed}
						<div>
							<dt>{tr('Handed over by')}</dt>
							<dd><bdi dir="ltr">{server(result.handed)}</bdi></dd>
						</div>
					{/if}
				</dl>
			</section>

			<section class="card pane" aria-labelledby="mail-odd">
				<h2 id="mail-odd">
					{tr('What doesn’t fit')}
					{#if result.signs.length}<span class="count">{result.signs.length}</span>{/if}
				</h2>
				{#if result.signs.length}
					<ul class="signs">
						{#each result.signs as sign (sign.id)}
							<li>
								<Icon name="triangle-exclamation-point" size={18} />
								<span>{tr(sign.text)}</span>
							</li>
						{/each}
					</ul>
				{:else}
					<p>
						<strong>{tr('Nothing was found.')}</strong>
						{tr('That doesn’t prove that the mail is honest.')}
					</p>
				{/if}
				{#if result.signs.length || result.state !== 'confirmed'}
					<h3>{tr('What to do now')}</h3>
					<ul class="todo">
						<li>
							{tr(
								'Don’t answer it, and don’t click anything in it. Find the sender’s number or website yourself, and ask there.'
							)}
						</li>
						<li>{tr('Report it as phishing in your mail app if you don’t trust it.')}</li>
					</ul>
				{/if}
			</section>

			{#if result.rows.length || result.claims.length}
				<section class="card pane" aria-labelledby="mail-checks">
					<h2 id="mail-checks">{tr('What the mail provider found out')}</h2>
					{#if result.rows.length}
						{@render results(result.rows)}
					{:else}
						<p>{tr('These headers have no results from it.')}</p>
					{/if}
					{#if result.claims.length}
						<details>
							<summary>
								{tr('Results that it brought along')}
								<span class="muted">{result.claims.length}</span>
							</summary>
							<p class="hint">
								{tr('Other servers wrote these lines. A sender can make them up.')}
							</p>
							{@render results(result.claims)}
						</details>
					{/if}
				</section>
			{/if}

			{#if signatures.length}
				<section class="card pane" aria-labelledby="mail-signed">
					<h2 id="mail-signed">{tr('Check the signature here')}</h2>
					{#each signatures as signature (signature.index)}
						{@const { index, domain, record, same } = signature}
						{@const verdict = verdicts[index]}
						<div class="block">
							<h3><bdi dir="ltr">{domain || '?'}</bdi></h3>
							<p class="verdict">
								<Icon
									name={same
										? 'circle-check'
										: same === false && !result.pasted
											? 'triangle-exclamation-point'
											: 'info'}
									size={18}
								/>
								<span>
									{same
										? tr('The text is still the one that was signed.')
										: same === false
											? result.pasted
												? tr(
														'The text doesn’t match what was signed. If you copied it, a part may be missing. The .eml file tells for sure.'
													)
												: tr('The text isn’t the one that was signed.')
											: tr('To check the text, open the mail as an .eml file.')}
								</span>
							</p>
							{#if record}
								<details open={!!records[index]}>
									<summary>{tr('Check who signed it')}</summary>
									<div class="key">
										<p class="hint">
											{tr(
												'That needs the key of {domain}. Look up the TXT record with this name in any DNS tool, and paste the answer. Nothing is looked up from here.',
												{ domain }
											)}
										</p>
										<div class="record">
											<span class="mono" dir="ltr">{record}</span>
											<CopyButton text={record} ariaLabel={tr('Copy {label}', { label: record })} />
										</div>
										<label>
											{tr('TXT record')}
											<textarea
												class="input mono"
												dir="ltr"
												rows="4"
												maxlength="20000"
												autocomplete="off"
												autocapitalize="off"
												spellcheck="false"
												placeholder={RECORD}
												bind:value={
													() => records[index] ?? '',
													(value) => {
														records[index] = value;
														void check(index);
													}
												}></textarea>
										</label>
										<div role="status">
											{#if verdict}
												<p class="verdict">
													<Icon
														name={verdict === 'yes'
															? 'circle-check'
															: verdict === 'no' || verdict === 'weak'
																? 'triangle-exclamation-point'
																: 'info'}
														size={18}
													/>
													<span>
														{tr(VERDICTS[verdict], { domain, names: covered(signature) })}
													</span>
												</p>
											{/if}
										</div>
									</div>
								</details>
							{/if}
						</div>
					{/each}
				</section>
			{/if}

			{#if result.hops.length}
				<section class="card pane" aria-labelledby="mail-way">
					<h2 id="mail-way">{tr('The way it took')}</h2>
					{#if outside.length}
						<div class="block">
							<h3>{tr('Before it came to the mail provider')}</h3>
							<p class="hint">
								{tr('Other servers wrote these lines. A sender can make them up.')}
							</p>
							{@render way(outside)}
						</div>
					{/if}
					{#if inside.length}
						<div class="block">
							<h3>{tr('At the mail provider')}</h3>
							{@render way(inside)}
						</div>
					{/if}
				</section>
			{/if}

			{#if result.scores.length}
				<section class="card pane" aria-labelledby="mail-spam">
					<h2 id="mail-spam">{tr('What spam filters say')}</h2>
					<ul class="list">
						{#each result.scores as score, i (i)}
							<li>
								<span class="head">
									<strong>{score.name}</strong>
									{#if score.text}
										<Chip tone={score.spam ? 'warning' : 'neutral'}>{tr(score.text)}</Chip>
									{/if}
									{#if score.score}
										<span class="num" dir="ltr">
											{score.score}{score.limit ? ` / ${score.limit}` : ''}
										</span>
									{/if}
								</span>
								{#if score.details}
									<small class="mono"><bdi dir="ltr">{score.details}</bdi></small>
								{/if}
							</li>
						{/each}
					</ul>
					<p class="hint">
						{tr(
							'The higher the number, the more it looks like spam. A sender can write such lines, too.'
						)}
					</p>
				</section>
			{/if}

			<section class="card pane" aria-labelledby="mail-report">
				<h2 id="mail-report">{tr('Save a report')}</h2>
				<details>
					<summary>{tr('All headers ({count})', { count: result.headers.length })}</summary>
					<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
					<div class="scroll" role="region" aria-label={tr('All headers')} tabindex="0">
						<table>
							<tbody>
								{#each result.headers.slice(0, MANY) as { name, value }, i (i)}
									<tr>
										<th scope="row"><bdi dir="ltr">{name}</bdi></th>
										<td class="mono"><bdi>{value.slice(0, 5000)}</bdi></td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
					{#if result.headers.length > MANY}
						<p class="hint">{tr('There are more than this list can show.')}</p>
					{/if}
				</details>
				<div class="actions">
					<Button icon="download" onclick={() => save('txt')}>{tr('Save as text')}</Button>
					<Button icon="download" onclick={() => save('json')}>{tr('Save as JSON')}</Button>
				</div>
			</section>
		</div>
	{/if}
</DataDesk>

<style>
	textarea {
		resize: vertical;
		line-height: 1.5;
	}
	.file {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		font-weight: 600;
	}
	.findings,
	.key {
		display: grid;
		gap: var(--s-4);
		min-width: 0;
	}
	.key {
		gap: var(--s-3);
	}
	.places {
		display: grid;
		gap: var(--s-2);
		margin: 0;
	}
	dl.places dd {
		font-size: var(--fs-14);
		font-weight: 400;
	}
	.facts {
		display: grid;
	}
	.facts dd {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-1) var(--s-2);
		min-width: 0;
	}
	h2 {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-2);
	}
	.count {
		padding: 0 var(--s-2);
		border-radius: 999px;
		background: var(--tile);
		color: var(--muted);
		font-size: var(--fs-14);
	}
	ul,
	ol {
		display: grid;
		gap: var(--s-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.signs li,
	.verdict {
		display: flex;
		gap: var(--s-2);
	}
	.signs :global(svg),
	.verdict :global(svg) {
		flex: none;
		margin-top: 3px;
		color: var(--muted);
	}
	.signs :global(svg) {
		color: var(--warning);
	}
	.todo {
		padding-inline-start: 1.2em;
		list-style: disc;
	}
	.list {
		gap: 0;
	}
	.list li {
		display: grid;
		gap: 2px;
		min-width: 0;
		padding: var(--s-2) 0;
		border-top: 1px solid var(--line);
		font-size: var(--fs-14);
	}
	.list li:first-child {
		border-top: 0;
	}
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-1) var(--s-2);
	}
	.servers {
		font-size: var(--fs-12);
		text-align: start;
	}
	small {
		color: var(--muted);
		font-size: var(--fs-12);
	}
	small:empty {
		display: none;
	}
	.block {
		display: grid;
		gap: var(--s-2);
		min-width: 0;
	}
	.block + .block {
		padding-top: var(--s-3);
		border-top: 1px solid var(--line);
	}
	.record {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-2);
	}
	.record span {
		flex: 1 1 14rem;
		font-size: var(--fs-12);
	}
	th {
		width: 12rem;
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	td {
		font-size: var(--fs-12);
	}
	@media (max-width: 480px) {
		th {
			width: 7rem;
		}
	}
</style>
