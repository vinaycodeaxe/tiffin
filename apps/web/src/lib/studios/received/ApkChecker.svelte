<script lang="ts">
	import { plain } from '#lib/i18n/languages.js';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, onMount } from 'svelte';
	import { baseName, formatBytes, phrase, uiLabel, type TFile, type UiMessage } from '@tiffin/core';
	import { defanged, type Host } from '@tiffin/tools/security/addresses';
	import type { Kind } from '@tiffin/tools/security/apk/app';
	import type { Contents } from '@tiffin/tools/security/apk/contents';
	import {
		abilitiesOf,
		androidVersion,
		isUsual,
		signsOf
	} from '@tiffin/tools/security/apk/meaning';
	import { portableName } from '@tiffin/tools/lib/names';
	import { makeFile } from '@tiffin/tools/lib/util';
	import type { OpenedApp } from '#lib/engine/jobs/apk.js';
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

	const KINDS: [Kind, string][] = [
		['activity', uiLabel('Screens (activities)')],
		['service', uiLabel('Work in the background (services)')],
		['receiver', uiLabel('Reactions to events (receivers)')],
		['provider', uiLabel('Shared data (providers)')]
	];
	const CAUTION = uiLabel(
		'That doesn’t prove it’s safe. An app can hide what it does, or fetch it later.'
	);
	/** An app can have thousands of addresses, classes and libraries. */
	const FEW = 20;
	const MANY = 300;
	const LONG = 200_000;

	const worker = new StudioWorker('apk');
	const downloads = studioDownloads();
	const opening = new Task();
	const checking = new Task();
	let source = $state.raw<TFile | null>(null);
	let app = $state.raw<OpenedApp | null>(null);
	let icon = $state('');
	/** Undefined until it's known, and null when it can't be told. */
	let intact = $state<boolean | null>();
	let contents = $state.raw<Contents>();
	let sha256 = $state('');
	let refused = $state<UiMessage>('');
	let all = $state(false);

	const can = $derived(app && abilitiesOf(app));
	const signs = $derived(app ? signsOf({ app, intact, testKey: app.testKey, contents }) : []);
	const hosts = $derived(contents?.hosts.filter(({ host }) => !isUsual(host)) ?? []);
	const usual = $derived(contents?.hosts.filter(({ host }) => isUsual(host)) ?? []);
	const day = $derived(
		new Intl.DateTimeFormat(language.intl, { dateStyle: 'long', timeZone: 'UTC' })
	);
	const facts = $derived(
		app
			? ([
					[
						uiLabel('App version'),
						[app.version, app.code && `(${app.code})`].filter(Boolean).join(' ')
					],
					[uiLabel('Size'), source ? formatBytes(source.blob.size) : ''],
					[
						uiLabel('Runs on'),
						app.min ? tr('Android {version} or newer', { version: androidVersion(app.min) }) : ''
					],
					[uiLabel('Made for'), app.target ? `Android ${androidVersion(app.target)}` : ''],
					[uiLabel('On the home screen'), app.homeName],
					[uiLabel('Files in it'), app.files.length ? String(app.files.length) : '']
				].filter(([, value]) => value) as [string, string][])
			: []
	);

	onMount(() => () => worker.close());
	onDestroy(release);

	function release() {
		if (icon) URL.revokeObjectURL(icon);
		icon = '';
	}

	function reset() {
		worker.close();
		downloads.reset();
		release();
		opening.clear();
		checking.clear();
		source = app = null;
		contents = intact = undefined;
		sha256 = '';
		refused = '';
		all = false;
	}

	function close() {
		reset();
		void focusOn('apk-file');
	}

	async function read(file: TFile) {
		reset();
		const done = await opening.run(
			phrase('Opening {name}…', { name: file.name }),
			async (progress) => {
				const opened = await worker.run('open', { file }, { keep: 'app', progress });
				if (opened.icon) icon = URL.createObjectURL(opened.icon);
				source = file;
				app = opened;
			}
		);
		if (done) await check();
	}

	/** What takes longer for a large app. The rest of the page is there already. */
	async function check() {
		const file = source;
		if (!file) return;
		await checking.run(uiLabel('Looking through the whole app…'), async (progress) => {
			const part = (from: number, share: number) => ({
				progress: (fraction: number) => progress(from + fraction * share)
			});
			intact ??= await worker.run('signed', undefined, part(0, 0.3));
			contents ??= await worker.run('look', undefined, part(0.3, 0.5));
			sha256 ||= await worker.run('hash', { file }, part(0.8, 0.2));
		});
	}

	async function sample() {
		const blob = await worker.run('sample', undefined);
		await read({ name: 'wedding-invitation.apk', type: blob.type, blob });
	}

	const notes = (host: Host) =>
		[
			host.hidden && tr('Hidden in the code'),
			host.number && tr('A number instead of a name'),
			host.plain && tr('Without encryption')
		].filter(Boolean) as string[];

	const verdict = $derived(
		!app?.schemes.length
			? tr('It isn’t signed, so Android doesn’t install it.')
			: intact === undefined
				? ''
				: intact
					? tr('It hasn’t been changed since it was signed.')
					: intact === false
						? tr(
								'It was changed after it was signed. Somebody else may have put something in, and Android refuses to install it.'
							)
						: tr('Browsers can’t check this kind of signature.')
	);

	function save(kind: 'txt' | 'json') {
		if (!app || !can || !source) return;
		const name = `${portableName(baseName(source.name))}-report.${kind}`;
		const addresses = contents?.hosts.flatMap((host) => host.addresses.map(defanged)) ?? [];
		if (kind === 'json') {
			const { icon: _, xml, ...rest } = app;
			const report = {
				file: source.name,
				size: source.blob.size,
				sha256,
				...rest,
				changedAfterSigning: intact === undefined || intact === null ? null : !intact,
				signs: signs.map(({ id }) => id),
				appsInside: contents?.inside ?? null,
				missingCode: contents?.missing ?? null,
				unreadParts: contents?.unread ?? null,
				addresses: contents ? addresses : null,
				manifest: xml
			};
			downloads.save(makeFile(name, 'application/json', JSON.stringify(report, null, 2)));
			return;
		}
		const section = (title: string, lines: string[]) =>
			lines.length ? ['', title, ...lines.map((line) => `- ${line}`)] : [];
		const text = [
			`${app.name || app.package} (${app.package})`,
			...facts.map(([label, value]) => `${tr(label)}: ${value}`),
			`SHA-256: ${sha256}`,
			...section(
				tr('Signs of a fake app'),
				signs.length
					? signs.map((sign) => tr(sign.text))
					: [`${tr('No warning signs found.')} ${tr(CAUTION)}`]
			),
			...(contents?.unread.length
				? ['', tr('These parts can’t be read: {names}', { names: contents.unread.join(', ') })]
				: []),
			...section(
				tr('What it could do'),
				[...can.first, ...can.others].map(({ text, names }) => `${tr(text)}: ${names.join(', ')}`)
			),
			...section(tr('Permissions without an explanation'), can.unknown),
			...section(tr('Who signed it'), [
				verdict,
				...app.signers.flatMap((signer) => [
					signer.name,
					`${tr('Valid until')}: ${signer.to === null ? '?' : day.format(signer.to)}`,
					`SHA-256: ${signer.sha256}`
				])
			]),
			...section(tr('Where it could connect'), addresses)
		];
		downloads.save(makeFile(name, 'text/plain', plain(`${text.join('\n')}\n`)));
	}
</script>

<svelte:window onpagehide={reset} />

{#snippet ability(text: string, names: string[])}
	<li>
		<span>{tr(text)}</span>
		<small class="mono"><bdi dir="ltr">{names.slice(0, 20).join(', ')}</bdi></small>
	</li>
{/snippet}

{#snippet limit(count: number)}
	{#if count > MANY}
		<p class="hint">{tr('There are more than this list can show.')}</p>
	{/if}
{/snippet}

{#snippet address(host: Host)}
	<li>
		<span class="host">
			<strong class="mono" dir="ltr">{defanged(`x://${host.host}`).slice(6)}</strong>
			{#each notes(host) as note (note)}<Chip tone="warning">{note}</Chip>{/each}
		</span>
		{#each host.addresses.slice(0, 3) as item (item)}
			<small class="mono"><bdi dir="ltr">{defanged(item)}</bdi></small>
		{/each}
		{#if host.addresses.length > 3}
			<small>
				{tr('and {count} more', {
					count: `${host.addresses.length - 3}${host.more ? '+' : ''}`
				})}
			</small>
		{/if}
	</li>
{/snippet}

<DataDesk single={!app}>
	<section id="apk-file" class="card pane" aria-label={tr('App file')} tabindex="-1">
		<PrivateFile
			{takeFiles}
			variant={app ? 'compact' : 'hero'}
			title={app ? tr('Check another app') : tr('Add an .apk file')}
			hint={tr('Nothing is saved or remembered')}
			accept={['.apk', '.xapk', '.apks', '.apkm', ...accept]}
			onfile={(file: TFile) => void read(file)}
			onreject={(text: string) => (refused = text)}
			onsample={app ? undefined : () => void sample()}
		/>
		{#if refused}<p role="alert">{tr(refused)}</p>{/if}
		<TaskStatus task={opening} oncancel={() => worker.cancel()} />

		{#if app}
			<div class="who">
				{#if icon}<img src={icon} alt="" width="64" height="64" />{/if}
				<div>
					<h2 dir="auto">{app.name || app.package}</h2>
					<p class="mono package"><bdi dir="ltr">{app.package}</bdi></p>
				</div>
			</div>
			<dl class="facts">
				{#each facts as [label, value] (label)}
					<div>
						<dt>{tr(label)}</dt>
						<dd><bdi>{value}</bdi></dd>
					</div>
				{/each}
			</dl>
			<div class="actions">
				<Button variant="ghost" icon="x" onclick={close}>{tr('Close')}</Button>
			</div>
		{/if}
	</section>

	{#if app && can}
		<div class="findings">
			<section class="card pane" aria-labelledby="apk-signs">
				<h2 id="apk-signs">
					{tr('Signs of a fake app')}
					{#if signs.length}<span class="count">{signs.length}</span>{/if}
				</h2>
				{#if signs.length}
					<ul class="signs">
						{#each signs as sign (sign.id)}
							<li>
								<Icon name="triangle-exclamation-point" size={18} />
								<span>{tr(sign.text)}</span>
							</li>
						{/each}
					</ul>
					<p class="hint">
						{tr(
							'Real apps can have some of these, too. Ask yourself whether this one needs them: an app for messages has to read SMS, but an invitation, a bill or a traffic fine doesn’t.'
						)}
					</p>
				{:else if contents}
					<p>
						<strong>{tr('No warning signs found.')}</strong>
						{tr(CAUTION)}
					</p>
				{/if}
				<TaskStatus task={checking} oncancel={() => worker.cancel()} />
				{#if !checking.busy && (!contents || !sha256)}
					<div class="actions">
						<Button icon="search" onclick={check}>{tr('Look through the whole app')}</Button>
					</div>
				{/if}
				{#if contents?.unread.length}
					<p class="hint">
						{tr('These parts can’t be read: {names}', {
							names:
								contents.unread.slice(0, 5).join(', ') + (contents.unread.length > 5 ? ' …' : '')
						})}
					</p>
				{/if}

				<div class="ask">
					<h3>{tr('Is it the real app?')}</h3>
					<p>
						{tr(
							'Find the app in the Play Store in your browser. The address of its page ends with its package name. If that isn’t {name}, this is another app.',
							{ name: app.package }
						)}
					</p>
				</div>

				<h3>{tr('What to do now')}</h3>
				<ul class="todo">
					<li>
						{tr(
							'Don’t install it if somebody sent it to you, even if you know them. Get apps from the Play Store or the maker’s own website.'
						)}
					</li>
					{#if signs.length}
						<li>
							{tr(
								'If you’ve already installed a fake app: turn off mobile data and Wi-Fi, and uninstall it. Then call your bank, and change your passwords on another device.'
							)}
						</li>
						<li>{tr('In India, call 1930 or report it at cybercrime.gov.in.')}</li>
					{/if}
					<li>
						{tr(
							'To see what virus scanners say, search for its SHA-256 on virustotal.com. That sends the number, and not the file.'
						)}
					</li>
				</ul>
				{#if sha256}
					<div class="hash">
						<span class="mono" dir="ltr">{sha256}</span>
						<CopyButton text={sha256} label={tr('Copy {label}', { label: 'SHA-256' })} />
					</div>
				{/if}
			</section>

			<section class="card pane" aria-labelledby="apk-can">
				<h2 id="apk-can">{tr('What it could do')}</h2>
				{#if can.first.length}
					<p class="hint">
						{tr('Android asks you before most of these. Fake apps find reasons for you to agree.')}
					</p>
					<ul class="list">
						{#each can.first as { id, text, names } (id)}{@render ability(text, names)}{/each}
					</ul>
				{:else}
					<p>{tr('It asks for none of the permissions that fake apps misuse most.')}</p>
				{/if}
				{#if can.others.length || can.unknown.length}
					<details>
						<summary>
							{tr('Other permissions')}
							<span class="muted">{can.others.length + can.unknown.length}</span>
						</summary>
						<ul class="list">
							{#each can.others as { id, text, names } (id)}{@render ability(text, names)}{/each}
						</ul>
						{#if can.unknown.length}
							<h3>{tr('Permissions without an explanation')}</h3>
							<ul class="names mono" dir="ltr">
								{#each can.unknown.slice(0, MANY) as name (name)}<li>{name}</li>{/each}
							</ul>
							{@render limit(can.unknown.length)}
						{/if}
					</details>
				{/if}
			</section>

			<section class="card pane" aria-labelledby="apk-signed">
				<h2 id="apk-signed">{tr('Who signed it')}</h2>
				{#if verdict}
					<p class="verdict" class:bad={intact === false}>
						<Icon
							name={intact
								? 'circle-check'
								: intact === false
									? 'triangle-exclamation-point'
									: 'info'}
							size={18}
						/>
						<span>{verdict}</span>
					</p>
				{/if}
				{#each app.signers as signer, i (i)}
					<dl class="facts">
						<div>
							<dt>{tr('Name in the certificate')}</dt>
							<dd><bdi>{signer.name || tr('No name')}</bdi></dd>
						</div>
						<div>
							<dt>{tr('When it’s valid')}</dt>
							<dd>
								{signer.from === null ? '?' : day.format(signer.from)} – {signer.to === null
									? '?'
									: day.format(signer.to)}
							</dd>
						</div>
						<div>
							<dt>{tr('Public key')}</dt>
							<dd dir="ltr">{signer.key}</dd>
						</div>
					</dl>
					<div class="hash">
						<span>
							{tr('Fingerprint (SHA-256)')}
							<span class="mono" dir="ltr">{signer.sha256}</span>
						</span>
						<CopyButton
							text={signer.sha256}
							ariaLabel={tr('Copy {label}', { label: tr('Fingerprint (SHA-256)') })}
						/>
					</div>
				{/each}
				{#if app.signers.length}
					<p class="hint">
						{tr(
							'Kinds of signature: {list}. Anyone can write any name into a certificate. To compare it with the real app, use the fingerprint.',
							{ list: app.schemes.join(', ') }
						)}
					</p>
				{/if}
			</section>

			{#if contents}
				<section class="card pane" aria-labelledby="apk-where">
					<h2 id="apk-where">{tr('Where it could connect')}</h2>
					{#if hosts.length}
						<p class="hint">
							{tr(
								'Addresses in its code and files. They’re written so that nobody opens them by accident.'
							)}
						</p>
						<ul class="list">
							{#each hosts.slice(0, all ? MANY : FEW) as host (host.host)}{@render address(
									host
								)}{/each}
						</ul>
						{#if hosts.length > FEW && !all}
							<div class="actions">
								<Button onclick={() => (all = true)}>
									{tr('Show all {count}', { count: hosts.length })}
								</Button>
							</div>
						{/if}
						{#if contents.cut || (all && hosts.length > MANY)}
							<p class="hint">{tr('There are more than this list can show.')}</p>
						{/if}
					{:else}
						<p>{tr('No addresses found. They may be hidden in its code.')}</p>
					{/if}
					{#if usual.length}
						<details>
							<summary>
								{tr('Manuals and licences that many apps contain')}
								<span class="muted">{usual.length}</span>
							</summary>
							<ul class="names mono" dir="ltr">
								{#each usual.slice(0, MANY) as { host } (host)}
									<li>{defanged(`x://${host}`).slice(6)}</li>
								{/each}
							</ul>
						</details>
					{/if}
				</section>
			{/if}

			<section class="card pane" aria-labelledby="apk-more">
				<h2 id="apk-more">{tr('For experts')}</h2>
				{#each KINDS as [kind, title] (kind)}
					{@const list = app.components.filter((component) => component.kind === kind)}
					{#if list.length}
						<details>
							<summary>{tr(title)} <span class="muted">{list.length}</span></summary>
							<ul class="list">
								{#each list.slice(0, MANY) as component, i (i)}
									<li>
										<span class="host">
											<span class="mono" dir="ltr">{component.name}</span>
											{#if component.open && !component.permission}
												<Chip>{tr('Open to other apps')}</Chip>
											{/if}
											{#if component.off}<Chip>{tr('Switched off')}</Chip>{/if}
										</span>
										{#if component.permission}
											<small class="mono"><bdi dir="ltr">{component.permission}</bdi></small>
										{/if}
									</li>
								{/each}
							</ul>
							{@render limit(list.length)}
						</details>
					{/if}
				{/each}
				{#if app.libraries.length}
					<details>
						<summary>
							{tr('Native libraries')}
							<span class="muted">{app.libraries.length}</span>
						</summary>
						<ul class="names mono" dir="ltr">
							{#each app.libraries.slice(0, MANY) as name (name)}<li>{name}</li>{/each}
						</ul>
						{@render limit(app.libraries.length)}
					</details>
				{/if}
				<details>
					<summary>{tr('Manifest as XML')}</summary>
					<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
					<pre
						class="scroll mono"
						dir="ltr"
						role="region"
						aria-label={tr('Manifest as XML')}
						tabindex="0">{app.xml.length > LONG ? `${app.xml.slice(0, LONG)}\n…` : app.xml}</pre>
					<div class="actions"><CopyButton text={app.xml} /></div>
				</details>
				<h3>{tr('Save a report')}</h3>
				<div class="actions">
					<Button icon="download" disabled={checking.busy || !sha256} onclick={() => save('txt')}>
						{tr('Save as text')}
					</Button>
					<Button icon="download" disabled={checking.busy || !sha256} onclick={() => save('json')}>
						{tr('Save as JSON')}
					</Button>
				</div>
			</section>
		</div>
	{/if}
</DataDesk>

<style>
	.who {
		display: flex;
		align-items: center;
		gap: var(--s-3);
	}
	.who > div {
		min-width: 0;
	}
	.who img {
		flex: none;
		border-radius: 22%;
		background: var(--tile);
		object-fit: contain;
	}
	.package {
		color: var(--muted);
		font-size: var(--fs-14);
	}
	.facts {
		display: grid;
	}
	.hash {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-2);
		color: var(--muted);
		font-size: var(--fs-14);
	}
	.hash > span {
		flex: 1 1 16rem;
	}
	.hash .mono {
		color: var(--text);
		font-size: var(--fs-12);
	}
	.hash span .mono {
		display: block;
	}
	.ask {
		display: grid;
		gap: var(--s-1);
		padding: var(--s-3);
		border-radius: var(--r-input);
		background: var(--tile);
		font-size: var(--fs-14);
	}
	.findings {
		display: grid;
		gap: var(--s-4);
		min-width: 0;
	}
	h2 {
		display: flex;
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
	ul {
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
	.signs :global(svg),
	.verdict.bad :global(svg) {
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
		padding: var(--s-2) 0;
		border-top: 1px solid var(--line);
	}
	.list li:first-child {
		border-top: 0;
	}
	small {
		color: var(--muted);
		font-size: var(--fs-12);
	}
	.host {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-1) var(--s-2);
		font-size: var(--fs-14);
	}
	.names {
		gap: var(--s-1);
		padding-block-end: var(--s-2);
		font-size: var(--fs-12);
		text-align: start;
	}
	pre {
		margin: 0;
		padding: var(--s-3);
		font-size: var(--fs-12);
		line-height: 1.5;
		text-align: start;
		white-space: pre;
	}
</style>
