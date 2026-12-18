<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { direction, isLocale, languages, locales } from '#lib/i18n/languages.js';
	import { onDestroy, onMount } from 'svelte';
	import { version } from '$app/env';
	import { formatBytes, messageDetail, type UiMessage } from '@tiffin/core';
	import { officeEnvironment, officeSupport } from '@tiffin/tools/lib/office-support';
	import {
		cachedBytes,
		downloadPack,
		enginePacks,
		MODEL_PACKS,
		OFFICE_PACK,
		packBytes,
		packTransfer,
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
		error?: UiMessage;
		/** Why this pack can't run on this device (then it isn't offered for download). */
		unavailable?: UiMessage | null;
	};
	let rows = $state<Row[]>([]);
	let usage = $state<{ used: number; quota: number } | null>(null);
	let persisted = $state<boolean | null>(null);
	/** Every tool's code, workers and WebAssembly, as the service worker reports it. */
	type ToolFiles = { cached: number; total: number; missing: number; bytes: number };
	let toolFiles = $state<ToolFiles | null>(null);
	let toolProgress = $state<number | null>(null);
	let worker: ServiceWorker | null = null;
	let controller: AbortController | null = null;

	function onSwMessage(e: MessageEvent) {
		const m = e.data as {
			type?: string;
			done?: number;
			total?: number;
			saving?: boolean;
			tools?: ToolFiles | null;
		};
		if (m?.type === 'offline-progress' && m.total) toolProgress = (m.done ?? 0) / m.total;
		if (m?.type === 'offline-status' && m.tools) {
			toolFiles = m.tools;
			if (m.saving) toolProgress ??= 0;
			else if (toolProgress !== null) {
				toolProgress = null;
				if (!m.tools.missing) toasts.show({ kind: 'success', title: 'Every tool works offline' });
			}
		}
	}

	onMount(() => {
		navigator.serviceWorker?.addEventListener('message', onSwMessage);
		void navigator.serviceWorker?.ready.then((r) => {
			worker = r.active;
			worker?.postMessage({ type: 'offline-status' });
		});
		void load();
	});

	onDestroy(() => {
		navigator.serviceWorker?.removeEventListener('message', onSwMessage);
		controller?.abort();
	});

	async function load() {
		const engines = await enginePacks().catch(() => []);
		const list = [...engines, ...MODEL_PACKS];
		const office = officeSupport(officeEnvironment(getDevice().platform));
		rows = await Promise.all(
			list.map(async (pack) => ({
				pack,
				cached: await cachedBytes(pack),
				progress: null,
				unavailable: pack.id === OFFICE_PACK && !office.ok ? office.message : null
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
			if ((e as Error).name !== 'AbortError') row.error = messageDetail(e);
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

	function getTools() {
		if (!worker || !toolFiles?.missing) return;
		toolProgress = 0;
		worker.postMessage({ type: 'offline-all' });
	}

	/** Every tool's files and every pack tools need (not the optional extras), kept current after updates. */
	async function getAll() {
		prefs.offlineAll = true;
		save();
		getTools();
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
		rows.reduce(
			(n, r) => n + (r.pack.optional ? 0 : Math.max(0, packBytes(r.pack) - r.cached)),
			0
		) + (toolFiles?.missing ?? 0)
	);
	const toolsReady = $derived(!!toolFiles && toolFiles.cached === toolFiles.total);
</script>

<svelte:head>
	<title>{pageTitle(tr('Settings & offline'))}</title>
	<meta
		name="description"
		content="Theme, calm mode, readable font, and offline downloads for Tiffin's engines and on-device AI models."
	/>
	<link rel="canonical" href={publicUrl('/settings')} />
</svelte:head>

<div class="container page">
	<h1>{tr('Settings')}</h1>

	<section class="card block" aria-labelledby="look-h">
		<h2 id="look-h">{tr('Look & feel')}</h2>
		<div class="setting">
			<div>
				<label for="locale"><strong>{tr('Interface language')}</strong></label>
				<p class="muted">
					{tr(
						'Languages are downloaded only when selected and kept on this device for offline use.'
					)}
				</p>
			</div>
			<select
				id="locale"
				class="input"
				value={language.pending ?? language.current}
				aria-busy={!!language.pending}
				onchange={(event) => {
					const locale = event.currentTarget.value;
					if (isLocale(locale)) void prefs.selectLanguage(locale);
				}}
			>
				{#each locales as locale (locale)}
					<option value={locale} lang={locale} dir={direction(locale)}>{languages[locale]}</option>
				{/each}
			</select>
		</div>
		<div class="setting">
			<div>
				<strong>{tr('Theme')}</strong>
				<p class="muted">{tr('Night Lab is easiest on the eyes; Day Lab for bright rooms.')}</p>
			</div>
			<Segmented
				label={tr('Theme')}
				bind:value={() => prefs.theme, (v: Theme) => ((prefs.theme = v), save())}
				options={[
					{ value: 'dark', label: language.current === 'en' ? 'Night' : 'Dark', icon: 'moon' },
					{ value: 'light', label: language.current === 'en' ? 'Day' : 'Light', icon: 'sun' },
					{ value: 'system', label: 'Auto', icon: 'monitor' }
				]}
			/>
		</div>
		<label class="setting">
			<div>
				<strong>{tr('Calm mode')}</strong>
				<p class="muted">
					{tr('No celebrations, counters or tips — just the tools. Motion is reduced too.')}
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
				<strong>{tr('Extra-readable font')}</strong>
				<p class="muted">{tr('Atkinson Hyperlegible — designed for low vision and dyslexia.')}</p>
			</div>
			<input
				type="checkbox"
				role="switch"
				bind:checked={() => prefs.hyperlegible, (v) => ((prefs.hyperlegible = v), save())}
			/>
		</label>
		<label class="setting">
			<div>
				<strong>{tr('Show my impact on the home page')}</strong>
				<p class="muted">{tr('Counts files handled and space saved — only in this browser.')}</p>
			</div>
			<input
				type="checkbox"
				role="switch"
				bind:checked={() => prefs.stats, (v) => ((prefs.stats = v), save())}
			/>
		</label>
	</section>

	<section class="card block" aria-labelledby="files-h">
		<h2 id="files-h">{tr('Files')}</h2>
		<label class="setting">
			<div>
				<strong>{tr('Keep my shelf between visits')}</strong>
				<p class="muted">
					{tr(
						"Off by default: files are forgotten when you close the tab. When on, they're stored only in this browser."
					)}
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
			<h2 id="off-h">{tr('Offline')}</h2>
			{#if usage}<Chip>
					{tr('{used} of {quota} used', {
						used: formatBytes(usage.used),
						quota: formatBytes(usage.quota)
					})}
				</Chip>{/if}
		</div>
		<p class="muted">
			{tr(
				"Tools you've used work offline; download the rest here. Every page is already saved, and each tool's code, engines and AI models download the first time you use it."
			)}
		</p>

		<div class="setting" data-testid="tool-files">
			<div>
				<strong>{tr("Every tool's code")}</strong>
				<p class="muted">
					{#if toolFiles}{tr('{cached} of {total} files on this device{value}', {
							cached: toolFiles.cached,
							total: toolFiles.total,
							value: toolFiles.missing
								? ' ' + tr('· {missing} to download', { missing: formatBytes(toolFiles.missing) })
								: ''
						})}{:else}{tr(
							'The code, workers and codecs (AVIF, WebP, HEIC, SQLite…) tools load when you use them.'
						)}{/if}
				</p>
				{#if toolProgress !== null}<progress
						max="1"
						value={toolProgress}
						aria-label={tr("Downloading every tool's code")}
					></progress>{/if}
			</div>
			{#if toolProgress !== null}
				<span class="mono">{Math.round(toolProgress * 100)}%</span>
			{:else if toolsReady}
				<Chip tone="local" icon="circle-check">{tr('Ready')}</Chip>
			{:else if toolFiles}
				<Button size="sm" icon="download" onclick={getTools}>
					{tr('Get{value}', { value: toolFiles.cached ? ' ' + tr('rest') : '' })}
				</Button>
			{:else}
				<span class="muted small">{tr('Available after the first load')}</span>
			{/if}
		</div>
		<label class="setting">
			<div>
				<strong>{tr('Download tools in the background on Wi-Fi')}</strong>
				<p class="muted">
					{tr(
						'Off by default. On later visits, download the rest of the tool code only when your browser reports fast Wi-Fi or Ethernet and Data Saver is off. Otherwise, use Get above.'
					)}
				</p>
			</div>
			<input
				type="checkbox"
				role="switch"
				bind:checked={() => prefs.backgroundTools, (v) => ((prefs.backgroundTools = v), save())}
			/>
		</label>

		<ul class="packs">
			{#each rows as r (r.pack.id)}
				{@const size = packBytes(r.pack)}
				{@const transfer = packTransfer(r.pack)}
				{@const ready = r.cached >= size}
				<li>
					<div class="info">
						<strong>{tr(r.pack.title)}</strong>
						<span class="muted">{tr(r.pack.summary)}</span>
						<span class="mono small muted">
							{transfer < size
								? tr('{transfer} download · {size} on this device', {
										transfer: formatBytes(transfer),
										size: formatBytes(size)
									})
								: formatBytes(size)}{r.pack.license ? ` · ${r.pack.license}` : ''}{r.pack.optional
								? ' ' + tr('· optional, downloads when first used')
								: ''}
						</span>
						{#if r.error}<span class="err">{tr(r.error)}</span>{/if}
						{#if r.unavailable && !ready}<span class="muted small">{tr(r.unavailable)}</span>{/if}
						{#if r.progress !== null}<progress
								max="1"
								value={r.progress}
								aria-label={tr('Downloading {title}', { title: tr(r.pack.title) })}
							></progress>{/if}
					</div>
					{#if r.progress !== null}
						<Button size="sm" variant="ghost" onclick={() => controller?.abort()}>
							{tr('Cancel')}
						</Button>
					{:else if ready}
						<div class="state">
							<Chip tone="local" icon="circle-check">{tr('Offline')}</Chip>
							<Button
								size="sm"
								variant="ghost"
								icon="trash"
								onclick={() => drop(r)}
								aria-label={tr('Remove {title}', { title: tr(r.pack.title) })}
							></Button>
						</div>
					{:else if !r.unavailable}
						<Button size="sm" icon="download" onclick={() => get(r)}>
							{tr('Get{value}', { value: r.cached ? ' ' + tr('rest') : '' })}
						</Button>
					{/if}
				</li>
			{/each}
		</ul>
		<div class="actions">
			<Button variant="primary" icon="download" onclick={getAll} disabled={!missing && toolsReady}>
				{tr('Make all tools work offline{value}', {
					value: missing ? ` · ≈ ${formatBytes(missing)}` : ''
				})}
			</Button>
			{#if persisted === false}<Button variant="ghost" icon="shield" onclick={persist}>
					{tr('Protect offline files')}
				</Button>{/if}
		</div>
	</section>

	<section class="card block" aria-labelledby="app-h">
		<h2 id="app-h">{tr('App')}</h2>
		{#if install.standalone}
			<p>
				<Chip tone="local" icon="circle-check">{tr('Installed')}</Chip>
				{tr("You're using the installed app.")}
			</p>
		{:else if install.canPrompt}
			<div class="setting">
				<div>
					<strong>{tr('Install Tiffin')}</strong>
					<p class="muted">
						{tr(
							'Opens in its own window, works offline, and appears in “Open with…” for PDFs and images.'
						)}
					</p>
				</div>
				<Button variant="primary" icon="download" onclick={() => install.prompt()}>
					{tr('Install')}
				</Button>
			</div>
		{:else if install.platform === 'ios'}
			<p class="muted">
				{tr('To install on iPhone or iPad: tap')} <strong>{tr('Share')}</strong>
				<Icon name="share-2" size={14} />
				{tr('then')} <strong>{tr('Add to Home Screen')}</strong>.
			</p>
		{:else}
			<p class="muted">
				{tr("Use your browser's menu →")} <strong>{tr('Install Tiffin')}</strong>
				{tr('(or “Add to Home screen”) to get the app.')}
			</p>
		{/if}
		<p class="muted small">
			{tr('Version {version} ·', { version })} <a href={link('/about')}>{tr('About & licences')}</a>
		</p>
	</section>
</div>

<style>
	.page {
		--font-mono: var(--font-label-mono);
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
		min-width: min(240px, 100%);
	}
	#locale {
		width: min(100%, 220px);
		font-family: system-ui, sans-serif;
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
		direction: ltr;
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
		flex-wrap: wrap;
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
