<script lang="ts">
	import { phrase, uiLabel, type UiMessage, type TFile } from '@tiffin/core';

	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, onMount, tick, untrack } from 'svelte';

	import {
		qrPng,
		qrSvg,
		qrToCanvas,
		vcardPayload,
		wifiPayload,
		type Ecc
	} from '@tiffin/tools/lib/qr';
	import { readUpi, upiAmount, upiLink, upiProblem } from '@tiffin/tools/lib/upi';
	import { isLoadFailure, loadError } from '#lib/offline.js';
	import { assetUrl } from '#lib/paths.js';
	import { publicUrl } from '#lib/site.js';
	import { download } from '#lib/files.js';
	import { toasts } from '#lib/stores/toasts.svelte.js';
	import Segmented from '#lib/ui/Segmented.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import Icon from '#lib/ui/Icon.svelte';

	let { files = [] }: { files?: TFile[] } = $props();
	let tab = $state<'create' | 'scan'>('create');

	onMount(() => {
		const images = files.filter((f) => f.type.startsWith('image/'));
		if (images.length) {
			tab = 'scan';
			void scanFiles(images.map((f) => new File([f.blob], f.name, { type: f.type })));
		}
	});

	// ── Create ──────────────────────────────────────────────
	type Kind = 'text' | 'wifi' | 'contact' | 'email' | 'upi';
	let kind = $state<Kind>('text');
	let text = $state(publicUrl('/'));
	let ssid = $state('');
	let wifiPass = $state('');
	let security = $state<'WPA' | 'WEP' | 'nopass'>('WPA');
	let hidden = $state(false);
	let contact = $state({ name: '', phone: '', email: '', org: '', url: '' });
	let mailTo = $state('');
	let mailSubject = $state('');
	let mailBody = $state('');
	let upi = $state({ vpa: '', name: '', amount: '', note: '' });
	const upiIdProblem = $derived(upiProblem(upi.vpa));
	const rupees = $derived(upiAmount(upi.amount));

	let ecc = $state<Ecc>('M');
	let size = $state(1024);
	let margin = $state(2);
	let dark = $state('#0e0f12');
	let light = $state('#ffffff');

	let canvas: HTMLCanvasElement | undefined = $state();
	let error = $state<string | null>(null);

	const payload = $derived.by(() => {
		switch (kind) {
			case 'wifi':
				return ssid ? wifiPayload(ssid, wifiPass, security, hidden) : '';
			case 'contact':
				return contact.name || contact.phone || contact.email ? vcardPayload(contact) : '';
			case 'email': {
				if (!mailTo) return '';
				// mailto: wants %20 for spaces, so build the query by hand.
				const qs = [
					mailSubject && `subject=${encodeURIComponent(mailSubject)}`,
					mailBody && `body=${encodeURIComponent(mailBody)}`
				]
					.filter(Boolean)
					.join('&');
				return `mailto:${mailTo}${qs ? `?${qs}` : ''}`;
			}
			case 'upi':
				return upi.vpa.trim() && !upiIdProblem && upi.name.trim() && rupees !== null
					? upiLink({ ...upi, amount: rupees })
					: '';
			default:
				return text;
		}
	});
	const opts = $derived({ ecc, margin, dark, light, width: size });

	function luminance(hex: string): number {
		const n = parseInt(hex.slice(1), 16);
		const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
			const s = c / 255;
			return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
		});
		return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
	}
	const contrast = $derived.by(() => {
		const a = luminance(dark);
		const b = luminance(light);
		return { ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), inverted: a > b };
	});

	$effect(() => {
		const p = payload;
		const o = opts;
		if (!canvas) return;
		if (!p) {
			error = null;
			canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
			return;
		}
		qrToCanvas(canvas, p, { ...o, width: 480 })
			.then(() => (error = null))
			.catch(
				(e: Error) =>
					(error = /too big/i.test(e.message)
						? 'Too much data for one QR code — shorten the text or lower the error correction.'
						: e.message)
			);
	});

	const fileBase = $derived(
		kind === 'wifi'
			? `wifi-${ssid || 'network'}`
			: kind === 'contact'
				? `contact-${contact.name || 'card'}`
				: kind === 'upi'
					? `upi-${upi.name.trim()}`
					: 'qr-code'
	);

	async function savePng() {
		const blob = await qrPng(payload, opts);
		download({ name: `${fileBase}.png`, type: 'image/png', blob });
	}

	async function saveSvg() {
		const svg = await qrSvg(payload, opts);
		download({
			name: `${fileBase}.svg`,
			type: 'image/svg+xml',
			blob: new Blob([svg], { type: 'image/svg+xml' })
		});
	}

	async function copyImage() {
		try {
			const blob = await qrPng(payload, opts);
			await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
			toasts.show({
				kind: 'success',
				title: 'QR code copied',
				body: 'Paste it into a document or chat.'
			});
		} catch {
			toasts.show({
				kind: 'error',
				title: "Couldn't copy the image",
				body: 'Your browser blocked it — download the PNG instead.'
			});
		}
	}

	// ── Scan ────────────────────────────────────────────────
	type Found = { format: string; value: string; source: string };
	let found = $state<Found[]>([]);
	let scanning = $state(false);
	let scanError = $state<UiMessage | null>(null);
	let video: HTMLVideoElement | undefined = $state();
	let stream: MediaStream | null = null;
	/** Goes up with every start and stop: a camera that opens later than that is turned off again. */
	let asked = 0;
	let camera = $state(false);
	let loop: ReturnType<typeof setTimeout> | undefined;

	async function scanFiles(files: File[]) {
		scanError = null;
		scanning = true;
		const { scanImage } = await import('@tiffin/tools/lib/qr');
		const next: Found[] = [];
		for (const f of files) {
			try {
				const bitmap = await createImageBitmap(f);
				const r = await scanImage(bitmap, assetUrl);
				bitmap.close();
				if (!r.length)
					scanError = phrase(
						'No QR code or barcode found in “{name}”. Try a sharper, closer photo.',
						{ name: f.name }
					);
				next.push(...r.map((x) => ({ ...x, source: f.name })));
			} catch (e) {
				scanError = isLoadFailure(String(e))
					? loadError(e)
					: phrase("Couldn't read “{name}” as an image.", { name: f.name });
			}
		}
		found = [...next, ...found];
		scanning = false;
	}

	async function startCamera() {
		stopCamera();
		scanError = null;
		const mine = asked;
		let opened: MediaStream;
		try {
			opened = await navigator.mediaDevices.getUserMedia({
				video: { facingMode: 'environment' },
				audio: false
			});
		} catch {
			if (mine === asked) scanError = 'Camera permission was denied or no camera is available.';
			return;
		}
		// The permission prompt can outlive this page, or the Scan tab.
		if (mine !== asked) return opened.getTracks().forEach((t) => t.stop());
		stream = opened;
		camera = true;
		await tick();
		if (!video) return;
		video.srcObject = stream;
		await video.play().catch(() => {});
		const { scanImage } = await import('@tiffin/tools/lib/qr');
		const step = async () => {
			if (!camera || !video) return;
			if (video.readyState >= 2) {
				const r = await scanImage(video, assetUrl).catch((e: unknown) => {
					// A frame it can't read is normal, but without its code it would never find anything.
					if (isLoadFailure(String(e))) {
						stopCamera();
						scanError = loadError(e);
					}
					return [];
				});
				if (r.length) {
					found = [...r.map((x) => ({ ...x, source: 'Camera' })), ...found];
					stopCamera();
					navigator.vibrate?.(30);
					return;
				}
			}
			if (camera) loop = setTimeout(() => void step(), 250);
		};
		void step();
	}

	function stopCamera() {
		asked++;
		camera = false;
		clearTimeout(loop);
		stream?.getTracks().forEach((t) => t.stop());
		stream = null;
	}

	$effect(() => {
		if (tab === 'create') untrack(stopCamera);
	});
	onDestroy(stopCamera);

	const isLink = (v: string) => /^https?:\/\//i.test(v);
	function wifiInfo(v: string): { ssid: string; password: string } | null {
		if (!v.startsWith('WIFI:')) return null;
		const field = (k: string) =>
			v.match(new RegExp(`(?:^WIFI:|;)${k}:((?:\\\\.|[^;])*)`))?.[1]?.replace(/\\(.)/g, '$1') ?? '';
		return { ssid: field('S'), password: field('P') };
	}
</script>

<div class="studio">
	<Segmented
		label={tr('Mode')}
		bind:value={tab}
		options={[
			{ value: 'create', label: 'Create', icon: 'qr-code' },
			{ value: 'scan', label: 'Scan', icon: 'scan-text' }
		]}
	/>

	{#if tab === 'create'}
		<div class="grid">
			<div class="card pane">
				<Segmented
					label={tr('Content')}
					size="sm"
					bind:value={kind}
					options={[
						{ value: 'text', label: 'Link / text' },
						{ value: 'wifi', label: 'Wi-Fi' },
						{ value: 'contact', label: 'Contact' },
						{ value: 'email', label: 'Email' },
						{ value: 'upi', label: uiLabel('UPI payment') }
					]}
				/>
				{#if kind === 'text'}
					<label class="field">
						<span class="label">{tr('Link or text')}</span><textarea
							dir="auto"
							class="input"
							rows="3"
							bind:value={text}></textarea>
					</label>
				{:else if kind === 'wifi'}
					<label class="field">
						<span class="label">{tr('Network name (SSID)')}</span><input
							class="input"
							bind:value={ssid}
							autocomplete="off"
						/>
					</label>
					<label class="field">
						<span class="label">{tr('Security')}</span>
						<select class="input" bind:value={security}>
							<option value="WPA">WPA / WPA2 / WPA3</option>
							<option value="WEP">{tr('WEP (old)')}</option>
							<option value="nopass">{tr('None (open network)')}</option>
						</select>
					</label>
					{#if security !== 'nopass'}<label class="field">
							<span class="label">{tr('Password')}</span><input
								dir="ltr"
								class="input mono"
								bind:value={wifiPass}
								autocomplete="off"
							/>
						</label>{/if}
					<label class="check">
						<input type="checkbox" bind:checked={hidden} />
						{tr('Hidden network')}
					</label>
					<p class="muted small">
						{tr('Guests scan it with their phone camera to join — no typing.')}
					</p>
				{:else if kind === 'contact'}
					<label class="field">
						<span class="label">{tr('Full name')}</span><input
							class="input"
							bind:value={contact.name}
							autocomplete="off"
						/>
					</label>
					<div class="two">
						<label class="field">
							<span class="label">{tr('Phone')}</span><input
								class="input"
								type="tel"
								bind:value={contact.phone}
								autocomplete="off"
							/>
						</label>
						<label class="field">
							<span class="label">{tr('Email')}</span><input
								class="input"
								type="email"
								bind:value={contact.email}
								autocomplete="off"
							/>
						</label>
					</div>
					<div class="two">
						<label class="field">
							<span class="label">{tr('Company')}</span><input
								class="input"
								bind:value={contact.org}
								autocomplete="off"
							/>
						</label>
						<label class="field">
							<span class="label">{tr('Website')}</span><input
								class="input"
								type="url"
								bind:value={contact.url}
								autocomplete="off"
							/>
						</label>
					</div>
				{:else if kind === 'upi'}
					<label class="field">
						<span class="label">{tr('UPI ID to pay')}</span><input
							dir="ltr"
							class="input"
							bind:value={upi.vpa}
							placeholder="yourname@okbank"
							autocomplete="off"
							autocapitalize="off"
							spellcheck="false"
							aria-invalid={upiIdProblem ? true : undefined}
							aria-describedby={upiIdProblem ? 'upi-id-problem' : undefined}
						/>
					</label>
					{#if upiIdProblem}
						<p class="err" id="upi-id-problem" role="alert">{tr(upiIdProblem)}</p>
					{/if}
					<label class="field">
						<span class="label">{tr('Payee name')}</span><input
							class="input"
							bind:value={upi.name}
							maxlength="99"
							autocomplete="off"
						/>
					</label>
					<div class="two level">
						<label class="field">
							<span class="label">{tr('Amount in ₹ (optional)')}</span><input
								dir="ltr"
								class="input"
								inputmode="decimal"
								bind:value={upi.amount}
								autocomplete="off"
								aria-invalid={rupees === null ? true : undefined}
								aria-describedby={rupees === null ? 'upi-amount-problem' : undefined}
							/>
						</label>
						<label class="field">
							<span class="label">{tr('Note (optional)')}</span><input
								class="input"
								bind:value={upi.note}
								maxlength="50"
								autocomplete="off"
							/>
						</label>
					</div>
					{#if rupees === null}
						<p class="err" id="upi-amount-problem" role="alert">
							{tr('Enter an amount such as 250 or 99.50, up to ₹99,99,999.99.')}
						</p>
					{/if}
					<p class="muted small">
						{tr('Leave the amount empty to let the person paying type it.')}
					</p>
					<p class="remind">
						<Icon name="badge-check" size={18} />
						<span>
							{tr(
								'Before you print or share it, scan the code with a payment app and check the payee name it shows. That name comes from the bank. We only check that the ID is written correctly, not whose it is.'
							)}
						</span>
					</p>
				{:else}
					<label class="field">
						<span class="label">{tr('Recipient')}</span><input
							class="input"
							type="email"
							bind:value={mailTo}
							autocomplete="off"
						/>
					</label>
					<label class="field">
						<span class="label">{tr('Subject')}</span><input
							class="input"
							bind:value={mailSubject}
						/>
					</label>
					<label class="field">
						<span class="label">{tr('Message')}</span><textarea
							dir="auto"
							class="input"
							rows="3"
							bind:value={mailBody}></textarea>
					</label>
				{/if}

				<details class="style">
					<summary>{tr('Style & size')}</summary>
					<div class="two">
						<label class="field">
							<span class="label">{tr('Foreground')}</span><input type="color" bind:value={dark} />
						</label>
						<label class="field">
							<span class="label">{tr('Background')}</span><input type="color" bind:value={light} />
						</label>
					</div>
					<label class="field">
						<span class="label">{tr('Error correction')}</span>
						<select class="input" bind:value={ecc}>
							<option value="L">{tr('Low (7%) — smallest code')}</option>
							<option value="M">{tr('Medium (15%) — recommended')}</option>
							<option value="Q">{tr('Quartile (25%)')}</option>
							<option value="H">{tr('High (30%) — survives logos and damage')}</option>
						</select>
					</label>
					<label class="field">
						<span class="label">
							{tr('Export size')} <span class="mono"><bdi dir="ltr">{size}px</bdi></span>
						</span><input type="range" min="256" max="2048" step="64" bind:value={size} />
					</label>
					<label class="field">
						<span class="label">
							{tr('Quiet zone')} <span class="mono">{margin}</span>
						</span><input type="range" min="0" max="8" bind:value={margin} />
					</label>
				</details>
			</div>

			<div class="card pane preview">
				<div class="qr" class:empty={!payload}>
					<canvas bind:this={canvas} aria-hidden="true"></canvas>
					<span class="visually-hidden">
						{payload ? tr('QR code for: {payload}', { payload }) : tr('Empty QR code preview')}
					</span>
					{#if !payload}<p class="muted">{tr('Fill in the details to see your code.')}</p>{/if}
				</div>
				{#if error}<p class="err" role="alert">
						<Icon name="triangle-exclamation-point" size={16} />
						{tr(error)}
					</p>{/if}
				{#if contrast.inverted}
					<p class="warn">
						<Icon name="triangle-exclamation-point" size={16} />
						{tr("Light-on-dark codes don't scan on many phones. Keep the foreground darker.")}
					</p>
				{:else if contrast.ratio < 4}
					<p class="warn">
						<Icon name="triangle-exclamation-point" size={16} />
						{tr('Low contrast ({ratio}:1) — some scanners will struggle.', {
							ratio: contrast.ratio.toFixed(1)
						})}
					</p>
				{/if}
				<div class="actions">
					<Button
						variant="primary"
						icon="download"
						onclick={savePng}
						disabled={!payload || !!error}
					>
						PNG
					</Button>
					<Button icon="download" onclick={saveSvg} disabled={!payload || !!error}>SVG</Button>
					<Button variant="ghost" icon="copy" onclick={copyImage} disabled={!payload || !!error}>
						{tr('Copy image')}
					</Button>
				</div>
				<p class="muted small">{tr("Static code — it never expires and doesn't track scans.")}</p>
			</div>
		</div>
	{:else}
		<div class="grid">
			<div class="card pane">
				<DropZone
					onfiles={(f: File[]) => void scanFiles(f)}
					accept={['image/*']}
					variant={found.length ? 'compact' : 'hero'}
					title={tr('Add a picture')}
					hint={tr('QR, Data Matrix, Aztec, PDF417 and common barcodes')}
					paste
				>
					{#snippet alternate()}
						{@const size = found.length ? 'md' : 'lg'}
						<Button
							{size}
							icon={camera ? 'square' : 'scan-text'}
							onclick={camera ? stopCamera : startCamera}
						>
							{camera ? tr('Stop camera') : tr('Use camera')}
						</Button>
					{/snippet}
				</DropZone>
				{#if camera}
					<video bind:this={video} class="cam" playsinline muted></video>
				{/if}
				{#if scanning}<p class="muted">{tr('Scanning…')}</p>{/if}
				{#if scanError}<p class="err" role="alert">
						<Icon name="triangle-exclamation-point" size={16} />
						{tr(scanError)}
					</p>{/if}
			</div>
			<div class="card pane">
				<h2 class="h">{tr('Results')}</h2>
				{#if !found.length}
					<p class="muted">
						{tr('Decoded codes appear here. Images are read on this device only.')}
					</p>
				{:else}
					<ul class="found">
						{#each found as f, i (i)}
							{@const wifi = wifiInfo(f.value)}
							{@const pay = readUpi(f.value)}
							<li>
								<div class="meta">
									<span class="mono small muted">{f.format} · {f.source}</span>
								</div>
								{#if wifi}
									<p>
										Wi-Fi <strong>{wifi.ssid}</strong>{#if wifi.password}
											{tr('· password')} <code>{wifi.password}</code>{/if}
									</p>
								{:else if pay}
									<dl class="pay">
										<dt>{tr('UPI ID to pay')}</dt>
										<dd><bdi dir="ltr" class="mono">{pay.vpa}</bdi></dd>
										{#if pay.name}
											<dt>{tr('Payee name')}</dt>
											<dd><bdi>{pay.name}</bdi></dd>
										{/if}
										{#if pay.amount}
											<dt>{tr('Amount')}</dt>
											<dd>₹{pay.amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</dd>
										{:else if pay.asks}
											<dt>{tr('Amount')}</dt>
											<dd><bdi>{pay.asks}</bdi></dd>
										{/if}
										{#if pay.note}
											<dt>{tr('Payment note')}</dt>
											<dd>{pay.note}</dd>
										{/if}
									</dl>
									<p class="remind">
										<Icon name="triangle-exclamation-point" size={18} />
										<span>
											{tr(
												'Anyone can write any name in a code. Before you pay, check the payee name your payment app shows.'
											)}
										</span>
									</p>
								{:else}
									<p class="val">{f.value}</p>
								{/if}
								<div class="actions">
									<CopyButton
										text={wifi?.password || pay?.vpa || f.value}
										label={wifi?.password
											? tr('Copy password')
											: pay
												? tr('Copy UPI ID')
												: tr('Copy')}
									/>
									{#if pay}
										<CopyButton text={f.value} label={tr('Copy link')} variant="ghost" />
									{/if}
									{#if isLink(f.value)}<Button
											size="sm"
											variant="ghost"
											iconRight="external-link"
											href={f.value}
											target="_blank"
											rel="noopener noreferrer"
										>
											{tr('Open link')}
										</Button>{/if}
								</div>
							</li>
						{/each}
					</ul>
				{/if}
			</div>
		</div>
	{/if}
</div>

<style>
	.studio {
		display: flex;
		flex-direction: column;
		gap: var(--s-4);
	}
	.grid {
		display: grid;
		gap: var(--s-4);
		grid-template-columns: minmax(0, 1fr);
	}
	@media (min-width: 860px) {
		.grid {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		}
	}
	.pane {
		padding: var(--s-4);
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
		min-width: 0;
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 6px;
		min-width: 0;
	}
	.label {
		display: flex;
		justify-content: space-between;
		font-size: var(--fs-12);
		font-weight: 600;
		color: var(--muted);
	}
	.two {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		gap: var(--s-3);
	}
	/* Boxes stay in line when one label needs two lines. */
	.level {
		align-items: end;
	}
	.check {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-height: 44px;
		font-size: var(--fs-14);
	}
	.check input {
		width: 18px;
		height: 18px;
	}
	input[type='color'] {
		width: 100%;
		height: 44px;
		border: 1px solid var(--line-strong);
		border-radius: var(--r-input);
		background: var(--surface);
		padding: 4px;
	}
	.style {
		border-top: 1px solid var(--line);
		padding-top: var(--s-3);
	}
	.style summary {
		cursor: pointer;
		font-weight: 600;
		min-height: 32px;
	}
	.style[open] {
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
	}
	.preview {
		align-items: center;
	}
	.qr {
		position: relative;
		width: min(100%, 320px);
		aspect-ratio: 1;
		border-radius: var(--r-tile);
		overflow: hidden;
		background: var(--tile);
		display: grid;
		place-items: center;
	}
	.qr canvas {
		width: 100% !important;
		height: 100% !important;
	}
	.qr.empty canvas {
		opacity: 0;
	}
	.qr.empty p {
		position: absolute;
		padding: var(--s-4);
		text-align: center;
	}
	.actions {
		display: flex;
		gap: var(--s-2);
		flex-wrap: wrap;
	}
	.err {
		display: flex;
		gap: 8px;
		color: var(--danger);
		font-size: var(--fs-14);
	}
	.warn {
		display: flex;
		gap: 8px;
		color: var(--warning);
		font-size: var(--fs-14);
	}
	.small {
		font-size: var(--fs-12);
	}
	.remind {
		display: flex;
		gap: 8px;
		padding: var(--s-3);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		background: var(--tile);
		font-size: var(--fs-14);
	}
	.remind :global(svg) {
		flex: none;
	}
	.pay {
		margin: 0;
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		gap: var(--s-1) var(--s-3);
		font-size: var(--fs-14);
		overflow-wrap: anywhere;
	}
	.pay dt {
		color: var(--muted);
	}
	.pay dd {
		margin: 0;
	}
	.cam {
		width: 100%;
		border-radius: var(--r-tile);
		background: #000;
		aspect-ratio: 4 / 3;
		object-fit: cover;
	}
	.h {
		font-size: var(--fs-16);
	}
	.found {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
	}
	.found li {
		padding: var(--s-3);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		background: var(--bg);
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
	}
	.val {
		word-break: break-all;
		font-family: var(--font-mono);
		font-size: var(--fs-14);
	}
	@media (pointer: coarse) {
		.style summary {
			min-height: 44px;
			padding-block: 10px;
		}
	}
</style>
