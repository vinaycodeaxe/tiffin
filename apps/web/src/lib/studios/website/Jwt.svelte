<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { messageDescription, uiLabel, type UiMessage } from '@tiffin/core';
	import {
		ALGORITHMS,
		checkSignature,
		makePair,
		openToken,
		signToken,
		strongSecret,
		weaknesses,
		type Checked,
		type Opened
	} from '@tiffin/tools/security/jwt';
	import { relativeTime } from '#lib/time.js';
	import Button from '#lib/ui/Button.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Workspace from '../publishing/Workspace.svelte';
	import Code from './Code.svelte';
	import Passphrase from './Passphrase.svelte';

	const SAMPLE =
		'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';
	const START = 'eyJhbGciOi…';
	const KEY = '-----BEGIN PUBLIC KEY-----';
	const PRIVATE = '-----BEGIN PRIVATE KEY-----';
	const METHODS = ['HS256', 'HS384', 'HS512', 'RS256', 'PS256', 'ES256', 'ES384', 'EdDSA'];
	const TIMES = [
		['iat', uiLabel('Issued')],
		['nbf', uiLabel('Not before')],
		['exp', uiLabel('Expires')]
	] as const;

	const NAME = uiLabel('JSON Web Token');

	function read(text: string): Partial<Opened> & { error?: UiMessage } {
		try {
			return openToken(text) ?? {};
		} catch (e) {
			return { error: messageDescription(e) };
		}
	}

	const uid = $props.id();
	let token = $state(SAMPLE);
	let key = $state('');
	let checked = $state.raw<Checked | null>(null);
	let problem = $state<UiMessage>('');
	let checking = $state(false);

	let method = $state('HS256');
	let payload = $state('');
	let signing = $state('');
	let isBase64 = $state(false);
	/** Shown in the open, which one that somebody typed never is. */
	let fresh = $state('');
	let open = $state('');
	let busy = $state(false);
	let makeError = $state<UiMessage>('');
	let box = $state<HTMLElement>();

	const seen = $derived(read(token));
	const parts = $derived(seen.parts);
	const alg = $derived(typeof seen.header?.alg === 'string' ? seen.header.alg : '');
	/** Checked with one secret that both sides have. */
	const shared = $derived(ALGORITHMS[alg]?.kind === 'HMAC');
	const notes = $derived(parts ? weaknesses(parts.header, parts.payload, parts.signature) : []);
	const makesShared = $derived(ALGORITHMS[method]!.kind === 'HMAC');
	/** A number that's no time of our age gets a note instead. */
	const time = (value: unknown) =>
		typeof value === 'number' && Math.abs(value) < 1e11 ? new Date(value * 1000) : null;
	const end = $derived(time(parts?.payload.exp));
	const expired = $derived(!!end && end.getTime() < Date.now());
	const json = (value: unknown) => JSON.stringify(value, null, 2);

	function changed() {
		checked = null;
		problem = '';
	}
	async function check() {
		changed();
		checking = true;
		const asked = [token, key].join('\n');
		try {
			const answer = await checkSignature(token, key);
			if (asked === [token, key].join('\n')) checked = answer;
		} catch (e) {
			problem = messageDescription(e);
		}
		checking = false;
	}

	/** What a token for tests starts with: the one above, good for an hour. */
	const starting = () => {
		const now = Math.floor(Date.now() / 1000);
		return json({ ...(parts?.payload ?? { sub: '42' }), iat: now, exp: now + 3600 });
	};
	function choose(next: string) {
		// A secret is of no use for a pair of keys, and the other way round.
		if (ALGORITHMS[next]!.kind !== ALGORITHMS[method]!.kind || !makesShared) signing = open = '';
		method = next;
	}
	async function pair() {
		makeError = '';
		busy = true;
		try {
			({ secret: signing, open } = await makePair(method));
		} catch (e) {
			makeError = messageDescription(e);
		}
		busy = false;
	}
	async function sign() {
		makeError = '';
		busy = true;
		try {
			token = await signToken(method, payload, signing, makesShared && isBase64);
			// The private half is enough to check with, too, when somebody brought their own.
			key = makesShared ? signing : open || signing;
			await check();
			box?.focus();
		} catch (e) {
			makeError = messageDescription(e);
		}
		busy = false;
	}
</script>

{#snippet json_(label: string, value: unknown)}
	<div class="part">
		<div class="row between">
			<h3>{tr(label)}</h3>
			<CopyButton text={json(value)} ariaLabel={tr('Copy {label}', { label: tr(label) })} />
		</div>
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<pre class="tile" dir="ltr" role="region" tabindex="0" aria-label={tr(label)}>{json(
				value
			)}</pre>
	</div>
{/snippet}

<Workspace>
	<div class="part" role="group" aria-label={tr(NAME)} tabindex="-1" bind:this={box}>
		<div class="row between">
			<label for="{uid}-token">{tr(NAME)}</label>
			<CopyButton text={token} ariaLabel={tr('Copy {label}', { label: tr(NAME) })} />
		</div>
		<textarea
			id="{uid}-token"
			class="input mono"
			dir="ltr"
			rows="5"
			maxlength="1000000"
			autocomplete="off"
			autocapitalize="off"
			spellcheck="false"
			placeholder={START}
			bind:value={
				() => token,
				(v) => {
					token = v;
					changed();
				}
			}></textarea>
	</div>

	{#if seen.error !== undefined}
		<p role="alert">{tr(seen.error)}</p>
	{:else if seen.header}
		<div class="row">
			<Chip tone="accent">{alg || tr('no alg')}</Chip>
			{#if end}
				<Chip
					tone={expired ? 'danger' : 'local'}
					icon={expired ? 'triangle-exclamation-point' : 'circle-check'}
				>
					{expired ? tr('Expired') : tr('Expires')}
					{relativeTime(end)}
				</Chip>
			{:else if parts && parts.payload.exp === undefined}
				<Chip>{tr('No expiry')}</Chip>
			{/if}
		</div>
		{#if !parts}
			<p class="hint">
				{tr('This token is encrypted (JWE). Only its header can be read without the key.')}
			</p>
			{@render json_(uiLabel('Header'), seen.header)}
		{/if}
	{/if}

	{#if parts}
		<div class="pair">
			{@render json_(uiLabel('Header'), parts.header)}
			{@render json_(uiLabel('Payload'), parts.payload)}
		</div>
		{#if TIMES.some(([name]) => time(parts.payload[name]))}
			<dl>
				{#each TIMES as [name, label] (name)}
					{@const at = time(parts.payload[name])}
					{#if at}
						<div>
							<dt>{tr(label)}</dt>
							<dd>
								{at.toLocaleString(language.current)}
								<span class="hint">({relativeTime(at)})</span>
							</dd>
						</div>
					{/if}
				{/each}
			</dl>
		{/if}

		{#if notes.length}
			<section class="notes" aria-labelledby="weak-h">
				<h3 id="weak-h">{tr('What could be better')}</h3>
				<ul>
					{#each notes as note, i (i)}
						<li class:strong={note.weight > 1}>
							<Icon name={note.weight > 1 ? 'triangle-exclamation-point' : 'info'} size={18} />
							<span>{tr(note.text)}</span>
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		<form
			class="check-form"
			aria-labelledby="check-h"
			onsubmit={(e) => {
				e.preventDefault();
				if (key.trim() && !checking) void check();
			}}
		>
			<h3 id="check-h">{tr('Check the signature')}</h3>
			{#if shared}
				<Passphrase
					password
					known
					label={tr('Shared secret')}
					bind:value={
						() => key,
						(v) => {
							key = v;
							changed();
						}
					}
				/>
			{:else}
				<label for="{uid}-key">{tr('Public key, certificate, JWK or JWKS')}</label>
				<textarea
					id="{uid}-key"
					aria-describedby="{uid}-where"
					class="input mono"
					dir="ltr"
					rows="4"
					maxlength="1000000"
					autocomplete="off"
					autocapitalize="off"
					spellcheck="false"
					placeholder={KEY}
					bind:value={
						() => key,
						(v) => {
							key = v;
							changed();
						}
					}></textarea>
				<p id="{uid}-where" class="hint">
					{tr(
						'For a token of a sign-in service, open the address in “iss” with /.well-known/openid-configuration behind it, and then the address in “jwks_uri”. Paste everything it shows here.'
					)}
				</p>
			{/if}
			<div class="row">
				<Button type="submit" icon="badge-check" disabled={!key.trim()} busy={checking}>
					{tr('Check the signature')}
				</Button>
			</div>
			<div role="status">
				{#if checked}
					<Chip
						tone={checked.fits ? 'local' : 'danger'}
						icon={checked.fits ? 'circle-check' : 'triangle-exclamation-point'}
					>
						{checked.fits ? tr('Signature valid') : tr('Signature does not match')}
					</Chip>
					{#each checked.notes as note, i (i)}<p class="warn">{tr(note)}</p>{/each}
				{/if}
			</div>
			{#if problem}<p role="alert">{tr(problem)}</p>{/if}
		</form>
	{/if}

	<details
		ontoggle={(e) => {
			if (e.currentTarget.open && !payload) payload = starting();
		}}
	>
		<summary>{tr('Make a test token or a strong secret')}</summary>
		<form
			class="maker"
			onsubmit={(e) => {
				e.preventDefault();
				if (!busy) void sign();
			}}
		>
			<label class="short">
				{tr('Signing method')}
				<select
					class="input"
					dir="ltr"
					value={method}
					onchange={(e) => choose(e.currentTarget.value)}
				>
					{#each METHODS as m (m)}<option value={m}>{m}</option>{/each}
				</select>
			</label>
			<label>
				{tr('Payload of the new token')}
				<textarea
					class="input mono"
					dir="ltr"
					rows="7"
					maxlength="100000"
					autocomplete="off"
					autocapitalize="off"
					spellcheck="false"
					bind:value={payload}></textarea>
			</label>
			{#if makesShared}
				<Passphrase password label={tr('Shared secret to sign with')} bind:value={signing} />
				<label class="check">
					<input type="checkbox" bind:checked={isBase64} />
					{tr('The secret is written in Base64')}
				</label>
				<div class="row">
					<Button
						size="sm"
						icon="key-round"
						onclick={() => (signing = fresh = strongSecret(ALGORITHMS[method]!.size))}
					>
						{tr('Make a strong secret')}
					</Button>
				</div>
				{#if fresh && fresh === signing}
					<Code text={fresh} name={tr('Shared secret')} />
					<p class="hint">
						{tr(
							'Keep it only on your server, in a setting and not in the code. Use another one for each environment.'
						)}
					</p>
				{/if}
			{:else}
				<label>
					{tr('Private key to sign with')}
					<textarea
						class="input mono"
						dir="ltr"
						rows="4"
						maxlength="20000"
						autocomplete="off"
						autocapitalize="off"
						spellcheck="false"
						placeholder={PRIVATE}
						bind:value={
							() => signing,
							(v) => {
								signing = v;
								open = '';
							}
						}></textarea>
				</label>
				<div class="row">
					<Button size="sm" icon="key-round" {busy} onclick={pair}>
						{tr('Make a new pair of keys')}
					</Button>
				</div>
				{#if open}
					<Code text={open} name={tr('Public key')} />
					<p class="hint">
						{tr('Whoever checks your tokens gets the public key. The private key stays with you.')}
					</p>
				{/if}
			{/if}
			{#if makeError}<p role="alert">{tr(makeError)}</p>{/if}
			<div class="row">
				<Button type="submit" variant="primary" icon="ticket" {busy}>{tr('Make the token')}</Button>
			</div>
		</form>
	</details>
	<p class="hint">
		{tr(
			'Decoding and verifying happen on this device. Still, treat production secrets with care everywhere.'
		)}
	</p>
</Workspace>

<style>
	h3 {
		font-size: var(--fs-16);
	}
	.part,
	.notes,
	.check-form,
	.maker {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		align-content: start;
		gap: var(--s-2);
		min-width: 0;
	}
	.check-form,
	.maker {
		gap: var(--s-3);
	}
	.maker {
		padding-top: var(--s-2);
	}
	pre {
		max-height: 50vh;
		margin: 0;
		overflow: auto;
		font: var(--fs-14) / 1.6 var(--font-mono);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	dl {
		display: grid;
		gap: var(--s-2) var(--s-6);
		margin: 0;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr));
	}
	dt {
		font-size: var(--fs-14);
		color: var(--muted);
	}
	dd {
		margin: 0;
	}
	ul {
		display: grid;
		gap: var(--s-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		gap: var(--s-2);
		overflow-wrap: anywhere;
	}
	li :global(svg) {
		flex: none;
		translate: 0 3px;
		color: var(--muted);
	}
	li.strong :global(svg) {
		color: var(--warning);
	}
	.warn {
		margin-top: var(--s-2);
	}
	.short {
		max-width: 16rem;
	}
	summary {
		min-height: 44px;
		align-content: center;
		font-weight: 550;
		cursor: pointer;
	}
</style>
