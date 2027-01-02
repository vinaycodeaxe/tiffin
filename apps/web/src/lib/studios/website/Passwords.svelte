<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy } from 'svelte';
	import { CancelledError, messageDescription, uiLabel, type UiMessage } from '@tiffin/core';
	import {
		FORMS,
		PREFIXES,
		SETTINGS,
		type Kind,
		type Order
	} from '@tiffin/tools/security/hashes/make';
	import { inCode, inLinux, inServer, USER } from '@tiffin/tools/security/hashes/use';
	import { makeFile } from '@tiffin/tools/lib/util';
	import { StudioWorker } from '#lib/engine/studio-worker.js';
	import Button from '#lib/ui/Button.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { studioDownloads } from '../downloads';
	import Workspace from '../publishing/Workspace.svelte';
	import Code from './Code.svelte';
	import HashCheck from './HashCheck.svelte';
	import HashTimes from './HashTimes.svelte';
	import Passphrase from './Passphrase.svelte';

	type Use = 'app' | 'file' | 'linux';
	const USES: { id: Use; label: string; text: string }[] = [
		{
			id: 'app',
			label: uiLabel('Your own app or website'),
			text: uiLabel('Argon2id, scrypt, bcrypt or PBKDF2, with the settings that OWASP recommends.')
		},
		{
			id: 'file',
			label: uiLabel('A password file for a web server'),
			text: uiLabel('A line for .htpasswd, as Apache, Nginx and Caddy read it.')
		},
		{
			id: 'linux',
			label: uiLabel('An account on Linux'),
			text: uiLabel('For chpasswd, Ansible or cloud-init.')
		}
	];
	const KINDS: { id: Kind; name: string; hint: string }[] = [
		{
			id: 'argon2id',
			name: 'Argon2id',
			hint: uiLabel('Recommended for new apps. It needs memory as well as time.')
		},
		{
			id: 'scrypt',
			name: 'scrypt',
			hint: uiLabel('When Argon2id isn’t there, for example in Node.js without a package.')
		},
		{
			id: 'bcrypt',
			name: 'bcrypt',
			hint: uiLabel('For apps that use it already. It only reads 72 bytes of a password.')
		},
		{ id: 'pbkdf2', name: 'PBKDF2', hint: uiLabel('When FIPS-140 rules apply, and in Django.') }
	];
	const SAMPLE = { user: 'anna', password: 'Mango-4711-Papaya' };

	const worker = new StudioWorker('passwords');
	const downloads = studioDownloads();
	let use = $state<Use>('app');
	let method = $state<Kind>('argon2id');
	let settings = $state<Partial<Record<Use | Kind, string>>>({ file: '10' });
	let prefix = $state<(typeof PREFIXES)[number]>('$2b$');
	let form = $state<(typeof FORMS)[number]['id']>('django');
	let user = $state('');
	let password = $state('');
	let busy = $state(false);
	let error = $state<UiMessage>('');
	let made = $state.raw<{
		use: Use;
		kind: Kind;
		setting: string;
		user: string;
		hash: string;
		ms: number;
	} | null>(null);
	/** One line for each name, for a file with several people. */
	let lines = $state.raw<Record<string, string>>({});
	let tab = $state('');
	let result = $state<HTMLElement>();

	const kind = $derived<Kind>(use === 'app' ? method : use === 'file' ? 'bcrypt' : 'shacrypt');
	const setting = $derived(settings[use === 'app' ? method : use] ?? SETTINGS[kind][0]!.id);
	const list = $derived(Object.entries(lines).map(([name, hash]) => `${name}:${hash}`));
	const snippets = $derived(
		!made
			? []
			: made.use === 'app'
				? inCode(made.kind, made.setting)
				: made.use === 'file'
					? inServer(list)
					: inLinux(made.user, made.hash)
	);
	const shown = $derived(snippets.find((s) => s.name === tab) ?? snippets[0]);
	const time = $derived(
		made &&
			(made.ms < 1000
				? `${Math.max(1, Math.round(made.ms))} ms`
				: `${(made.ms / 1000).toFixed(1)} s`)
	);

	onDestroy(() => worker.close());

	async function make() {
		error = '';
		const name = user.trim();
		if (use !== 'app' && !USER.test(name)) {
			error = uiLabel('Enter a username without spaces, quotes or colons.');
			return;
		}
		const order: Order = { kind, setting, prefix: use === 'file' ? '$2y$' : prefix, form };
		const asked = { use, kind, setting };
		busy = true;
		try {
			const { hash, ms } = await worker.run('make', { password, order });
			made = { ...asked, user: name, hash, ms };
			if (asked.use === 'file') lines = { ...lines, [name]: hash };
			result?.scrollIntoView({ block: 'nearest' });
		} catch (e) {
			if (!(e instanceof CancelledError)) error = messageDescription(e);
		}
		busy = false;
	}
	function sample() {
		({ user, password } = SAMPLE);
		void make();
	}
	function clear() {
		worker.cancel();
		user = password = '';
		error = '';
		made = null;
		lines = {};
	}
</script>

<Workspace>
	<form
		class="card panel"
		onsubmit={(e) => {
			e.preventDefault();
			if (!busy) void make();
		}}
		novalidate
	>
		<fieldset>
			<legend><h2>{tr('What is the password for?')}</h2></legend>
			<div class="uses">
				{#each USES as u (u.id)}
					<label class="use">
						<input
							type="radio"
							name="use"
							value={u.id}
							bind:group={use}
							onchange={() => (made = null)}
						/>
						<span>
							<strong>{tr(u.label)}</strong>
							<span class="hint">{tr(u.text)}</span>
						</span>
					</label>
				{/each}
			</div>
		</fieldset>

		<div class="pair">
			{#if use === 'app'}
				<label>
					{tr('Hash method')}
					<select class="input" bind:value={method}>
						{#each KINDS as k (k.id)}<option value={k.id}>{k.name}</option>{/each}
					</select>
					<span class="hint">{tr(KINDS.find((k) => k.id === method)!.hint)}</span>
				</label>
			{:else}
				<label>
					{tr('Username')}
					<input
						class="input"
						dir="ltr"
						maxlength="64"
						autocomplete="off"
						autocapitalize="off"
						spellcheck="false"
						placeholder={SAMPLE.user}
						bind:value={user}
					/>
				</label>
			{/if}
			<label>
				{kind === 'shacrypt' ? tr('Number of rounds') : tr('Strength setting')}
				<select
					class="input"
					dir="ltr"
					bind:value={() => setting, (v) => (settings[use === 'app' ? method : use] = v)}
				>
					{#each [...SETTINGS[kind]].sort( (a, b) => (kind === 'bcrypt' ? a.values[0] - b.values[0] : 0) ) as s (s.id)}
						<option value={s.id}>{s.label}</option>
					{/each}
				</select>
				<span class="hint">
					{#if use === 'file'}
						{tr('The server checks it at every request, so each step up makes the site slower.')}
					{:else if kind === 'bcrypt'}
						{tr('OWASP asks for 10 or more. Each step up takes twice as long.')}
					{:else if kind === 'shacrypt'}
						{tr('5,000 is usual. With more, guessing and signing in both take longer.')}
					{:else if kind === 'pbkdf2'}
						{tr('The number of rounds that OWASP recommends.')}
					{:else}
						{tr('OWASP calls all of these equally good. With less memory, they need more rounds.')}
					{/if}
				</span>
			</label>
			{#if use === 'app' && method === 'bcrypt'}
				<label>
					{tr('How the hash starts')}
					<select class="input" dir="ltr" bind:value={prefix}>
						{#each PREFIXES as p (p)}<option value={p}>{p}</option>{/each}
					</select>
					<span class="hint">
						{tr('PHP writes $2y$, old Java libraries want $2a$. The rest is the same.')}
					</span>
				</label>
			{:else if use === 'app' && method === 'pbkdf2'}
				<label>
					{tr('How the hash is written')}
					<select class="input" bind:value={form}>
						{#each FORMS as f (f.id)}<option value={f.id}>{f.name}</option>{/each}
					</select>
				</label>
			{/if}
			<Passphrase password label={tr('Password')} bind:value={password} />
		</div>

		{#if error}<p role="alert">{tr(error)}</p>{/if}
		<div class="row">
			<Button type="submit" variant="primary" icon="square-asterisk" {busy}>
				{tr('Make the hash')}
			</Button>
			{#if busy}
				<Button icon="x" onclick={() => worker.cancel()}>{tr('Stop')}</Button>
			{:else if !password && !made}
				<Button icon="play" onclick={sample}>{tr('Try a sample')}</Button>
			{:else}
				<Button variant="ghost" icon="trash" onclick={clear}>{tr('Clear')}</Button>
			{/if}
		</div>

		<div bind:this={result} role="status" class="result">
			{#if made && time}
				<h3>
					{made.use === 'file'
						? tr('Your .htpasswd file, people: {count}', { count: list.length })
						: tr('Your password hash')}
				</h3>
				<Code
					text={made.use === 'file' ? list.join('\n') : made.hash}
					name={made.use === 'file' ? '.htpasswd' : tr('Password hash')}
				/>
				<p class="hint">{tr('It took {time} on this device.', { time })}</p>
			{/if}
		</div>
		{#if made?.use === 'file'}
			<div class="row">
				<Button
					icon="download"
					onclick={() =>
						downloads.save(makeFile('.htpasswd', 'text/plain', `${list.join('\n')}\n`))}
				>
					{tr('Download {name}', { name: '.htpasswd' })}
				</Button>
				<span class="hint">{tr('Enter another name and password to add a person.')}</span>
			</div>
		{/if}
		{#if made && shown}
			<div class="code">
				<div class="row between">
					<h3>
						{made.use === 'app' ? tr('The same in your program') : tr('Where it belongs')}
					</h3>
					<Segmented
						size="sm"
						label={made.use === 'app' ? tr('Programming language') : tr('Where it belongs')}
						options={snippets.map((s) => ({ value: s.name, label: s.name }))}
						bind:value={() => shown.name, (v) => (tab = v)}
					/>
				</div>
				<Code text={shown.text} name={shown.name} />
				{#if made.use === 'app'}
					<p class="hint">
						{tr(
							'Let your server make the hash at sign-up, and make a new one at sign-in when the settings have changed.'
						)}
					</p>
				{/if}
			</div>
		{/if}
		{#if use === 'app'}
			{#key kind}<HashTimes {kind} {worker} />{/key}
		{/if}
	</form>

	<HashCheck latest={made?.hash ?? ''} {worker} />
</Workspace>

<style>
	fieldset {
		min-width: 0;
		margin: 0;
		padding: 0;
		border: 0;
	}
	legend {
		padding: 0 0 var(--s-2);
	}
	.uses {
		display: grid;
		gap: var(--s-2);
	}
	@media (width >= 900px) {
		.uses {
			grid-template-columns: repeat(3, minmax(0, 1fr));
		}
	}
	.uses label.use {
		grid-template-columns: auto minmax(0, 1fr);
		align-content: start;
		gap: var(--s-2) var(--s-3);
		padding: var(--s-3);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		background: var(--tile);
		cursor: pointer;
	}
	.use:hover {
		background: var(--tile-hover);
	}
	.use:has(:checked) {
		border-color: var(--accent);
		box-shadow: inset 0 0 0 1px var(--accent);
	}
	.use:has(:focus-visible) {
		outline: 2px solid var(--focus);
		outline-offset: 2px;
	}
	.use input {
		inline-size: 24px;
		block-size: 24px;
		margin: 0;
		outline: none;
	}
	.use span {
		display: grid;
		min-width: 0;
		gap: var(--s-1);
	}
	label .hint {
		font-weight: 400;
	}
	.result,
	.code {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-2);
	}
	.result:empty {
		display: none;
	}
	h3 {
		font-size: var(--fs-16);
	}
</style>
