<script lang="ts">
	import { plain } from '#lib/i18n/languages.js';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, onMount } from 'svelte';
	import { ToolError, uiLabel, type TFile, type UiMessage } from '@tiffin/core';
	import {
		CERTIFICATE_LIMIT,
		certificateError,
		checkCertificateSize,
		concerns,
		coversName,
		fingerprints,
		hex,
		isSelfIssued,
		linkChain,
		pemOf,
		periodOf,
		readAll,
		titleOf,
		type Certificate,
		type Chain,
		type Period
	} from '@tiffin/tools/security/certificate';
	import { makeFile } from '@tiffin/tools/lib/util';
	import Button from '#lib/ui/Button.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import { studioDownloads } from '../downloads';
	import PrivacyPanel from '../PrivacyPanel.svelte';
	import { SAMPLE } from './sample-certificate';

	type Prints = Awaited<ReturnType<typeof fingerprints>>;
	const PERIODS: Record<
		Period,
		{ text: string; tone: 'local' | 'warning' | 'danger' | 'neutral' }
	> = {
		valid: { text: uiLabel('In date. Days left: {days}'), tone: 'local' },
		soon: { text: uiLabel('Ends soon. Days left: {days}'), tone: 'warning' },
		future: { text: uiLabel('Not valid yet. Days to go: {days}'), tone: 'warning' },
		expired: { text: uiLabel('Expired. Days ago: {days}'), tone: 'danger' },
		unknown: { text: uiLabel('Dates can’t be read'), tone: 'warning' }
	};
	/** Enough to look through. A certificate can list tens of thousands of names, or have one that's far too long. */
	const SHOWN = 200;
	const LONGEST = 2000;

	let { takeFiles, maxFiles }: { takeFiles: () => TFile[]; maxFiles: number } = $props();
	const downloads = studioDownloads();
	let text = $state('');
	/** A file or the sample has been here, so adding a file is no longer what to do first. */
	let started = $state(false);
	let items = $state.raw<Certificate[]>([]);
	let chain = $state.raw<Chain | null>(null);
	let prints = $state.raw<Prints[]>([]);
	let unread = $state(0);
	let privateKey = $state<boolean | 'keystore'>(false);
	let error = $state<UiMessage>('');
	let host = $state('');
	/** The device clock when the certificates were read. */
	let now = $state(Date.now());
	let current = 0;

	const covered = $derived(host.trim() && items[0] ? coversName(leaf(), host) : undefined);
	const when = $derived(
		new Intl.DateTimeFormat(language.current, {
			dateStyle: 'long',
			timeStyle: 'medium',
			timeZone: 'UTC'
		})
	);
	/** Keys that more than one of these use, as a certificate and the request it came from do. */
	const twins = $derived(
		prints.map((p, i) => prints.flatMap((q, j) => (i !== j && q.key === p.key ? [j + 1] : [])))
	);

	/** The site's own certificate: the first in order, or simply the first. */
	function leaf(): Certificate {
		return items[chain?.order?.[0] ?? 0]!;
	}
	function clear(message: UiMessage = '') {
		current++;
		text = '';
		forget();
		error = message;
	}
	function forget() {
		current++;
		items = [];
		chain = null;
		prints = [];
		unread = 0;
		privateKey = false;
		error = host = '';
		downloads.reset();
	}
	onDestroy(clear);
	onMount(() => {
		const files = takeFiles();
		if (files.length) void open(files);
	});

	async function read(inputs: (string | Uint8Array)[]) {
		forget();
		const id = current;
		now = Date.now();
		try {
			({ items, unread, privateKey } = readAll(inputs));
			// Keep only what may stay on screen. The box is bound, so it shows this even if `text` was empty before.
			if (privateKey) text = items.map(pemOf).join('');
			const [links, digests] = await Promise.all([
				linkChain(items, now),
				Promise.all(items.map(fingerprints))
			]);
			if (id !== current) return;
			chain = links;
			prints = digests;
		} catch (e) {
			if (id === current) error = certificateError(e);
		}
	}
	async function open(files: { name: string; blob: Blob }[]) {
		clear();
		started = true;
		const id = current;
		try {
			if (files.length > maxFiles) throw new ToolError('Choose fewer files at a time.');
			for (const f of files) checkCertificateSize(f.blob.size);
			const data = await Promise.all(
				files.map(async (f) => new Uint8Array(await f.blob.arrayBuffer()))
			);
			if (id === current) await read(data);
		} catch (e) {
			if (id === current) error = certificateError(e);
		}
	}
	function typed(value: string) {
		text = value;
		if (value.trim()) {
			void read([value]);
			return;
		}
		// The box may be empty because a private key was taken out of it, so that warning stays.
		const warned = privateKey;
		forget();
		privateKey = warned;
	}

	interface Row {
		name: string;
		values: string[];
		/** Codes and keys, which read left to right in every language. */
		code?: boolean;
		copy?: boolean;
	}
	const row = (
		name: string,
		values: (string | null | undefined)[],
		extra: Partial<Row> = {}
	): Row[] => {
		const shown = values
			.filter((v): v is string => !!v)
			.map((v) => (v.length > LONGEST ? `${v.slice(0, LONGEST)}…` : v));
		return shown.length ? [{ name, values: shown, ...extra }] : [];
	};
	const date = (time: number | null) => (time === null ? '' : `${when.format(time)} UTC`);
	function sections(item: Certificate, i: number): { title: string; rows: Row[] }[] {
		const { key, signature } = item;
		const link = chain?.links[i];
		const print = prints[i];
		const parts = (list: Certificate['subject']) =>
			[...list].reverse().flatMap((p) => row(tr(p.label), [p.value]));
		const by = link?.issuer ?? null;
		const checked =
			item.kind === 'request'
				? link?.signed === true
					? tr('Made with the key in this request')
					: link?.signed === false
						? tr('Doesn’t match the key in this request')
						: tr('Not checked: this browser can’t check this kind')
				: by === null
					? tr('Not checked: the issuer’s certificate isn’t here')
					: link!.signed === null
						? tr('Not checked: this browser can’t check this kind')
						: link!.signed
							? by === i
								? tr('Signed by itself')
								: tr('Matches certificate {number}', { number: by + 1 })
							: tr('Doesn’t match certificate {number}, which has the issuer’s name', {
									number: by + 1
								});
		const list = [
			{ title: tr('Issued to'), rows: parts(item.subject) },
			{ title: tr('Issued by'), rows: parts(item.issuer) },
			{
				title: tr('When it’s valid'),
				rows: [
					...row(tr('Valid from'), [date(item.from)]),
					...row(tr('Valid until'), [date(item.to)])
				]
			},
			{
				title: tr('Names it covers'),
				rows: row(
					tr('Sites and addresses'),
					item.names
						.slice(0, SHOWN)
						.map((n) => n.value)
						.concat(
							item.names.length > SHOWN
								? tr('and {count} more', { count: item.names.length - SHOWN })
								: []
						),
					{ code: true }
				)
			},
			{
				title: tr('Key and signature'),
				rows: [
					...row(tr('Public key'), [
						[key.type, key.curve, key.bits && tr('{bits} bits', { bits: key.bits })]
							.filter(Boolean)
							.join(' · ')
					]),
					...row(tr('Exponent'), [key.exponent], { code: true }),
					...row(tr('Signature algorithm'), [
						[signature.scheme, signature.hash].filter(Boolean).join(' · ')
					]),
					...row(tr('Signature check'), [checked]),
					...row(tr('Same key as'), [twins[i]?.join(', ')])
				]
			},
			{
				title: tr('What it’s for'),
				rows: [
					...row(tr('Can issue certificates'), [
						item.ca === null
							? ''
							: !item.ca
								? tr('No')
								: item.pathLength === null
									? tr('Yes')
									: item.pathLength
										? tr('Yes, with up to {count} authorities below it', { count: item.pathLength })
										: tr('Yes, for sites but not for other authorities')
					]),
					...row(
						tr('Meant for'),
						item.purposes.map((p) => tr(p))
					),
					...row(
						tr('Key can be used for'),
						item.uses.map((u) => tr(u))
					),
					...row(
						tr('What the issuer says it checked'),
						item.checks.map((c) => tr(c))
					)
				]
			},
			{
				title: tr('Fingerprints'),
				rows: [
					...row('SHA-256', [print?.sha256], { code: true, copy: true }),
					...row('SHA-1', [print?.sha1], { code: true, copy: true }),
					...row(tr('Public key (SHA-256, Base64)'), [print?.key], { code: true, copy: true })
				]
			},
			{
				title: tr('More details'),
				rows: [
					...row(tr('Serial number'), [item.serial.length ? hex(item.serial) : ''], {
						code: true,
						copy: true
					}),
					...row(tr('Version'), [String(item.version)]),
					...row(tr('Key ID'), [item.keyId], { code: true }),
					...row(tr('Issuer’s key ID'), [item.issuerKeyId], { code: true }),
					...row(tr('Status check (OCSP)'), item.ocsp, { code: true }),
					...row(tr('Revocation list'), item.crl, { code: true }),
					...row(tr('Issuer’s certificate'), item.issuerUrls, { code: true }),
					...row(tr('Public log entries'), [item.logs ? String(item.logs) : '']),
					...row(tr('Must include a status answer'), [item.mustStaple ? tr('Yes') : '']),
					...row(
						tr('Other extensions'),
						item.others.map(
							(o) => `${o.oid}${o.critical ? ` (${tr('critical')})` : ''}, ${o.size} B`
						),
						{ code: true }
					)
				]
			}
		];
		return list.filter((s) => s.rows.length);
	}
	const details = (item: Certificate, i: number) =>
		[
			titleOf(item),
			...sections(item, i).flatMap((s) => [
				'',
				s.title,
				...s.rows.map((r) => `${r.name}: ${r.values.join(', ')}`)
			])
		].join('\n');
	const stem = (item: Certificate) =>
		titleOf(item)
			.replace(/^\*\./, 'wildcard.')
			.replace(/[^\w.-]+/g, '-')
			.slice(0, 60) || 'certificate';
</script>

<PrivacyPanel
	label={tr('Read a certificate')}
	onclear={text || started || error || privateKey
		? () => {
				clear();
				started = false;
			}
		: undefined}
>
	<DropZone
		variant={started ? 'compact' : 'hero'}
		main={!items.length}
		title={started ? tr('Choose another file') : tr('Add certificate files')}
		hint={tr('.pem, .crt, .cer, .der, .csr or .p7b, up to 2 MB. No website is contacted.')}
		accept={['.pem', '.crt', '.cer', '.der', '.csr', '.req', '.p7b', '.p7c', '.txt']}
		paste
		onfiles={(files: File[]) => open(files.map((f) => ({ name: f.name, blob: f })))}
		onreject={(message: string) => clear(message)}
		onsample={started || text
			? undefined
			: () => {
					started = true;
					typed(SAMPLE);
				}}
	/>
	<label class="task-field">
		{tr('Or paste a certificate or signing request')}
		<textarea
			class="input mono"
			dir="ltr"
			rows="5"
			maxlength={CERTIFICATE_LIMIT}
			autocomplete="off"
			autocapitalize="off"
			spellcheck="false"
			placeholder="-----BEGIN CERTIFICATE-----"
			bind:value={() => text, typed}></textarea>
	</label>
	{#if privateKey}
		<div class="secret" role="alert">
			<Icon name="key-round" size={20} />
			<p>
				{#if privateKey === 'keystore'}
					{tr(
						'That contained a PKCS #12 file (.pfx or .p12) or a Java keystore, so it was removed from this page. Files like these usually hold a private key. Export only the certificate.'
					)}
				{:else}
					<strong>
						{tr('That contained a private key, so it was removed from this page.')}
					</strong>
					{tr(
						'Nothing was sent or kept. A private key should never be pasted into a website. If anyone else may have seen it, replace the key and its certificate.'
					)}
				{/if}
			</p>
		</div>
	{/if}
	{#if error}<p role="alert">{tr(error)}</p>{/if}
	{#if unread}
		<p role="alert">
			{tr('Blocks that couldn’t be read: {count}. They may be damaged or another kind of file.', {
				count: unread
			})}
		</p>
	{/if}

	{#if items.length}
		<p role="status">
			{tr('Items read: {count}.', { count: items.length })}
			{tr(
				'Reading a certificate doesn’t prove it’s trusted. It can’t tell whether the issuer has cancelled it or whether a site really uses it.'
			)}
		</p>
		{#if chain?.order}
			{@const { order, links } = chain}
			<section class="chain" aria-labelledby="chain-title">
				<h2 id="chain-title">{tr('Chain')}</h2>
				<ol>
					{#each order as i, position (i)}
						<li>
							<span dir="auto">{titleOf(items[i]!)}</span>
							{#if position < order.length - 1}
								<Chip
									tone={links[i]!.signed
										? 'local'
										: links[i]!.signed === false
											? 'danger'
											: 'warning'}
								>
									{links[i]!.signed
										? tr('Signed by the next')
										: links[i]!.signed === false
											? tr('Signature does not match')
											: tr('Signature not checked')}
								</Chip>
							{/if}
						</li>
					{/each}
				</ol>
				<!-- A second form of an authority is left out, so the numbers can have gaps. -->
				{#if order[0] || order.some((i, position) => i < (order[position - 1] ?? 0))}
					<p>
						{tr(
							'These are in the wrong order for a server, which should send the site’s own certificate first.'
						)}
					</p>
				{/if}
				<div class="task-actions">
					<Button
						size="sm"
						icon="download"
						onclick={() =>
							downloads.save(
								makeFile(
									`${stem(items[order[0]!]!)}-chain.pem`,
									'application/x-pem-file',
									order.map((i) => pemOf(items[i]!)).join('')
								)
							)}
					>
						{tr('Download in server order')}
					</Button>
				</div>
			</section>
		{/if}
		{#if items.some((c) => c.names.length)}
			<div class="cover">
				<label class="task-field">
					{tr('Does it cover this site?')}
					<input
						class="input"
						dir="ltr"
						inputmode="url"
						autocomplete="off"
						autocapitalize="off"
						spellcheck="false"
						maxlength="300"
						placeholder="www.example.com"
						bind:value={host}
					/>
				</label>
				<p role="status">
					{#if covered === true}
						<Icon name="circle-check" size={16} />
						{tr('Yes. {name} lists it.', { name: titleOf(leaf()) })}
					{:else if covered === false}
						<Icon name="x" size={16} />
						{tr('No. {name} doesn’t list it.', { name: titleOf(leaf()) })}
					{:else if covered === null}
						{tr('Enter a site name, like www.example.com.')}
					{/if}
				</p>
			</div>
		{/if}

		{#each items as item, i (i)}
			{@const period = periodOf(item, now)}
			{@const problems = concerns(item)}
			<!-- The site's own certificate first. The others open when asked, or the page would be very long. -->
			<details class="item" open={item === leaf()}>
				<summary>
					<h2>
						<span class="toggle"><Icon name="chevron-down" size={18} /></span>
						<span class="number mono">{i + 1}</span>
						<span dir="auto">{titleOf(item) || tr('No name')}</span>
					</h2>
					<span class="chips">
						{#if item.kind === 'request'}
							<Chip>{tr('Signing request')}</Chip>
						{:else}
							<Chip tone={PERIODS[period.state].tone}>
								{tr(PERIODS[period.state].text, {
									days: period.days.toLocaleString(language.current)
								})}
							</Chip>
							{#if problems.length}
								<Chip tone="warning">
									{tr('Things to check: {count}', { count: problems.length })}
								</Chip>
							{/if}
							{#if item.ca}<Chip>{tr('Certificate authority')}</Chip>{/if}
							{#if isSelfIssued(item)}<Chip>{tr('Issued by itself')}</Chip>{/if}
						{/if}
					</span>
				</summary>
				{#if problems.length}
					<ul class="problems">
						{#each problems as problem, j (j)}
							<li><Icon name="triangle-exclamation-point" size={16} /> {tr(problem)}</li>
						{/each}
					</ul>
				{/if}
				{#each sections(item, i) as section (section.title)}
					<h3>{section.title}</h3>
					<dl>
						{#each section.rows as r, j (j)}
							<div>
								<dt>{r.name}</dt>
								<dd>
									{#each r.values as value, k (k)}
										<span class:mono={r.code} dir={r.code ? 'ltr' : 'auto'}>{value}</span>
									{/each}
									{#if r.copy}
										<CopyButton
											text={r.values[0]!}
											variant="ghost"
											ariaLabel={tr('Copy {label}', { label: r.name })}
										/>
									{/if}
								</dd>
							</div>
						{/each}
					</dl>
				{/each}
				<div class="task-actions save">
					<CopyButton text={() => plain(details(item, i))} label={tr('Copy details')} />
					<Button
						size="sm"
						icon="download"
						onclick={() =>
							downloads.save(
								makeFile(
									`${stem(item)}.${item.kind === 'request' ? 'csr' : 'pem'}`,
									'application/x-pem-file',
									pemOf(item)
								)
							)}
					>
						{tr('Save as PEM')}
					</Button>
					<Button
						size="sm"
						variant="ghost"
						icon="download"
						onclick={() =>
							downloads.save(
								makeFile(`${stem(item)}.der`, 'application/pkix-cert', item.der as BlobPart)
							)}
					>
						{tr('Save as DER')}
					</Button>
				</div>
			</details>
		{/each}
		<p class="muted">
			{tr('Dates are compared with this device’s clock.')}
		</p>
	{/if}
</PrivacyPanel>

<style>
	.secret {
		display: flex;
		gap: var(--s-3);
		padding: var(--s-3);
		border: 1px solid var(--danger);
		border-radius: var(--r-input);
	}
	.secret :global(svg) {
		flex: none;
	}
	.secret p {
		color: var(--text);
	}
	.chain,
	.cover {
		display: grid;
		gap: var(--s-2);
		padding: var(--s-3);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
	}
	.chain ol {
		display: grid;
		gap: var(--s-1);
		margin: 0;
		padding-inline-start: 1.4em;
	}
	.item {
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		padding: var(--s-3);
	}
	summary {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-2);
		min-height: 44px;
		cursor: pointer;
	}
	summary h2 {
		display: flex;
		gap: var(--s-2);
		min-width: 0;
	}
	.number,
	.toggle {
		color: var(--muted);
	}
	.toggle {
		align-self: center;
		height: 18px;
	}
	.item[open] .toggle {
		rotate: 180deg;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-1);
	}
	h3 {
		margin-top: var(--s-4);
		font-size: var(--fs-16);
	}
	dl {
		margin: 0;
	}
	dl div {
		display: grid;
		align-items: baseline;
		gap: 2px var(--s-4);
		padding: var(--s-2) 0;
		border-bottom: 1px solid var(--line);
	}
	@media (min-width: 640px) {
		dl div {
			grid-template-columns: 13rem minmax(0, 1fr);
		}
	}
	.item dl dd {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 2px var(--s-3);
		margin: 0;
		font-weight: 500;
	}
	.save {
		margin-top: var(--s-3);
	}
	dd .mono {
		font-size: var(--fs-14);
	}
	.problems {
		display: grid;
		gap: var(--s-1);
		margin: var(--s-2) 0 0;
		padding: var(--s-3);
		border: 1px solid var(--warning);
		border-radius: var(--r-input);
		list-style: none;
	}
	.problems :global(svg) {
		color: var(--warning);
		vertical-align: -3px;
	}
</style>
