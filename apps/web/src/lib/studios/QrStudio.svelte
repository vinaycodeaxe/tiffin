<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';
	import type { TFile } from '@tiffin/core';
	import {
		qrPng,
		qrSvg,
		qrToCanvas,
		vcardPayload,
		wifiPayload,
		type Ecc
	} from '@tiffin/tools/lib/qr';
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
	type Kind = 'text' | 'wifi' | 'contact' | 'email';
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
	let scanError = $state<string | null>(null);
	let video: HTMLVideoElement | undefined = $state();
	let stream: MediaStream | null = null;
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
					scanError = `No QR code or barcode found in “${f.name}”. Try a sharper, closer photo.`;
				next.push(...r.map((x) => ({ ...x, source: f.name })));
			} catch {
				scanError = `Couldn't read “${f.name}” as an image.`;
			}
		}
		found = [...next, ...found];
		scanning = false;
	}

	async function startCamera() {
		scanError = null;
		try {
			stream = await navigator.mediaDevices.getUserMedia({
				video: { facingMode: 'environment' },
				audio: false
			});
		} catch {
			scanError = 'Camera permission was denied or no camera is available.';
			return;
		}
		camera = true;
		await tick();
		if (!video) return;
		video.srcObject = stream;
		await video.play().catch(() => {});
		const { scanImage } = await import('@tiffin/tools/lib/qr');
		const step = async () => {
			if (!camera || !video) return;
			if (video.readyState >= 2) {
				const r = await scanImage(video, assetUrl).catch(() => []);
				if (r.length) {
					found = [...r.map((x) => ({ ...x, source: 'Camera' })), ...found];
					stopCamera();
					navigator.vibrate?.(30);
					return;
				}
			}
			loop = setTimeout(() => void step(), 250);
		};
		void step();
	}

	function stopCamera() {
		camera = false;
		clearTimeout(loop);
		stream?.getTracks().forEach((t) => t.stop());
		stream = null;
	}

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
		label="Mode"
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
					label="Content"
					size="sm"
					bind:value={kind}
					options={[
						{ value: 'text', label: 'Link / text' },
						{ value: 'wifi', label: 'Wi-Fi' },
						{ value: 'contact', label: 'Contact' },
						{ value: 'email', label: 'Email' }
					]}
				/>
				{#if kind === 'text'}
					<label class="field">
						<span class="label">Link or text</span><textarea
							class="input"
							rows="3"
							bind:value={text}></textarea>
					</label>
				{:else if kind === 'wifi'}
					<label class="field">
						<span class="label">Network name (SSID)</span><input
							class="input"
							bind:value={ssid}
							autocomplete="off"
						/>
					</label>
					<label class="field">
						<span class="label">Security</span>
						<select class="input" bind:value={security}>
							<option value="WPA">WPA / WPA2 / WPA3</option>
							<option value="WEP">WEP (old)</option>
							<option value="nopass">None (open network)</option>
						</select>
					</label>
					{#if security !== 'nopass'}<label class="field">
							<span class="label">Password</span><input
								class="input mono"
								bind:value={wifiPass}
								autocomplete="off"
							/>
						</label>{/if}
					<label class="check">
						<input type="checkbox" bind:checked={hidden} /> Hidden network
					</label>
					<p class="muted small">Guests scan it with their phone camera to join — no typing.</p>
				{:else if kind === 'contact'}
					<label class="field">
						<span class="label">Name</span><input
							class="input"
							bind:value={contact.name}
							autocomplete="off"
						/>
					</label>
					<div class="two">
						<label class="field">
							<span class="label">Phone</span><input
								class="input"
								type="tel"
								bind:value={contact.phone}
								autocomplete="off"
							/>
						</label>
						<label class="field">
							<span class="label">Email</span><input
								class="input"
								type="email"
								bind:value={contact.email}
								autocomplete="off"
							/>
						</label>
					</div>
					<div class="two">
						<label class="field">
							<span class="label">Company</span><input
								class="input"
								bind:value={contact.org}
								autocomplete="off"
							/>
						</label>
						<label class="field">
							<span class="label">Website</span><input
								class="input"
								type="url"
								bind:value={contact.url}
								autocomplete="off"
							/>
						</label>
					</div>
				{:else}
					<label class="field">
						<span class="label">To</span><input
							class="input"
							type="email"
							bind:value={mailTo}
							autocomplete="off"
						/>
					</label>
					<label class="field">
						<span class="label">Subject</span><input class="input" bind:value={mailSubject} />
					</label>
					<label class="field">
						<span class="label">Message</span><textarea class="input" rows="3" bind:value={mailBody}
						></textarea>
					</label>
				{/if}

				<details class="style">
					<summary>Style &amp; size</summary>
					<div class="two">
						<label class="field">
							<span class="label">Foreground</span><input type="color" bind:value={dark} />
						</label>
						<label class="field">
							<span class="label">Background</span><input type="color" bind:value={light} />
						</label>
					</div>
					<label class="field">
						<span class="label">Error correction</span>
						<select class="input" bind:value={ecc}>
							<option value="L">Low (7%) — smallest code</option>
							<option value="M">Medium (15%) — recommended</option>
							<option value="Q">Quartile (25%)</option>
							<option value="H">High (30%) — survives logos and damage</option>
						</select>
					</label>
					<label class="field">
						<span class="label">Export size <output class="mono">{size}px</output></span><input
							type="range"
							min="256"
							max="2048"
							step="64"
							bind:value={size}
						/>
					</label>
					<label class="field">
						<span class="label">Quiet zone <output class="mono">{margin}</output></span><input
							type="range"
							min="0"
							max="8"
							bind:value={margin}
						/>
					</label>
				</details>
			</div>

			<div class="card pane preview">
				<div class="qr" class:empty={!payload}>
					<canvas bind:this={canvas} aria-hidden="true"></canvas>
					<span class="visually-hidden">
						{payload ? `QR code for: ${payload}` : 'Empty QR code preview'}
					</span>
					{#if !payload}<p class="muted">Fill in the details to see your code.</p>{/if}
				</div>
				{#if error}<p class="err" role="alert">
						<Icon name="triangle-exclamation-point" size={16} />
						{error}
					</p>{/if}
				{#if contrast.inverted}
					<p class="warn">
						<Icon name="triangle-exclamation-point" size={16} /> Light-on-dark codes don't scan on many
						phones. Keep the foreground darker.
					</p>
				{:else if contrast.ratio < 4}
					<p class="warn">
						<Icon name="triangle-exclamation-point" size={16} /> Low contrast ({contrast.ratio.toFixed(
							1
						)}:1) — some scanners will struggle.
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
						Copy image
					</Button>
				</div>
				<p class="muted small">Static code — it never expires and doesn't track scans.</p>
			</div>
		</div>
	{:else}
		<div class="grid">
			<div class="card pane">
				<DropZone
					onfiles={(f: File[]) => void scanFiles(f)}
					accept={['image/*']}
					title="Drop a photo or screenshot of a code"
					hint="QR, Data Matrix, Aztec, PDF417 and common barcodes"
					paste
				/>
				<div class="actions">
					{#if camera}
						<Button icon="square" onclick={stopCamera}>Stop camera</Button>
					{:else}
						<Button icon="scan-text" onclick={startCamera}>Use camera</Button>
					{/if}
				</div>
				{#if camera}
					<video bind:this={video} class="cam" playsinline muted></video>
				{/if}
				{#if scanning}<p class="muted">Scanning…</p>{/if}
				{#if scanError}<p class="err" role="alert">
						<Icon name="triangle-exclamation-point" size={16} />
						{scanError}
					</p>{/if}
			</div>
			<div class="card pane">
				<h2 class="h">Results</h2>
				{#if !found.length}
					<p class="muted">Decoded codes appear here. Images are read on this device only.</p>
				{:else}
					<ul class="found">
						{#each found as f, i (i)}
							{@const wifi = wifiInfo(f.value)}
							<li>
								<div class="meta">
									<span class="mono small muted">{f.format} · {f.source}</span>
								</div>
								{#if wifi}
									<p>
										Wi-Fi <strong>{wifi.ssid}</strong>{#if wifi.password}
											· password <code>{wifi.password}</code>{/if}
									</p>
								{:else}
									<p class="val">{f.value}</p>
								{/if}
								<div class="actions">
									<CopyButton
										text={wifi?.password || f.value}
										label={wifi?.password ? 'Copy password' : 'Copy'}
									/>
									{#if isLink(f.value)}<Button
											size="sm"
											variant="ghost"
											iconRight="external-link"
											href={f.value}
											target="_blank"
											rel="noopener noreferrer"
										>
											Open link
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
		accent-color: var(--primary);
	}
	input[type='color'] {
		width: 100%;
		height: 44px;
		border: 1px solid var(--line-strong);
		border-radius: var(--r-input);
		background: var(--surface);
		padding: 4px;
	}
	input[type='range'] {
		accent-color: var(--primary);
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
