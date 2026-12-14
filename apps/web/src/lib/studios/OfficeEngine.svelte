<script lang="ts">
	import { onDestroy, onMount, untrack } from 'svelte';
	import { formatBytes, type Params, type ToolMeta } from '@tiffin/core';
	import {
		cacheStore,
		downloadOffice,
		missingChunks,
		officeSize,
		type ChunkStore,
		type DownloadProgress
	} from '@tiffin/tools/lib/office-pack';
	import {
		officeEnvironment,
		officeSupport,
		type OfficeSupport
	} from '@tiffin/tools/lib/office-support';
	import { getDevice } from '#lib/engine/executor.js';
	import { assetUrl, link, packsUrl } from '#lib/paths.js';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';

	/**
	 * The Office engine (LibreOffice, downloaded once) for Office tools: what it costs, whether it's here,
	 * a download with progress that can pause and resume, and — where it can't run — why, and what happens
	 * instead. `runLabel` tells the Run button to say that it downloads first; `busy` holds it while this
	 * card downloads, or for good where the engine can't run and the tool has nothing else to fall back on.
	 */
	let {
		tool,
		params,
		runLabel = $bindable<string | null>(null),
		busy = $bindable(false),
		/** Changes after each run, so the card checks the engine again. */
		recheck = 0
	}: {
		tool: ToolMeta;
		params: Params;
		runLabel?: string | null;
		busy?: boolean;
		recheck?: number;
	} = $props();

	type Status =
		'checking' | 'unsupported' | 'missing' | 'downloading' | 'ready' | 'error' | 'no-cache';
	let status = $state<Status>('checking');
	let support = $state<OfficeSupport>({ ok: true });
	let progress = $state<DownloadProgress | null>(null);
	let error = $state('');
	let controller: AbortController | null = null;
	let store: ChunkStore | null = null;
	/** Checks of what's on the device under way (they read the pack cache): the card is busy meanwhile. */
	let checks = $state(0);

	const size = officeSize();
	const download = formatBytes(size.download);
	const lite = $derived(tool.id === 'office.word-to-pdf' && params.engine === 'lite');
	const fallback = $derived(
		tool.id === 'office.word-to-pdf'
			? 'Word files are converted by the lite engine instead; their layout may differ a little.'
			: tool.id === 'office.excel-to-pdf'
				? 'Excel and CSV files are printed as plain tables instead.'
				: ''
	);
	const ctx = () => ({ assetUrl, packsUrl: packsUrl() });

	async function check() {
		checks++;
		try {
			support = officeSupport(officeEnvironment(getDevice().platform));
			if (!support.ok) return void (status = 'unsupported');
			if (status === 'downloading') return;
			store = await cacheStore();
			if (!store) return void (status = 'no-cache');
			const missing = await missingChunks(ctx(), store);
			const left = missing.reduce((n, f) => n + f.transfer, 0);
			progress = missing.length
				? {
						done: 0,
						total: size.disk,
						transferred: size.download - left,
						transferTotal: size.download
					}
				: null;
			status = missing.length ? 'missing' : 'ready';
		} finally {
			checks--;
		}
	}

	async function get() {
		if (!store) return;
		controller = new AbortController();
		status = 'downloading';
		error = '';
		try {
			await downloadOffice(ctx(), store, {
				signal: controller.signal,
				onProgress: (p) => (progress = p)
			});
			status = 'ready';
		} catch (e) {
			const err = e as Error & { hint?: string };
			if (err.name === 'AbortError') status = 'missing';
			else {
				error = err.hint ? `${err.message} ${err.hint}` : err.message;
				status = 'error';
			}
		} finally {
			controller = null;
		}
	}

	onMount(() => void check());
	onDestroy(() => controller?.abort());

	$effect(() => {
		void recheck;
		// check() reads and writes this component's state: keep it out of the effect's dependencies.
		if (recheck) untrack(() => void check());
	});

	$effect(() => {
		// Without a fallback, a tool that can't run here would only fail: hold its Run button (this card says why).
		busy = status === 'downloading' || (status === 'unsupported' && !fallback);
		runLabel = status === 'missing' && !lite ? `Download ${download} & convert` : null;
	});

	const pct = $derived(
		progress && progress.transferTotal
			? Math.floor((progress.transferred / progress.transferTotal) * 100)
			: 0
	);
	const partial = $derived(!!progress && progress.transferred > 0 && status !== 'ready');
</script>

<section
	class="engine"
	class:ready={status === 'ready' && !lite}
	aria-labelledby="office-engine-h"
	aria-busy={checks > 0}
>
	<h3 id="office-engine-h">
		<Icon name={status === 'ready' && !lite ? 'circle-check' : 'package'} size={16} />
		{lite ? 'Lite engine' : 'Office engine'}
	</h3>
	{#if lite}
		<p>
			No download: the document is laid out in your browser, so its layout may differ. Choose the
			Office engine for the exact layout ({download} once).
		</p>
	{:else if status === 'unsupported' && !support.ok}
		<p class="warn"><strong>{support.message}</strong> {support.hint}</p>
		{#if fallback}<p>{fallback}</p>{/if}
	{:else if status === 'checking'}
		<p class="muted">Checking for the Office engine…</p>
	{:else if status === 'ready'}
		<p>
			LibreOffice is on this device and works offline. <a href={link('/settings')}>
				Manage downloads
			</a>
		</p>
	{:else if status === 'no-cache'}
		<p>
			LibreOffice for your browser: {download} each time, because this browser can’t keep downloads (private
			browsing?).
		</p>
	{:else if status === 'downloading' && progress}
		<p>
			Downloading LibreOffice · {formatBytes(progress.transferred)} of {formatBytes(
				progress.transferTotal
			)}
		</p>
		<progress max="100" value={pct} aria-label="Office engine download">{pct}%</progress>
		<Button size="sm" variant="ghost" icon="pause" onclick={() => controller?.abort()}>
			Pause
		</Button>
	{:else}
		<p>
			LibreOffice for your browser: {download} to download once ({formatBytes(size.disk)} on this device),
			then it works offline. Your files never leave your device.
		</p>
		{#if partial && progress}
			<p class="muted small">
				{formatBytes(progress.transferred)} of {download} already downloaded.
			</p>
		{/if}
		{#if status === 'error'}<p class="err" role="alert">{error}</p>{/if}
		<Button size="sm" icon={status === 'error' ? 'refresh-cw' : 'download'} onclick={get}>
			{status === 'error'
				? 'Try again'
				: partial
					? 'Resume download'
					: `Download now · ${download}`}
		</Button>
	{/if}
</section>

<style>
	.engine {
		display: grid;
		gap: 8px;
		padding: 12px;
		border-radius: 12px;
		background: var(--tile);
		border: 1px solid var(--line);
		font-size: var(--fs-14);
	}
	.engine.ready {
		background: var(--local-soft);
		border-color: transparent;
	}
	h3 {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: var(--fs-14);
		margin: 0;
	}
	p {
		margin: 0;
	}
	.warn strong {
		color: var(--warning);
	}
	.err {
		color: var(--danger);
	}
	.small {
		font-size: var(--fs-12);
	}
	progress {
		width: 100%;
		height: 6px;
		accent-color: var(--primary);
	}
</style>
