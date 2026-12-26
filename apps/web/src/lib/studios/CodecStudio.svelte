<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onMount, untrack } from 'svelte';
	import { extFromMime, sniffMime, uiLabel, messageDetail, type UiMessage } from '@tiffin/core';

	import {
		base64ToBytes,
		bytesToBase64,
		decodeJwt,
		hashText,
		htmlDecode,
		htmlEncode,
		parseTimestamp,
		sampleAlphabets,
		sampleIds,
		utf8ToBase64,
		uuidv7,
		verifyJwtHmac
	} from '@tiffin/tools/lib/codec';
	import { convertText, textCodes, type TextCode } from '@tiffin/tools/lib/text-codes';
	import { download } from '#lib/files.js';
	import { loadError } from '#lib/offline.js';
	import { toolHref } from '#lib/registry.js';
	import { relativeTime } from '#lib/time.js';
	import Segmented from '#lib/ui/Segmented.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import { preview } from './dev/preview';
	import Reference from './dev/Reference.svelte';

	type Tab = 'base64' | 'url' | 'html' | 'jwt' | 'hash' | 'time' | 'uuid' | 'text';
	const TABS: { value: Tab; label: string }[] = [
		{ value: 'base64', label: 'Base64' },
		{ value: 'url', label: 'URL' },
		{ value: 'html', label: 'HTML' },
		{ value: 'jwt', label: 'JWT' },
		{ value: 'hash', label: 'Hash' },
		{ value: 'time', label: 'Timestamp' },
		{ value: 'uuid', label: 'UUID' },
		{ value: 'text', label: 'Text codes' }
	];
	let { mode }: { mode?: string } = $props();
	const isTab = (v: unknown): v is Tab => TABS.some((t) => t.value === v);
	// Catalogue pages (e.g. “JWT decoder”) open their tab; a #hash in the URL still wins.
	let tab = $state<Tab>(untrack(() => (isTab(mode) ? mode : 'base64')));

	onMount(() => {
		const h = location.hash.slice(1);
		if (isTab(h)) tab = h;
	});

	// Base64
	let b64Dir = $state<'encode' | 'decode'>('encode');
	let b64In = $state('Hello, Tiffin 🍱');
	let b64Url = $state(false);
	let b64File = $state<{ name: string; dataUrl: string } | null>(null);
	const b64 = $derived.by(() => {
		if (b64Dir === 'encode')
			return { value: utf8ToBase64(b64In, b64Url), error: null, binary: false };
		try {
			const bytes = base64ToBytes(b64In);
			const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
			const binary = [...text].some((ch) => {
				const c = ch.charCodeAt(0);
				return c < 9 || (c > 13 && c < 32);
			});
			return { value: binary ? '' : text, error: null, binary };
		} catch (e) {
			if (e instanceof TypeError) return { value: '', error: null, binary: true };
			return { value: '', error: "That isn't valid Base64.", binary: false };
		}
	});

	async function encodeFile(file: File | undefined) {
		if (!file) return;
		if (file.size > 10 * 1024 * 1024) {
			b64File = { name: file.name, dataUrl: '' };
			return;
		}
		const bytes = new Uint8Array(await file.arrayBuffer());
		b64File = {
			name: file.name,
			dataUrl: `data:${file.type || 'application/octet-stream'};base64,${bytesToBase64(bytes)}`
		};
	}

	function saveDecoded() {
		const bytes = base64ToBytes(b64In);
		const type = sniffMime(bytes.subarray(0, 64));
		download({
			name: `decoded.${extFromMime(type)}`,
			type,
			blob: new Blob([bytes as BlobPart], { type })
		});
	}

	// URL
	let urlDir = $state<'encode' | 'decode'>('encode');
	let urlWhole = $state(false);
	let urlIn = $state('https://example.com/search?q=tiffin box&lang=hi&city=Pune #results');
	const urlOut = $derived.by(() => {
		try {
			if (urlDir === 'encode')
				return { value: urlWhole ? encodeURI(urlIn) : encodeURIComponent(urlIn), error: null };
			return {
				value: urlWhole ? decodeURI(urlIn) : decodeURIComponent(urlIn.replace(/\+/g, ' ')),
				error: null
			};
		} catch {
			return { value: '', error: 'This contains a broken %-escape sequence.' };
		}
	});
	const urlParts = $derived.by(() => {
		try {
			const u = new URL(urlIn.trim().replace(/ /g, '%20'));
			return {
				protocol: u.protocol,
				host: u.host,
				path: decodeURIComponent(u.pathname),
				params: [...u.searchParams.entries()],
				hash: decodeURIComponent(u.hash.slice(1))
			};
		} catch {
			return null;
		}
	});

	// HTML
	let htmlDir = $state<'encode' | 'decode'>('encode');
	let htmlIn = $state(`<a href="/menu?veg=1&spice=mild">Paneer & "Dal"</a>`);
	const htmlOut = $derived(htmlDir === 'encode' ? htmlEncode(htmlIn) : htmlDecode(htmlIn));

	let code = $state<TextCode>('hex');
	let codeDir = $state<'encode' | 'decode'>('encode');
	let codeIn = $state('');
	const converted = $derived(preview(() => convertText(code, codeDir, codeIn)));

	// JWT
	let jwt = $state(
		'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'
	);
	let secret = $state('');
	let verified = $state<boolean | null>(null);
	let verifyError = $state<UiMessage | null>(null);
	const jwtParts = $derived.by(() => {
		try {
			return { ok: true as const, ...decodeJwt(jwt) };
		} catch (e) {
			return { ok: false as const, error: messageDetail(e) };
		}
	});
	$effect(() => {
		void jwt;
		void secret;
		verified = null;
		verifyError = null;
	});
	async function verify() {
		try {
			verified = await verifyJwtHmac(jwt, secret);
		} catch (e) {
			verifyError = messageDetail(e);
		}
	}
	const claim = (v: unknown) => (typeof v === 'number' ? new Date(v * 1000) : null);

	// Hash
	type Algo = 'md5' | 'sha1' | 'sha256' | 'sha512';
	const ALGOS: Algo[] = ['md5', 'sha1', 'sha256', 'sha512'];
	/** Keeps the room of each hash until the hash library is here. */
	const LENGTHS: Record<Algo, number> = { md5: 32, sha1: 40, sha256: 64, sha512: 128 };
	let hashIn = $state('The quick brown fox jumps over the lazy dog');
	let hashUpper = $state(false);
	let hashes = $state<Partial<Record<Algo, string>>>({});
	let hashError = $state<UiMessage | null>(null);
	const hashOpen = $derived(tab === 'hash');
	$effect(() => {
		// The hash library loads with the studio, so this tab works offline even if it was never opened.
		// That can fail (offline, or in WebKit when the page is left meanwhile): opening the tab tries again.
		void hashOpen;
		const text = hashIn;
		let stale = false;
		Promise.all(ALGOS.map((a) => hashText(text, a))).then(
			(r) => {
				if (stale) return;
				hashes = Object.fromEntries(ALGOS.map((a, i) => [a, r[i]]));
				hashError = null;
			},
			(e: unknown) => {
				if (!stale) hashError = loadError(e);
			}
		);
		return () => {
			stale = true;
		};
	});

	// Time
	let timeIn = $state('');
	let now = $state(Date.now());
	const parsed = $derived(parseTimestamp(timeIn || String(Math.floor(now / 1000))));
	$effect(() => {
		if (tab !== 'time') return;
		const t = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(t);
	});
	const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

	// UUID
	let uuidVersion = $state<'v4' | 'v7' | 'sample'>('v7');
	let uuidCount = $state(5);
	let uuidUpper = $state(false);
	let uuidHyphens = $state(true);
	let uuids = $state<string[]>([]);
	let length = $state(6);
	let alphabet = $state<keyof typeof sampleAlphabets>('Readable');
	const samples = $derived(preview(() => sampleIds(uuidCount, length, alphabet).join('\n')));
	function generate() {
		if (uuidVersion === 'sample') {
			uuids = [];
			return;
		}
		const n = Math.max(1, Math.min(1000, Math.round(uuidCount) || 1));
		uuids = Array.from({ length: n }, () =>
			uuidVersion === 'v4' ? crypto.randomUUID() : uuidv7()
		);
	}
	$effect(() => {
		void uuidVersion;
		void uuidCount;
		generate();
	});
	const uuidText = $derived(
		uuids
			.map((u) => (uuidHyphens ? u : u.replace(/-/g, '')))
			.map((u) => (uuidUpper ? u.toUpperCase() : u))
	);
</script>

{#snippet output(label: string, value: string, error: UiMessage | null = null)}
	<div class="field">
		<div class="row">
			<span class="label">{tr(label)}</span>
			<CopyButton text={value} />
		</div>
		{#if error}
			<p class="err" role="alert">
				<Icon name="triangle-exclamation-point" size={16} />
				{tr(error)}
			</p>
		{:else}
			<pre class="out" aria-label={tr(label)}>{value}</pre>
		{/if}
	</div>
{/snippet}

{#snippet direction(get: () => 'encode' | 'decode', set: (v: 'encode' | 'decode') => void)}
	<Segmented
		label={tr('Direction')}
		bind:value={get, set}
		options={[
			{ value: 'encode', label: 'Encode' },
			{ value: 'decode', label: 'Decode' }
		]}
	/>
{/snippet}

<div class="studio">
	<div class="tabs"><Segmented label={tr('Converter')} bind:value={tab} options={TABS} /></div>

	<div class="card pane">
		{#if tab === 'base64'}
			<div class="row">
				{@render direction(
					() => b64Dir,
					(v) => (b64Dir = v)
				)}
				{#if b64Dir === 'encode'}<label class="check">
						<input type="checkbox" bind:checked={b64Url} />
						{tr('URL-safe')}
					</label>{/if}
			</div>
			<label class="field">
				<span class="label">{b64Dir === 'encode' ? tr('Text') : 'Base64'}</span>
				<textarea dir="ltr" class="input" bind:value={b64In} rows="5" spellcheck="false"></textarea>
			</label>
			{#if b64.binary}
				<div class="note">
					<Icon name="file" size={18} />
					<span>{tr('This decodes to binary data, not text.')}</span>
					<Button size="sm" icon="download" onclick={saveDecoded}>{tr('Save as file')}</Button>
				</div>
			{:else}
				{@render output(b64Dir === 'encode' ? 'Base64' : 'Text', b64.value, b64.error)}
			{/if}
			<div class="sub">
				<label class="file-btn">
					<Icon name="file-down" size={16} />
					<span>{tr('Encode a file as a data URL')}</span>
					<input
						class="visually-hidden"
						type="file"
						onchange={(e) => encodeFile(e.currentTarget.files?.[0])}
					/>
				</label>
				{#if b64File}
					{#if b64File.dataUrl}
						{@render output(
							tr('Data URL · {name} · {count} chars', {
								name: b64File.name,
								count: b64File.dataUrl.length.toLocaleString()
							}),
							b64File.dataUrl
						)}
					{:else}
						<p class="err">
							{tr(
								'“{name}” is over 10 MB — data URLs that big will hurt any page that uses them.',
								{ name: b64File.name }
							)}
						</p>
					{/if}
				{/if}
			</div>
			<Reference topic="mime" />
		{:else if tab === 'url'}
			<div class="row">
				{@render direction(
					() => urlDir,
					(v) => (urlDir = v)
				)}
				<label class="check">
					<input type="checkbox" bind:checked={urlWhole} />
					{tr('Whole URL')}
					<span class="muted">{tr('(keep :/?&=)')}</span>
				</label>
			</div>
			<label class="field">
				<span class="label">{tr('Input')}</span>
				<textarea dir="ltr" class="input" bind:value={urlIn} rows="3" spellcheck="false"></textarea>
			</label>
			{@render output('Output', urlOut.value, urlOut.error)}
			{#if urlParts}
				<div class="field">
					<span class="label">{tr('URL parts')}</span>
					<dl class="kv">
						<dt>{tr('Protocol')}</dt>
						<dd><code>{urlParts.protocol}</code></dd>
						<dt>{tr('Host')}</dt>
						<dd><code>{urlParts.host}</code></dd>
						<dt>{tr('Path')}</dt>
						<dd><code>{urlParts.path}</code></dd>
						{#each urlParts.params as [k, v], i (i)}<dt class="param">?{k}</dt>
							<dd><code>{v}</code></dd>{/each}
						{#if urlParts.hash}<dt>{tr('Fragment')}</dt>
							<dd><code>#{urlParts.hash}</code></dd>{/if}
					</dl>
				</div>
			{/if}
			<Reference topic="http" />
		{:else if tab === 'text'}
			<div class="row">
				<label class="field">
					<span class="label">{tr('Text format')}</span>
					<select class="input" bind:value={code}>
						{#each Object.entries(textCodes) as [id, label] (id)}
							<option value={id}>{tr(label)}</option>
						{/each}
					</select>
				</label>
				{@render direction(
					() => codeDir,
					(v) => (codeDir = v)
				)}
			</div>
			<p class="muted small">
				{#if code === 'morse'}
					{tr(
						'Letters decode to uppercase. Use A-Z, digits, spaces and . , ? / -. Separate signals with spaces and words with /.'
					)}
				{:else if code === 'ascii'}
					{tr('Space-separated decimal values from 0 to 127. Control characters may be invisible.')}
				{:else if code === 'base32'}
					{tr('RFC 4648 with optional trailing = padding on input. Decodes to UTF-8 text.')}
				{:else if code === 'rot13'}
					{tr('Shifts A-Z and a-z by 13 places. The same operation reverses it.')}
				{:else}
					{tr('Each UTF-8 byte uses {value} digits. Spaces between bytes are optional.', {
						value: code === 'binary' ? 8 : code === 'octal' ? 3 : 2
					})}
				{/if}
				{tr('Up to 16,384 decoded bytes.')}
			</p>
			<label class="field">
				<span class="label">
					{tr('{value} input', { value: codeDir === 'encode' ? tr('Text') : textCodes[code] })}
				</span>
				<textarea
					dir="ltr"
					class="input"
					rows="5"
					bind:value={codeIn}
					autocomplete="off"
					autocapitalize="off"
					spellcheck="false"></textarea>
			</label>
			<div class="row">
				<Button
					size="sm"
					disabled={!converted.ok || !codeIn}
					onclick={() => {
						if (!converted.ok) return;
						codeIn = converted.value;
						codeDir = codeDir === 'encode' ? 'decode' : 'encode';
					}}
				>
					{tr('Use output and reverse')}
				</Button>
				<Button size="sm" variant="ghost" onclick={() => (codeIn = '')}>{tr('Clear')}</Button>
			</div>
			{@render output(
				codeDir === 'encode' ? textCodes[code] : uiLabel('Decoded text'),
				converted.ok ? converted.value : '',
				converted.ok ? null : converted.error
			)}
			<Reference topic="ascii" />
		{:else if tab === 'html'}
			<div class="row">
				{@render direction(
					() => htmlDir,
					(v) => (htmlDir = v)
				)}
			</div>
			<label class="field">
				<span class="label">{tr('Input')}</span>
				<textarea dir="ltr" class="input" bind:value={htmlIn} rows="4" spellcheck="false"
				></textarea>
			</label>
			{@render output('Output', htmlOut)}
		{:else if tab === 'jwt'}
			<label class="field">
				<span class="label">{tr('JSON Web Token')}</span>
				<textarea
					dir="ltr"
					class="input"
					bind:value={jwt}
					rows="4"
					spellcheck="false"
					placeholder="eyJhbGciOi…"></textarea>
			</label>
			{#if !jwtParts.ok}
				<p class="err" role="alert">
					<Icon name="triangle-exclamation-point" size={16} />
					{tr(jwtParts.error)}
				</p>
			{:else}
				<div class="chips">
					<Chip tone="accent">{String(jwtParts.header.alg ?? tr('no alg'))}</Chip>
					{#if jwtParts.expiresAt}
						<Chip
							tone={jwtParts.expired ? 'danger' : 'local'}
							icon={jwtParts.expired ? 'triangle-exclamation-point' : 'circle-check'}
						>
							{jwtParts.expired ? tr('Expired') : tr('Expires')}
							{relativeTime(jwtParts.expiresAt)}
						</Chip>
					{:else}
						<Chip>{tr('No expiry')}</Chip>
					{/if}
				</div>
				<div class="split">
					{@render output(uiLabel('Header'), JSON.stringify(jwtParts.header, null, 2))}
					{@render output(uiLabel('Payload'), JSON.stringify(jwtParts.payload, null, 2))}
				</div>
				<dl class="kv">
					{#each ['iat', 'nbf', 'exp'] as k (k)}
						{@const d = claim(jwtParts.payload[k])}
						{#if d}
							<dt>{k === 'iat' ? tr('Issued') : k === 'nbf' ? tr('Not before') : tr('Expires')}</dt>
							<dd>
								{d.toLocaleString(language.current)} <span class="muted">({relativeTime(d)})</span>
							</dd>
						{/if}
					{/each}
				</dl>
				<div class="field">
					<span class="label">{tr('Verify signature (HS256/384/512)')}</span>
					<div class="row nowrap">
						<input
							class="input mono"
							type="password"
							bind:value={secret}
							placeholder={tr('Shared secret')}
							autocomplete="off"
							aria-label={tr('Shared secret')}
						/>
						<Button icon="badge-check" onclick={verify} disabled={!secret}>{tr('Verify')}</Button>
					</div>
					<p aria-live="polite" class="verify">
						{#if verifyError}<span class="err-text">{tr(verifyError)}</span>
						{:else if verified === true}<Chip tone="local" icon="circle-check">
								{tr('Signature valid')}
							</Chip>
						{:else if verified === false}<Chip tone="danger" icon="triangle-exclamation-point">
								{tr('Signature does not match')}
							</Chip>{/if}
					</p>
				</div>
				<p class="muted small">
					<Icon name="shield-check" size={14} />
					{tr(
						'Decoding and verifying happen on this device. Still, treat production secrets with care everywhere.'
					)}
				</p>
			{/if}
		{:else if tab === 'hash'}
			<label class="field">
				<span class="label">{tr('Text')}</span>
				<textarea dir="ltr" class="input" bind:value={hashIn} rows="4" spellcheck="false"
				></textarea>
			</label>
			<label class="check">
				<input type="checkbox" bind:checked={hashUpper} />
				{tr('Uppercase')}
			</label>
			{#if hashError}
				<p class="err" role="alert">
					<Icon name="triangle-exclamation-point" size={16} />
					{tr(hashError)}
				</p>
			{:else}
				<div class="hashes">
					{#each ALGOS as a (a)}
						{@const h = hashes[a]}
						{@const v = h && hashUpper ? h.toUpperCase() : h}
						<div class="hash">
							<span class="mono algo">{a.toUpperCase().replace('SHA', 'SHA-')}</span>
							<code>
								{#if v}{v}{:else}…<span>{'0'.repeat(LENGTHS[a] - 1)}</span>{/if}
							</code>
							<CopyButton text={v ?? ''} />
						</div>
					{/each}
				</div>
			{/if}
			<p class="muted small">
				{tr('Need a file checksum? Use')}
				<a href={toolHref('security.checksum')}>{tr('the checksum tool')}</a>
				{tr(
					'— it streams files of any size. MD5 and SHA-1 are fine for integrity checks but not for security.'
				)}
			</p>
		{:else if tab === 'time'}
			<label class="field">
				<span class="label">{tr('Timestamp or date')}</span>
				<input
					dir="ltr"
					class="input mono"
					bind:value={timeIn}
					placeholder={tr('{now} — or 2025-03-14 09:30, or 1700000000000', {
						now: Math.floor(now / 1000)
					})}
					spellcheck="false"
				/>
			</label>
			<p class="muted small">
				{tr('Now:')} <code>{Math.floor(now / 1000)}</code> · {new Date(now).toLocaleString(
					language.current
				)}
			</p>
			{#if parsed}
				<dl class="kv">
					<dt>{tr('Unix seconds')}</dt>
					<dd>
						<code>{Math.floor(parsed.getTime() / 1000)}</code>
						<CopyButton text={String(Math.floor(parsed.getTime() / 1000))} />
					</dd>
					<dt>{tr('Unix ms')}</dt>
					<dd><code>{parsed.getTime()}</code> <CopyButton text={String(parsed.getTime())} /></dd>
					<dt>ISO 8601</dt>
					<dd><code>{parsed.toISOString()}</code> <CopyButton text={parsed.toISOString()} /></dd>
					<dt>{tr('Your time')}</dt>
					<dd>
						{parsed.toLocaleString(language.current, { dateStyle: 'full', timeStyle: 'long' })}
						<span class="muted">({zone})</span>
					</dd>
					<dt>UTC</dt>
					<dd>{parsed.toUTCString()}</dd>
					<dt>{tr('Relative')}</dt>
					<dd>{relativeTime(parsed, now)}</dd>
				</dl>
			{:else}
				<p class="err" role="alert">
					<Icon name="triangle-exclamation-point" size={16} />
					{tr("Couldn't read that as a time. Try seconds, milliseconds or an ISO date.")}
				</p>
			{/if}
		{:else}
			<div class="row">
				<Segmented
					label={tr('UUID version')}
					bind:value={uuidVersion}
					options={[
						{ value: 'v7', label: 'v7 · time-sortable' },
						{ value: 'v4', label: 'v4 · random' },
						{ value: 'sample', label: 'Sample IDs' }
					]}
				/>
				<label class="count">
					{tr('How many')}
					<input class="input mono" type="number" min="1" max="1000" bind:value={uuidCount} />
				</label>
			</div>
			{#if uuidVersion === 'sample'}
				<div class="row">
					<label class="count">
						{tr('Length')}
						<input class="input mono" type="number" min="3" max="16" bind:value={length} />
					</label>
					<label class="field">
						<span class="label">{tr('Alphabet')}</span>
						<select class="input" bind:value={alphabet}>
							{#each Object.keys(sampleAlphabets) as key (key)}
								<option>{key}</option>
							{/each}
						</select>
					</label>
				</div>
				<p class="muted small">
					{tr(
						'Sequential labels for sample data only. Each batch restarts with the first symbol of'
					)}
					<code>{sampleAlphabets[alphabet]}</code>{tr('. Not UUIDs or globally unique.')}
				</p>
				{#if samples.ok}
					<CopyButton text={samples.value} label={tr('Copy all')} />
					<pre class="out uuids">{samples.value}</pre>
				{:else}
					<p role="alert" class="err">{tr(samples.error)}</p>
				{/if}
			{:else}
				<div class="row">
					<label class="check">
						<input type="checkbox" bind:checked={uuidUpper} />
						{tr('Uppercase')}
					</label>
					<label class="check">
						<input type="checkbox" bind:checked={uuidHyphens} />
						{tr('Hyphens')}
					</label>
					<span class="grow"></span>
					<Button size="sm" icon="refresh-cw" onclick={generate}>{tr('Regenerate')}</Button>
					<CopyButton text={uuidText.join('\n')} label={tr('Copy all')} />
				</div>
				<pre class="out uuids">{uuidText.join('\n')}</pre>
			{/if}
		{/if}
	</div>
</div>

<style>
	.studio {
		display: flex;
		flex-direction: column;
		gap: var(--s-4);
	}
	.tabs {
		overflow-x: auto;
	}
	.pane {
		padding: var(--s-4);
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-2);
	}
	.row.nowrap {
		flex-wrap: nowrap;
	}
	.grow {
		flex: 1;
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 6px;
		min-width: 0;
	}
	.label {
		font-size: var(--fs-12);
		font-weight: 600;
		color: var(--muted);
	}
	.out {
		margin: 0;
		padding: var(--s-3);
		min-height: 48px;
		max-height: 360px;
		overflow: auto;
		background: var(--bg);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		white-space: pre-wrap;
		word-break: break-all;
		font-size: var(--fs-14);
	}
	.uuids {
		word-break: normal;
		white-space: pre;
	}
	.err {
		display: flex;
		gap: 8px;
		align-items: center;
		color: var(--danger);
		font-size: var(--fs-14);
	}
	.err :global(svg) {
		flex: none;
	}
	.err-text {
		color: var(--danger);
	}
	.check {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		font-size: var(--fs-14);
		min-height: 44px;
	}
	.check input {
		width: 18px;
		height: 18px;
	}
	.note {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		flex-wrap: wrap;
		padding: var(--s-3);
		border: 1px dashed var(--line-strong);
		border-radius: var(--r-input);
	}
	.sub {
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
		padding-top: var(--s-3);
		border-top: 1px solid var(--line);
	}
	.file-btn {
		display: inline-flex;
		align-self: flex-start;
		align-items: center;
		gap: 6px;
		min-height: 40px;
		padding: 0 12px;
		border-radius: var(--r-btn);
		border: 1px solid var(--line);
		background: var(--tile);
		font-size: var(--fs-14);
		font-weight: 550;
		cursor: pointer;
	}
	.file-btn:focus-within {
		outline: 2px solid var(--focus);
		outline-offset: 2px;
	}
	.kv {
		display: grid;
		grid-template-columns: max-content minmax(0, 1fr);
		gap: 8px 16px;
		margin: 0;
		align-items: center;
		font-size: var(--fs-14);
	}
	.kv dt {
		color: var(--muted);
	}
	.kv dt.param {
		font-family: var(--font-mono);
		color: var(--accent);
	}
	.kv dd {
		margin: 0;
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
		word-break: break-all;
	}
	.chips {
		display: flex;
		gap: 8px;
		flex-wrap: wrap;
	}
	.split {
		display: grid;
		gap: var(--s-3);
		grid-template-columns: minmax(0, 1fr);
	}
	@media (min-width: 760px) {
		.split {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		}
	}
	.verify {
		min-height: 28px;
	}
	.hashes {
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
	}
	.hash {
		display: grid;
		grid-template-columns: 7ch minmax(0, 1fr) auto;
		align-items: center;
		gap: var(--s-2);
		padding: var(--s-2) var(--s-3);
		background: var(--bg);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
	}
	.hash code {
		word-break: break-all;
		font-size: var(--fs-12);
	}
	.hash code span {
		visibility: hidden;
	}
	.algo {
		font-size: var(--fs-12);
		color: var(--muted);
	}
	.count {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		font-size: var(--fs-14);
	}
	.count input {
		width: 96px;
	}
	.small {
		font-size: var(--fs-12);
		overflow-wrap: anywhere;
	}
</style>
