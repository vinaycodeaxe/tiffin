<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { formatBytes } from '@tiffin/core';
	import {
		cachedBytes,
		downloadPack,
		enginePacks,
		MODEL_PACKS,
		packBytes,
		packTransfer,
		packUnavailable,
		removePack,
		type Pack
	} from '#lib/packs.js';
	import { getDevice } from '#lib/engine/executor.js';
	import { link } from '#lib/paths.js';
	import { pageTitle, publicUrl } from '#lib/site.js';
	import { install } from '#lib/stores/install.svelte.js';
	import { prefs, type Theme } from '#lib/stores/prefs.svelte.js';
	import { shelf } from '#lib/stores/shelf.svelte.js';
	import { toasts } from '#lib/stores/toasts.svelte.js';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import Icon from '#lib/ui/Icon.svelte';

	type Row = {
		pack: Pack;
		cached: number;
		progress: number | null;
		error?: string;
		/** Why this pack can't run on this device (then it isn't offered for download). */
		unavailable?: string | null;
	};
	let rows = $state<Row[]>([]);
	let usage = $state<{ used: number; quota: number } | null>(null);
	let persisted = $state<boolean | null>(null);
	let shell = $state<{ version: string; wasm: { cached: number; total: number } } | null>(null);
	let codecProgress = $state<number | null>(null);
	let controller: AbortController | null = null;

	function onSwMessage(e: MessageEvent) {
		const m = e.data as {
			type?: string;
			done?: number;
			total?: number;
			version?: string;
			wasm?: { cached: number; total: number };
		};
		if (m?.type === 'offline-progress' && m.total) codecProgress = (m.done ?? 0) / m.total;
		if (m?.type === 'offline-status' && m.wasm) {
			shell = { version: m.version ?? '', wasm: m.wasm };
			if (codecProgress !== null) {
				codecProgress = null;
				toasts.show({ kind: 'success', title: 'All tools are ready offline' });
			}
		}
	}

	onMount(() => {
		navigator.serviceWorker?.addEventListener('message', onSwMessage);
		void navigator.serviceWorker?.ready.then((r) =>
			r.active?.postMessage({ type: 'offline-status' })
		);
		void load();
	});

	onDestroy(() => {
		navigator.serviceWorker?.removeEventListener('message', onSwMessage);
		controller?.abort();
	});

	async function load() {
		const engines = await enginePacks().catch(() => []);
		const list = [...engines, ...MODEL_PACKS];
		rows = await Promise.all(
			list.map(async (pack) => ({
				pack,
				cached: await cachedBytes(pack),
				progress: null,
				unavailable: await packUnavailable(pack, getDevice().platform)
			}))
		);
		await storage();
	}

	async function storage() {
		const est = await navigator.storage?.estimate?.();
		if (est) usage = { used: est.usage ?? 0, quota: est.quota ?? 0 };
		persisted = (await navigator.storage?.persisted?.()) ?? null;
	}

	async function get(row: Row) {
		controller = new AbortController();
		row.error = undefined;
		row.progress = 0;
		try {
			await downloadPack(row.pack, (f) => (row.progress = f), controller.signal);
			row.cached = packBytes(row.pack);
		} catch (e) {
			if ((e as Error).name !== 'AbortError') row.error = (e as Error).message;
		} finally {
			row.progress = null;
			await storage();
		}
	}

	async function drop(row: Row) {
		await removePack(row.pack);
		row.cached = 0;
		await storage();
	}

	async function getAll() {
		const reg = await navigator.serviceWorker?.ready;
		if (reg?.active) {
			codecProgress = 0;
			reg.active.postMessage({ type: 'offline-all' });
		}
		for (const r of rows) if (!r.pack.optional && r.cached < packBytes(r.pack)) await get(r);
	}

	async function persist() {
		persisted = (await navigator.storage?.persist?.()) ?? false;
		toasts.show(
			persisted
				? {
						kind: 'success',
						title: 'Storage protected',
						body: "Your browser won't clear Tiffin's offline files to free up space."
					}
				: {
						kind: 'info',
						title: 'Not granted',
						body: 'Browsers usually grant this after you install the app or use it regularly.'
					}
		);
	}

	function save() {
		prefs.save();
	}

	const missing = $derived(
		rows.reduce((n, r) => n + (r.pack.optional ? 0 : Math.max(0, packBytes(r.pack) - r.cached)), 0)
	);
	const codecsReady = $derived(!!shell && shell.wasm.cached === shell.wasm.total);
</script>

<svelte:head>
	<title>{pageTitle('Settings & offline')}</title>
	<meta
		name="description"
		content="Theme, calm mode, readable font, and offline downloads for Tiffin's engines and on-device AI models."
	/>
	<link rel="canonical" href={publicUrl('/settings')} />
</svelte:head>

<div class="container page">
	<h1>Settings</h1>

	<section class="card block" aria-labelledby="look-h">
		<h2 id="look-h">Look &amp; feel</h2>
		<div class="setting">
			<div>
				<strong>Theme</strong>
				<p class="muted">Night Lab is easiest on the eyes; Day Lab for bright rooms.</p>
			</div>
			<Segmented
				label="Theme"
				bind:value={() => prefs.theme, (v: Theme) => ((prefs.theme = v), save())}
				options={[
					{ value: 'dark', label: 'Night', icon: 'moon' },
					{ value: 'light', label: 'Day', icon: 'sun' },
					{ value: 'system', label: 'Auto', icon: 'monitor' }
				]}
			/>
		</div>
		<label class="setting">
			<div>
				<strong>Calm mode</strong>
				<p class="muted">
					No celebrations, counters or tips — just the tools. Motion is reduced too.
				</p>
			</div>
			<input
				type="checkbox"
				role="switch"
				bind:checked={() => prefs.calm, (v) => ((prefs.calm = v), save())}
			/>
		</label>
		<label class="setting">
			<div>
				<strong>Extra-readable font</strong>
				<p class="muted">Atkinson Hyperlegible — designed for low vision and dyslexia.</p>
			</div>
			<input
				type="checkbox"
				role="switch"
				bind:checked={() => prefs.hyperlegible, (v) => ((prefs.hyperlegible = v), save())}
			/>
		</label>
		<label class="setting">
			<div>
				<strong>Show my impact on the home page</strong>
				<p class="muted">Counts files handled and space saved — only in this browser.</p>
			</div>
			<input
				type="checkbox"
				role="switch"
				bind:checked={() => prefs.stats, (v) => ((prefs.stats = v), save())}
			/>
		</label>
	</section>

	<section class="card block" aria-labelledby="files-h">
		<h2 id="files-h">Files</h2>
		<label class="setting">
			<div>
				<strong>Keep my shelf between visits</strong>
				<p class="muted">
					Off by default: files are forgotten when you close the tab. When on, they're stored only
					in this browser.
				</p>
			</div>
			<input
				type="checkbox"
				role="switch"
				bind:checked={
					() => prefs.keepShelf,
					(v) => ((prefs.keepShelf = v), save(), void shelf.syncPersistence())
				}
			/>
		</label>
	</section>

	<section class="card block" aria-labelledby="off-h">
		<div class="row">
			<h2 id="off-h">Offline</h2>
			{#if usage}<Chip>{formatBytes(usage.used)} of {formatBytes(usage.quota)} used</Chip>{/if}
		</div>
		<p class="muted">
			Pages and core tools are saved automatically. Engines and AI models download the first time
			you use them — or get them all now so every tool works in airplane mode.
		</p>

		<div class="setting">
			<div>
				<strong>Image &amp; data codecs</strong>
				<p class="muted">WebAssembly encoders for AVIF, WebP, HEIC, PNG optimisation and SQLite.</p>
			</div>
			{#if codecProgress !== null}
				<span class="mono">{Math.round(codecProgress * 100)}%</span>
			{:else if codecsReady}
				<Chip tone="local" icon="circle-check">Ready</Chip>
			{:else if shell}
				<span class="muted mono small">{shell.wasm.cached}/{shell.wasm.total}</span>
			{:else}
				<span class="muted small">Available after the first load</span>
			{/if}
		</div>

		<ul class="packs">
			{#each rows as r (r.pack.id)}
				{@const size = packBytes(r.pack)}
				{@const transfer = packTransfer(r.pack)}
				{@const ready = r.cached >= size}
				<li>
					<div class="info">
						<strong>{r.pack.title}</strong>
						<span class="muted">{r.pack.summary}</span>
						<span class="mono small muted">
							{transfer < size
								? `${formatBytes(transfer)} download · ${formatBytes(size)} on this device`
								: formatBytes(size)}{r.pack.license ? ` · ${r.pack.license}` : ''}{r.pack.optional
								? ' · optional, downloads when first used'
								: ''}
						</span>
						{#if r.error}<span class="err">{r.error}</span>{/if}
						{#if r.unavailable && !ready}<span class="muted small">{r.unavailable}</span>{/if}
						{#if r.progress !== null}<progress
								max="1"
								value={r.progress}
								aria-label="Downloading {r.pack.title}"
							></progress>{/if}
					</div>
					{#if r.progress !== null}
						<Button size="sm" variant="ghost" onclick={() => controller?.abort()}>Cancel</Button>
					{:else if ready}
						<div class="state">
							<Chip tone="local" icon="circle-check">Offline</Chip>
							<Button
								size="sm"
								variant="ghost"
								icon="trash"
								onclick={() => drop(r)}
								aria-label="Remove {r.pack.title}"
							></Button>
						</div>
					{:else if !r.unavailable}
						<Button size="sm" icon="download" onclick={() => get(r)}>
							Get{r.cached ? ' rest' : ''}
						</Button>
					{/if}
				</li>
			{/each}
		</ul>
		<div class="actions">
			<Button variant="primary" icon="download" onclick={getAll} disabled={!missing && codecsReady}>
				Make everything work offline{missing ? ` · ${formatBytes(missing)}` : ''}
			</Button>
			{#if persisted === false}<Button variant="ghost" icon="shield" onclick={persist}>
					Protect offline files
				</Button>{/if}
		</div>
	</section>

	<section class="card block" aria-labelledby="app-h">
		<h2 id="app-h">App</h2>
		{#if install.standalone}
			<p><Chip tone="local" icon="circle-check">Installed</Chip> You're using the installed app.</p>
		{:else if install.canPrompt}
			<div class="setting">
				<div>
					<strong>Install Tiffin</strong>
					<p class="muted">
						Opens in its own window, works offline, and appears in “Open with…” for PDFs and images.
					</p>
				</div>
				<Button variant="primary" icon="download" onclick={() => install.prompt()}>Install</Button>
			</div>
		{:else if install.platform === 'ios'}
			<p class="muted">
				To install on iPhone or iPad: tap <strong>Share</strong>
				<Icon name="share-2" size={14} /> then <strong>Add to Home Screen</strong>.
			</p>
		{:else}
			<p class="muted">
				Use your browser's menu → <strong>Install Tiffin</strong> (or “Add to Home screen”) to get the
				app.
			</p>
		{/if}
		<p class="muted small">
			Version {shell?.version || '—'} · <a href={link('/about')}>About &amp; licences</a>
		</p>
	</section>
</div>

<style>
	.page {
		padding-top: var(--s-6);
		display: flex;
		flex-direction: column;
		gap: var(--s-4);
		max-width: 860px;
	}
	h1 {
		font-size: var(--fs-40);
		margin-bottom: var(--s-2);
	}
	.block {
		padding: var(--s-5);
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
		box-shadow: none;
	}
	h2 {
		font-size: var(--fs-20);
	}
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-2);
		flex-wrap: wrap;
	}
	.setting {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-4);
		padding: var(--s-3) 0;
		border-top: 1px solid var(--line);
		flex-wrap: wrap;
	}
	.setting > div {
		flex: 1;
		min-width: 240px;
	}
	.setting p {
		font-size: var(--fs-14);
	}
	input[role='switch'] {
		appearance: none;
		width: 48px;
		height: 28px;
		border-radius: 999px;
		background: var(--line-strong);
		position: relative;
		cursor: pointer;
		flex: none;
		transition: background var(--t-micro) var(--ease);
	}
	input[role='switch']::after {
		content: '';
		position: absolute;
		top: 3px;
		left: 3px;
		width: 22px;
		height: 22px;
		border-radius: 50%;
		background: #fff;
		transition: transform var(--t-state) var(--ease-spring);
	}
	input[role='switch']:checked {
		background: var(--primary);
	}
	input[role='switch']:checked::after {
		transform: translateX(20px);
	}
	@media (forced-colors: active) {
		input[role='switch'] {
			appearance: auto;
		}
	}
	.packs {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.packs li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-3);
		padding: var(--s-3) 0;
		border-top: 1px solid var(--line);
	}
	.info {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
		flex: 1;
	}
	.info .muted {
		font-size: var(--fs-14);
	}
	.small {
		font-size: var(--fs-12) !important;
	}
	.err {
		color: var(--danger);
		font-size: var(--fs-14);
	}
	progress {
		width: 100%;
		height: 6px;
		accent-color: var(--primary);
	}
	.state {
		display: flex;
		align-items: center;
		gap: 4px;
	}
	.actions {
		display: flex;
		gap: var(--s-2);
		flex-wrap: wrap;
	}
</style>
