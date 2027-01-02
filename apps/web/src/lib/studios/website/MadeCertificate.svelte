<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import { zipOf, type Made, type MadeFile } from '@tiffin/tools/security/pki/order';
	import { devices, TLS_SERVERS } from '@tiffin/tools/security/pki/use';
	import { makeFile } from '@tiffin/tools/lib/util';
	import Button from '#lib/ui/Button.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import { studioDownloads } from '../downloads';
	import Code from './Code.svelte';
	import Pfx from './Pfx.svelte';

	let { made, onback, onclear }: { made: Made; onback: () => void; onclear: () => void } = $props();

	const downloads = studioDownloads();
	let server = $state(TLS_SERVERS[0]!.id);
	let device = $state('windows');

	const isAuthority = $derived(made.way === 'authority');
	const trusted = $derived(isAuthority ? 'authority.crt' : `${made.file}.crt`);
	const list = $derived(devices(trusted, isAuthority, made.fingerprints?.sha1 ?? ''));
	const place = $derived(list.find((d) => d.id === device) ?? list[0]!);
	const target = $derived(TLS_SERVERS.find((s) => s.id === server)!);
	const ends = $derived(
		made.until &&
			new Intl.DateTimeFormat(language.current, { dateStyle: 'long' }).format(made.until)
	);

	onMount(() => {
		const system = `${navigator.platform} ${navigator.userAgent}`;
		const found = (
			[
				[/android/i, 'android'],
				[/iphone|ipad/i, 'iphone'],
				[/mac/i, 'mac'],
				[/linux/i, 'linux']
			] as const
		).find(([name]) => name.test(system));
		if (found) device = found[1];
	});

	const and = (endings: string[]) =>
		new Intl.ListFormat(language.current).format(endings.map((e) => `${made.file}.${e}`));
	const icon = (f: MadeFile) =>
		f.secret ? 'key-round' : f.name.endsWith('.csr') ? 'file-text' : 'file-badge';
	const save = (f: MadeFile) => downloads.save(makeFile(f.name, f.type, f.text));
	const saveAll = async () =>
		downloads.save(makeFile(`${made.file}.zip`, 'application/zip', await zipOf(made)));
</script>

{#snippet onServer()}
	<h3>
		{made.way === 'request'
			? tr('Put the certificate that you get on your server, with {key}', {
					key: `${made.file}.key`
				})
			: tr('Put {names} on your server', {
					names: and(server === 'iis' ? ['pfx'] : ['crt', 'key'])
				})}
	</h3>
	<label class="short">
		{tr('What runs your site')}
		<select class="input" bind:value={server}>
			{#each TLS_SERVERS as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
		</select>
	</label>
	<Code text={target.lines(made)} name={target.name} />
	{#if server !== 'iis'}
		<p class="hint">
			{tr('On Linux and macOS, “{command}” lets only its owner read the key.', {
				command: `chmod 600 ${made.file}.key`
			})}
		</p>
	{:else if !made.fingerprints}
		<p class="hint">
			{tr(
				'Windows needs a .pfx file. When you have the certificate, add it and the key under “{name}” to get one.',
				{
					name: tr('Do these belong together?')
				}
			)}
		</p>
	{/if}
{/snippet}

<div class="stack">
	<section class="card panel" aria-labelledby="files-h">
		<div class="row between">
			<h2 id="files-h">{tr('Your new files')}</h2>
			<div class="row">
				<Button size="sm" icon="chevron-left" onclick={onback}>{tr('Change the details')}</Button>
				<Button size="sm" variant="ghost" icon="trash" onclick={onclear}>{tr('Clear')}</Button>
			</div>
		</div>
		<p>{tr('Save them now. They’re gone when you leave this page.')}</p>
		<ul class="files">
			{#each made.files as f (f.name)}
				<li>
					<span class="sign"><Icon name={icon(f)} size={20} /></span>
					<div class="what">
						<p>
							<strong class="mono" dir="ltr">{f.name}</strong>
							{#if f.secret}<Chip tone="warning">{tr('Keep it secret')}</Chip>{/if}
						</p>
						<p class="hint">{tr(f.use)}</p>
					</div>
					<div class="row">
						<Button
							size="sm"
							icon="download"
							aria-label={tr('Download {name}', { name: f.name })}
							onclick={() => save(f)}
						>
							{tr('Download')}
						</Button>
						<CopyButton
							text={f.text}
							variant="ghost"
							ariaLabel={tr('Copy {label}', { label: f.name })}
						/>
					</div>
				</li>
			{/each}
		</ul>
		<div class="row">
			<Button variant="primary" icon="download" onclick={saveAll}>
				{tr('Download all as ZIP')}
			</Button>
		</div>
		{#if made.fingerprints}
			<dl>
				<div>
					<dt>{tr('Valid until')}</dt>
					<dd>{ends}</dd>
				</div>
				<div>
					<dt>{tr('Fingerprint of {name}', { name: trusted })}</dt>
					<dd><code dir="ltr">SHA-256 {made.fingerprints.sha256}</code></dd>
				</div>
			</dl>
			<Pfx key={made.key} certificates={made.certificates} file={made.file} />
		{/if}
	</section>

	<section class="card panel" aria-labelledby="steps-h">
		<h2 id="steps-h">{tr('Next steps')}</h2>
		<ol class="steps">
			{#if made.way === 'request'}
				<li>
					<h3>{tr('Send {name} to the authority', { name: `${made.file}.csr` })}</h3>
					<p>
						{tr(
							'Most have a field for its text when you order. Nobody else needs {name}, not even the authority.',
							{ name: `${made.file}.key` }
						)}
					</p>
				</li>
			{/if}
			<li>{@render onServer()}</li>
			{#if made.fingerprints}
				<li>
					<h3>
						{tr('Install {name} on each device that visits your servers', { name: trusted })}
					</h3>
					<label class="short">
						{tr('Device')}
						<select class="input" bind:value={device}>
							{#each list as d (d.id)}<option value={d.id}>{d.name}</option>{/each}
						</select>
					</label>
					<p>{tr(place.how)}</p>
					{#if place.command}<Code text={place.command} name={place.name} />{/if}
					{#if place.undo}
						<details>
							<summary>{tr('When you no longer need it, remove it again.')}</summary>
							<Code text={place.undo} name={place.name} />
						</details>
					{:else}
						<p class="hint">{tr('When you no longer need it, remove it again.')}</p>
					{/if}
					{#if !isAuthority}
						<p class="hint">
							{tr('Phones and Firefox only accept an authority. For them, choose “{name}”.', {
								name: tr('Your own authority')
							})}
						</p>
					{/if}
				</li>
			{/if}
			{#if isAuthority}
				<li>
					<h3>{tr('Keep the authority for your next server')}</h3>
					<p>
						{tr(
							'Add {crt} and {key} here again to make a certificate for another server. Devices that trust the authority accept it at once.',
							{ crt: 'authority.crt', key: 'authority.key' }
						)}
					</p>
				</li>
			{/if}
		</ol>
	</section>

	<section class="card panel">
		<details>
			<summary>{tr('The same with OpenSSL')}</summary>
			<Code text={made.commands} name="OpenSSL" />
		</details>
	</section>
</div>

<style>
	.stack {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-4);
	}
	.files,
	.steps {
		display: grid;
		gap: var(--s-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.files li {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		align-items: center;
		gap: var(--s-2) var(--s-3);
		padding: var(--s-3);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
	}
	.sign {
		align-self: start;
		color: var(--muted);
	}
	.what p:first-child {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-1) var(--s-2);
	}
	.what strong {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.files .row {
		grid-column: 2;
	}
	@media (width >= 720px) {
		.files li {
			grid-template-columns: auto minmax(0, 1fr) auto;
		}
		.files .row {
			grid-column: auto;
		}
	}
	dl {
		display: grid;
		gap: var(--s-2);
		margin: 0;
	}
	dt {
		font-size: var(--fs-14);
		color: var(--muted);
	}
	dd {
		margin: 0;
		overflow-wrap: anywhere;
	}
	.steps {
		gap: var(--s-6);
		counter-reset: step;
	}
	.steps li {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-2);
		counter-increment: step;
	}
	h3 {
		font-size: var(--fs-16);
		overflow-wrap: anywhere;
	}
	.steps h3::before {
		content: counter(step) '. ';
	}
	.short {
		max-width: 22rem;
	}
	summary {
		min-height: 44px;
		align-content: center;
		font-weight: 550;
		cursor: pointer;
	}
</style>
