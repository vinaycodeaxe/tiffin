<script lang="ts">
	import { phrase, messageDetail, type UiMessage } from '@tiffin/core';

	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, onMount, tick, untrack } from 'svelte';
	import {
		base32Decode,
		base32Encode,
		codeFor,
		groupCode,
		parseOtpInput,
		secondsLeft,
		timeStep,
		toOtpauth,
		type OtpAccount,
		type OtpAlgorithm
	} from '@tiffin/tools/lib/totp';
	import { isLoadFailure, loadError } from '#lib/offline.js';
	import { assetUrl } from '#lib/paths.js';
	import DropZone from '#lib/ui/DropZone.svelte';
	import Button from '#lib/ui/Button.svelte';
	import ConfirmButton from '#lib/ui/ConfirmButton.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import LoadFailed from '#lib/ui/LoadFailed.svelte';

	const STORE = 'tiffin:totp';

	interface Entry {
		id: string;
		account: OtpAccount;
	}

	let entries = $state.raw<Entry[]>([]);
	let codes = $state.raw<Record<string, string>>({});
	let now = $state(Date.now());
	let remember = $state(false);
	let loaded = false;

	// Add form
	let input = $state('');
	let name = $state('');
	let type = $state<'totp' | 'hotp'>('totp');
	let digits = $state(6);
	let period = $state(30);
	let algorithm = $state<OtpAlgorithm>('SHA-1');
	let error = $state<UiMessage | null>(null);
	let notice = $state<UiMessage | null>(null);

	const newId = () => crypto.randomUUID();
	const title = (a: OtpAccount) => a.issuer || a.label || 'Account';

	let clock: ReturnType<typeof setInterval> | undefined;
	onMount(() => {
		try {
			const saved = JSON.parse(localStorage.getItem(STORE) ?? 'null') as
				(Omit<OtpAccount, 'secret'> & { secret: string })[] | null;
			if (Array.isArray(saved)) {
				entries = saved.map((s) => ({
					id: newId(),
					account: { ...s, secret: base32Decode(s.secret) }
				}));
				remember = true;
			}
		} catch {
			/* unreadable storage: start empty */
		}
		loaded = true;
		clock = setInterval(() => (now = Date.now()), 500);
	});

	onDestroy(() => {
		clearInterval(clock);
		stopCamera();
	});

	/** Erased in another tab: keep the accounts on the screen, but don't store them again. */
	function forgotten(event: StorageEvent) {
		if ((event.key === STORE || event.key === null) && !localStorage.getItem(STORE))
			remember = false;
	}

	// Persist only when the user opted in; turning it off erases the copy.
	$effect(() => {
		const list = entries;
		const on = remember;
		if (!loaded) return;
		if (on)
			localStorage.setItem(
				STORE,
				JSON.stringify(list.map((e) => ({ ...e.account, secret: base32Encode(e.account.secret) })))
			);
		else localStorage.removeItem(STORE);
	});

	// Recompute codes whenever a time step (or an HOTP counter) changes.
	const signature = $derived(
		entries
			.map(
				(e) =>
					`${e.id}:${e.account.type === 'hotp' ? `c${e.account.counter}` : timeStep(now, e.account.period)}`
			)
			.join('|')
	);
	$effect(() => {
		void signature;
		const list = untrack(() => entries);
		let stale = false;
		const t = Date.now();
		void Promise.all(
			list.map(async (e) => [e.id, await codeFor(e.account, t).catch(() => '')] as const)
		).then((pairs) => {
			if (!stale) codes = Object.fromEntries(pairs);
		});
		return () => {
			stale = true;
		};
	});

	function add(text: string, fallbackName = '') {
		error = null;
		notice = null;
		try {
			const { accounts, skipped } = parseOtpInput(text);
			const bare = !/^otpauth/i.test(text.trim());
			const fresh = accounts.map((a) => ({
				id: newId(),
				account: bare
					? {
							...a,
							type,
							digits,
							period,
							algorithm,
							label: fallbackName.trim() || `Account ${entries.length + 1}`
						}
					: { ...a, label: a.label || fallbackName.trim() }
			}));
			entries = [...entries, ...fresh];
			const added = phrase(
				fresh.length === 1 ? 'Added {count} account.' : 'Added {count} accounts.',
				{ count: fresh.length }
			);
			notice = skipped
				? phrase(
						"{added} {skipped} couldn't be imported (MD5 codes aren't supported by browsers).",
						{ added, skipped }
					)
				: added;
			input = '';
			name = '';
		} catch (e) {
			error = messageDetail(e);
		}
	}

	function remove(id: string) {
		entries = entries.filter((e) => e.id !== id);
		if (qrFor === id) qrFor = null;
	}

	function next(id: string) {
		entries = entries.map((e) =>
			e.id === id ? { ...e, account: { ...e.account, counter: e.account.counter + 1 } } : e
		);
	}

	// ── QR to move an account to a phone app ──
	let qrFor = $state<string | null>(null);
	let qrError = $state<UiMessage | null>(null);
	let qrCanvas: HTMLCanvasElement | undefined = $state();
	$effect(() => {
		const id = qrFor;
		const canvas = qrCanvas;
		const e = entries.find((x) => x.id === id);
		if (!e || !canvas) return;
		import('@tiffin/tools/lib/qr')
			.then(({ qrToCanvas }) =>
				qrToCanvas(canvas, toOtpauth(e.account), {
					ecc: 'M',
					margin: 2,
					dark: '#0e0f12',
					light: '#ffffff',
					width: 240
				})
			)
			.catch((e: unknown) => (qrError = loadError(e)));
	});

	// ── Scan a QR code (image or camera) ──
	let scanning = $state(false);
	let camera = $state(false);
	let video: HTMLVideoElement | undefined = $state();
	let stream: MediaStream | null = null;
	/** Goes up with every start and stop: a camera that opens later than that is turned off again. */
	let asked = 0;
	let loop: ReturnType<typeof setTimeout> | undefined;

	async function scanFiles(files: File[]) {
		error = null;
		notice = null;
		scanning = true;
		try {
			const { scanImage } = await import('@tiffin/tools/lib/qr');
			for (const f of files) {
				const bitmap = await createImageBitmap(f).catch(() => null);
				if (!bitmap) {
					error = phrase("Couldn't read “{name}” as an image.", { name: f.name });
					continue;
				}
				const found = await scanImage(bitmap, assetUrl);
				bitmap.close();
				const otp = found.find((x) => /^otpauth/i.test(x.value));
				if (otp) add(otp.value);
				else
					error = found.length
						? 'That QR code isn’t a 2FA setup code.'
						: phrase('No QR code found in “{name}”.', { name: f.name });
			}
		} catch (e) {
			error = loadError(e);
		} finally {
			scanning = false;
		}
	}

	async function startCamera() {
		stopCamera();
		error = null;
		const mine = asked;
		let opened: MediaStream;
		try {
			opened = await navigator.mediaDevices.getUserMedia({
				video: { facingMode: 'environment' },
				audio: false
			});
		} catch {
			if (mine === asked) error = 'Camera permission was denied or no camera is available.';
			return;
		}
		// The permission prompt can outlive this page.
		if (mine !== asked) return opened.getTracks().forEach((t) => t.stop());
		stream = opened;
		camera = true;
		await tick();
		if (!video) return;
		video.srcObject = stream;
		await video.play().catch(() => {});
		const lib = await import('@tiffin/tools/lib/qr').catch(scannerFailed);
		if (!lib) return;
		const step = async () => {
			if (!camera || !video) return;
			if (video.readyState >= 2) {
				const found = (await lib.scanImage(video, assetUrl).catch(scannerFailed)) ?? [];
				const otp = found.find((x) => /^otpauth/i.test(x.value));
				if (otp) {
					stopCamera();
					add(otp.value);
					return;
				}
			}
			if (camera) loop = setTimeout(() => void step(), 250);
		};
		void step();
	}

	/** A frame the camera scan can't read is normal, but without its code it would never find anything. */
	function scannerFailed(e: unknown): undefined {
		if (!isLoadFailure(String(e))) return;
		stopCamera();
		error = loadError(e);
	}

	function stopCamera() {
		asked++;
		camera = false;
		clearTimeout(loop);
		stream?.getTracks().forEach((t) => t.stop());
		stream = null;
	}

	const deviceTime = $derived(new Date(now).toLocaleTimeString(language.intl));
</script>

<svelte:window onstorage={forgotten} />

<div class="studio">
	<section class="card pane" aria-labelledby="totp-add-h">
		<h2 id="totp-add-h" class="h">{tr('Add an account')}</h2>
		<form
			class="add"
			onsubmit={(e) => {
				e.preventDefault();
				add(input, name);
			}}
		>
			<label class="field">
				<span class="label">{tr('Secret key or otpauth:// link')}</span>
				<input
					dir="ltr"
					class="input mono"
					bind:value={input}
					autocomplete="off"
					autocapitalize="off"
					spellcheck="false"
					placeholder="JBSW Y3DP EHPK 3PXP"
				/>
			</label>
			<label class="field">
				<span class="label">{tr('Name (optional)')}</span>
				<input
					class="input"
					bind:value={name}
					autocomplete="off"
					placeholder={tr('e.g. Work email')}
				/>
			</label>
			<details class="adv">
				<summary>{tr('Settings for a bare secret key')}</summary>
				<div class="grid4">
					<label class="field">
						<span class="sub">{tr('Type')}</span>
						<select class="input" bind:value={type}>
							<option value="totp">{tr('Time-based (TOTP)')}</option>
							<option value="hotp">{tr('Counter (HOTP)')}</option>
						</select>
					</label>
					<label class="field">
						<span class="sub">{tr('Digits')}</span>
						<select class="input" bind:value={digits}>
							<option value={6}>6</option>
							<option value={7}>7</option>
							<option value={8}>8</option>
						</select>
					</label>
					<label class="field">
						<span class="sub">{tr('Period')}</span>
						<select class="input" bind:value={period}>
							<option value={30}>30 s</option>
							<option value={60}>60 s</option>
						</select>
					</label>
					<label class="field">
						<span class="sub">{tr('Algorithm')}</span>
						<select class="input" bind:value={algorithm}>
							<option value="SHA-1">SHA-1</option>
							<option value="SHA-256">SHA-256</option>
							<option value="SHA-512">SHA-512</option>
						</select>
					</label>
				</div>
				<p class="muted small">{tr('Links and QR codes carry their own settings.')}</p>
			</details>
			<div class="actions">
				<Button type="submit" variant="primary" icon="plus" disabled={!input.trim()}>
					{tr('Add')}
				</Button>
			</div>
		</form>

		<div class="scan">
			<DropZone
				onfiles={(f: File[]) => void scanFiles(f)}
				accept={['image/*']}
				title={tr('Or add a screenshot of the QR code')}
				hint={tr('Setup QR codes and Google Authenticator exports')}
				paste
			/>
			<div class="actions">
				{#if camera}
					<Button icon="square" onclick={stopCamera}>{tr('Stop camera')}</Button>
				{:else}
					<Button icon="camera" onclick={startCamera}>{tr('Scan with camera')}</Button>
				{/if}
			</div>
			{#if camera}<video bind:this={video} class="cam" playsinline muted></video>{/if}
			{#if scanning}<p class="muted">{tr('Reading the code…')}</p>{/if}
		</div>
		<div aria-live="polite">
			{#if error}<p class="err">
					<Icon name="triangle-exclamation-point" size={16} />
					{tr(error)}
				</p>{/if}
			{#if notice}<p class="ok"><Icon name="circle-check" size={16} /> {tr(notice)}</p>{/if}
		</div>
	</section>

	<section class="card pane" aria-labelledby="totp-list-h">
		<div class="row">
			<h2 id="totp-list-h" class="h">{tr('Codes')}</h2>
			<span class="muted small mono" title={tr('Codes depend on this clock being right')}>
				{tr('Device time {deviceTime}', { deviceTime })}
			</span>
		</div>
		{#if !entries.length}
			<p class="muted">
				{tr(
					'Your codes appear here. Keys stay in this tab — nothing is sent or saved unless you choose to remember them below.'
				)}
			</p>
		{:else}
			<ul class="accounts">
				{#each entries as e (e.id)}
					{@const a = e.account}
					{@const left = secondsLeft(now, a.period)}
					<li>
						<div class="who">
							<strong><bdi>{title(a)}</bdi></strong>
							{#if a.issuer && a.label}<span class="muted small"><bdi>{a.label}</bdi></span>{/if}
						</div>
						<div class="code-row">
							<output
								class="code mono"
								data-testid="otp-code"
								aria-label={tr('Code for {value}', { value: title(a) })}
							>
								{codes[e.id] ? groupCode(codes[e.id]!) : '•••'}
							</output>
							{#if a.type === 'totp'}
								<span class="left" class:soon={left <= 5}>
									<span class="bar" aria-hidden="true">
										<span style:width="{(left / a.period) * 100}%"></span>
									</span>
									<span class="mono small"><bdi dir="ltr">{left} s</bdi></span>
								</span>
							{/if}
						</div>
						<div class="actions">
							<CopyButton text={codes[e.id] ?? ''} label={tr('Copy code')} />
							{#if a.type === 'hotp'}
								<Button size="sm" icon="refresh-cw" onclick={() => next(e.id)}>
									{tr('Next code')}
								</Button>
							{/if}
							<Button
								size="sm"
								variant="ghost"
								icon="qr-code"
								aria-expanded={qrFor === e.id}
								onclick={() => (qrFor = qrFor === e.id ? null : e.id)}
							>
								{qrFor === e.id ? tr('Hide QR') : tr('Show QR')}
							</Button>
							<ConfirmButton
								size="sm"
								icon="trash"
								aria-label={tr('Remove {value}', { value: title(a) })}
								confirm={tr('Delete for good')}
								onconfirm={() => remove(e.id)}
							/>
						</div>
						{#if qrFor === e.id && qrError}
							<LoadFailed bind:error={qrError} />
						{:else if qrFor === e.id}
							<div class="qr">
								<canvas bind:this={qrCanvas} width="240" height="240" aria-hidden="true"></canvas>
								<p class="muted small">
									{tr(
										"Scan with your phone's authenticator to move this account. The code contains the secret key — don't share it."
									)}
								</p>
							</div>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
		<label class="check remember">
			<input type="checkbox" bind:checked={remember} />
			<span>{tr('Remember these accounts on this device')}</span>
		</label>
		<p class="warn small" class:on={remember}>
			<Icon name="triangle-exclamation-point" size={14} />
			{tr(
				'Saved keys are stored unencrypted in this browser. Anyone who can use this browser profile could copy them. For important accounts, keep a dedicated authenticator app or password manager.'
			)}
		</p>
	</section>
</div>

<style>
	.studio {
		display: grid;
		gap: var(--s-4);
		grid-template-columns: minmax(0, 1fr);
	}
	@media (min-width: 900px) {
		.studio {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
			align-items: start;
		}
	}
	.pane {
		padding: var(--s-5);
		display: flex;
		flex-direction: column;
		gap: var(--s-4);
		min-width: 0;
	}
	.h {
		font-size: var(--fs-16);
	}
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-3);
		flex-wrap: wrap;
	}
	.add {
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 6px;
		min-width: 0;
	}
	.label {
		font-size: var(--fs-14);
		font-weight: 600;
	}
	.sub {
		font-size: var(--fs-12);
		color: var(--muted);
		font-weight: 600;
	}
	.adv summary {
		cursor: pointer;
		font-size: var(--fs-14);
		font-weight: 600;
		min-height: 32px;
	}
	.grid4 {
		display: grid;
		gap: var(--s-2);
		grid-template-columns: repeat(auto-fill, minmax(130px, 1fr));
		margin-top: var(--s-2);
	}
	.actions {
		display: flex;
		gap: var(--s-2);
		flex-wrap: wrap;
	}
	.scan {
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
		border-top: 1px solid var(--line);
		padding-top: var(--s-4);
	}
	.cam {
		width: 100%;
		border-radius: var(--r-tile);
		background: #000;
		aspect-ratio: 4 / 3;
		object-fit: cover;
	}
	.accounts {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
	}
	.accounts li {
		padding: var(--s-4);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		background: var(--bg);
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
	}
	.who {
		display: flex;
		flex-direction: column;
	}
	.code-row {
		display: flex;
		align-items: center;
		gap: var(--s-4);
		flex-wrap: wrap;
	}
	.code {
		font-size: clamp(1.75rem, 5vw, 2.25rem);
		font-weight: 700;
		letter-spacing: 0.06em;
		color: var(--accent);
	}
	.left {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		color: var(--muted);
	}
	.left.soon {
		color: var(--warning);
	}
	.bar {
		display: inline-block;
		width: 64px;
		height: 6px;
		border-radius: 999px;
		background: var(--tile);
		overflow: hidden;
	}
	.bar > span {
		display: block;
		height: 100%;
		background: currentColor;
		transition: width 400ms linear;
	}
	.qr {
		display: flex;
		gap: var(--s-3);
		align-items: center;
		flex-wrap: wrap;
	}
	.qr canvas {
		width: 160px;
		height: 160px;
		border-radius: var(--r-input);
	}
	.qr p {
		flex: 1;
		min-width: 180px;
	}
	.check {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-height: 44px;
		font-size: var(--fs-14);
		font-weight: 600;
	}
	.check input {
		width: 18px;
		height: 18px;
	}
	.warn {
		display: flex;
		gap: 6px;
		align-items: flex-start;
		color: var(--muted);
	}
	.warn.on {
		color: var(--warning);
	}
	.err {
		display: flex;
		gap: 8px;
		color: var(--danger);
		font-size: var(--fs-14);
	}
	.ok {
		display: flex;
		gap: 8px;
		color: var(--success);
		font-size: var(--fs-14);
	}
	.small {
		font-size: var(--fs-12);
	}
	/* Touch screens: 44 px targets. Last, so it wins over the heights above. */
	@media (pointer: coarse) {
		.adv summary {
			min-height: 44px;
			line-height: 44px;
		}
	}
</style>
