<script lang="ts">
	import '@fontsource-variable/geist';
	import '@fontsource-variable/geist-mono';
	import '@fontsource/atkinson-hyperlegible-next/400.css';
	import '@fontsource/atkinson-hyperlegible-next/700.css';
	import '../app.css';
	import { onMount } from 'svelte';
	import { browser, dev, version } from '$app/env';
	import { page } from '$app/state';
	import { installTrustedTypes } from '#lib/trusted-types.js';
	import { offlineUpkeep } from '#lib/offline.js';
	import { assetUrl, link } from '#lib/paths.js';
	import { ledger } from '#lib/stores/ledger.svelte.js';
	import { install } from '#lib/stores/install.svelte.js';
	import { prefs } from '#lib/stores/prefs.svelte.js';
	import { shelf } from '#lib/stores/shelf.svelte.js';
	import { ui } from '#lib/stores/ui.svelte.js';
	import { SITE } from '#lib/site.js';
	import TiffinMark from '#lib/ui/TiffinMark.svelte';
	import PrivacyMeter from '#lib/ui/PrivacyMeter.svelte';
	import CommandPalette from '#lib/ui/CommandPalette.svelte';
	import SupportLink from '#lib/ui/SupportLink.svelte';
	import Toasts from '#lib/ui/Toasts.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	// Before any component touches a DOM sink.
	if (browser) installTrustedTypes();

	let waiting: ServiceWorker | null = null;

	onMount(() => {
		// Signals that the app is interactive (used by end-to-end tests).
		document.documentElement.dataset.ready = 'true';
		prefs.apply();
		ledger.start();
		install.init();
		void shelf.load();
		if (!dev) void registerServiceWorker();
	});

	/** Offline support: registered after the page settles so it never competes with first paint. */
	async function registerServiceWorker() {
		const sw = navigator.serviceWorker;
		if (!sw) return;
		// A first visit: this page and its workers load before the service worker takes over.
		const uncontrolled = !sw.controller;
		if (document.readyState !== 'complete')
			await new Promise((r) => addEventListener('load', r, { once: true }));
		await new Promise((r) => setTimeout(r, 1000));
		let found: ServiceWorkerRegistration | undefined;
		try {
			found = await sw.register(assetUrl('/service-worker.js'), { type: 'module' });
		} catch {
			return; // Offline support is unavailable here; everything else keeps working.
		}
		// Blocked registrations (browser policies, automation) can resolve without a registration.
		if (!found) return;
		const reg = found;
		// A worker counts as an update only while another one controls the page. On a first visit
		// WebKit can report the new worker "installed" after clients.claim() has already made it the
		// controller; treating that as an update reloaded the page mid-task.
		const offer = (w: ServiceWorker | null) => {
			if (w && sw.controller && w !== sw.controller) {
				waiting = w;
				ui.updateReady = true;
			}
		};
		offer(reg.waiting);
		reg.addEventListener('updatefound', () => {
			const w = reg.installing;
			w?.addEventListener('statechange', () => w.state === 'installed' && offer(w));
		});
		let reloading = false;
		sw.addEventListener('controllerchange', () => {
			// Reload only when the update the user was offered takes over.
			if (reloading || !waiting || sw.controller !== waiting) return;
			reloading = true;
			location.reload();
		});
		const active = (await sw.ready).active;
		if (active)
			offlineUpkeep(active, {
				uncontrolled,
				prefs: () => ({ all: prefs.offlineAll, auto: prefs.backgroundTools })
			});
	}

	function applyUpdate() {
		waiting?.postMessage({ type: 'skip-waiting' });
		ui.updateReady = false;
	}

	// The host dates version.json at release. Never assign a newer deployment's date to a cached tab.
	async function publishedAt(signal: AbortSignal) {
		const response = await fetch(assetUrl('/_app/version.json'), {
			mode: 'same-origin',
			cache: 'no-store',
			signal
		});
		const modified = response.headers.get('Last-Modified');
		if (!response.ok || !modified) return null;
		const live: unknown = await response.json();
		if (!live || typeof live !== 'object' || !('version' in live) || live.version !== version)
			return null;
		const date = new Date(modified);
		return Number.isFinite(date.getTime()) && date.toUTCString() === modified ? date : null;
	}

	let updated = $state.raw<Date | null>();
	$effect(() => {
		if (!prefs.showUpdated || !ledger.online || ui.updateReady) {
			updated = null;
			return;
		}
		updated = undefined;
		const controller = new AbortController();
		void publishedAt(controller.signal)
			.catch(() => null)
			.then((date) => {
				if (!controller.signal.aborted) updated = date;
			});
		return () => controller.abort();
	});

	const NAV = [
		{ path: '/tools', label: 'Tools', icon: 'layout-grid' },
		{ path: '/recipes', label: 'Recipes', icon: 'layers' },
		{ path: '/privacy', label: 'Privacy', icon: 'shield' }
	] as const;
	/** Marks the current section. Route IDs, unlike URLs, never include the base path. */
	const current = (path: string) => {
		const id = page.route.id ?? '';
		return id === path || id.startsWith(`${path}/`) ? 'page' : undefined;
	};
</script>

<svelte:head>
	<meta property="og:site_name" content={SITE.name} />
</svelte:head>

<a class="skip" href="#main">Skip to content</a>

<header class="top">
	<div class="container bar">
		<a href={link('/')} class="brand" aria-label="{SITE.name} — home">
			<TiffinMark size={28} />
			<span class="word">Tiffin</span>
		</a>
		<nav class="nav" aria-label="Main">
			{#each NAV as n (n.path)}
				<a href={link(n.path)} aria-current={current(n.path)}>{n.label}</a>
			{/each}
		</nav>
		<span class="grow"></span>
		<button
			type="button"
			class="search"
			onclick={() => (ui.paletteOpen = true)}
			aria-keyshortcuts="Meta+K Control+K /"
		>
			<Icon name="search" size={16} />
			<span class="ph">Search tools…</span>
			<kbd class="mono">⌘K</kbd>
		</button>
		<PrivacyMeter />
		{#if page.route.id === '/' && !prefs.calm}
			<SupportLink header />
		{/if}
		<a
			class="icon-btn"
			href={link('/settings')}
			aria-label="Settings"
			aria-current={current('/settings')}
		>
			<Icon name="settings" size={20} />
		</a>
	</div>
</header>

{#if ui.updateReady}
	<div class="update" role="status">
		<Icon name="sparkles" size={16} />
		<span>A new version of Tiffin is ready.</span>
		<button type="button" onclick={applyUpdate}>Refresh</button>
		<button type="button" class="later" onclick={() => (ui.updateReady = false)} aria-label="Later">
			<Icon name="x" size={14} />
		</button>
	</div>
{/if}

<main id="main" tabindex="-1">
	{@render children()}
</main>

<footer class="foot">
	<div class="container cols">
		<div class="about">
			<a href={link('/')} class="brand small">
				<TiffinMark size={22} /><span class="word">Tiffin</span>
			</a>
			<p class="muted">
				Your files never leave your device. Every tool runs in your browser, and tools you've used
				work offline.
			</p>
		</div>
		<nav aria-label="Footer">
			<a href={link('/tools')}>All tools</a>
			<a href={link('/recipes')}>Recipes</a>
			<a href={link('/privacy')}>Privacy center</a>
			<a href={link('/settings')}>Settings &amp; offline</a>
			<a href={link('/about')}>About &amp; licences</a>
			{#if SITE.source}<a href={SITE.source} rel="noopener noreferrer">Source code</a>{/if}
			<SupportLink />
		</nav>
	</div>
	<p class="container legal muted">
		{SITE.source ? 'Free and open source (AGPL-3.0).' : 'Free to use.'} No accounts, no ads, no tracking,
		no uploads.
	</p>
	{#if prefs.showUpdated}
		<p class="container legal muted">
			Last updated:
			{#if updated}
				<time datetime={updated.toISOString()}>
					{updated.toLocaleString(undefined, {
						dateStyle: 'medium',
						timeStyle: 'long'
					})}
				</time>
			{:else}
				{!ledger.online ? 'offline' : updated === null ? 'unavailable for this version' : '…'}
			{/if}
		</p>
	{/if}
</footer>

<nav class="tabbar" aria-label="Quick">
	<a href={link('/')} aria-current={page.route.id === '/' ? 'page' : undefined}>
		<Icon name="house" size={20} /><span>Home</span>
	</a>
	{#each NAV.slice(0, 2) as n (n.path)}
		<a href={link(n.path)} aria-current={current(n.path)}>
			<Icon name={n.icon} size={20} /><span>{n.label}</span>
		</a>
	{/each}
	<button type="button" onclick={() => (ui.paletteOpen = true)}>
		<Icon name="search" size={20} /><span>Search</span>
	</button>
</nav>

<CommandPalette />
<Toasts />

<style>
	.skip {
		position: absolute;
		left: 8px;
		top: -48px;
		z-index: 100;
		padding: 8px 12px;
		border-radius: var(--r-btn);
		background: var(--primary);
		color: var(--on-primary);
		font-weight: 600;
	}
	.skip:focus {
		top: 8px;
	}
	.top {
		position: sticky;
		top: 0;
		z-index: 20;
		height: var(--header-h);
		background: var(--surface);
		border-bottom: 1px solid var(--line);
	}
	.bar {
		height: 100%;
		display: flex;
		align-items: center;
		gap: var(--s-3);
	}
	.brand {
		display: inline-flex;
		align-items: center;
		gap: 10px;
		color: var(--text);
		text-decoration: none;
	}
	.brand:hover {
		text-decoration: none;
	}
	.word {
		font-weight: 700;
		font-size: 1.15rem;
		letter-spacing: -0.03em;
	}
	.brand.small .word {
		font-size: 1rem;
	}
	.nav {
		display: none;
		gap: 4px;
		margin-left: var(--s-3);
	}
	.nav a {
		padding: 8px 12px;
		border-radius: var(--r-btn);
		color: var(--muted);
		font-weight: 550;
		font-size: var(--fs-14);
	}
	.nav a:hover {
		color: var(--text);
		background: var(--tile);
		text-decoration: none;
	}
	.nav a[aria-current='page'] {
		color: var(--text);
		background: var(--tile);
	}
	.grow {
		flex: 1;
	}
	.search {
		display: none;
		align-items: center;
		gap: 8px;
		height: 38px;
		min-width: 220px;
		padding: 0 10px 0 12px;
		border-radius: var(--r-btn);
		border: 1px solid var(--line);
		background: var(--tile);
		color: var(--muted);
		font-size: var(--fs-14);
		cursor: pointer;
	}
	.search:hover {
		border-color: var(--line-strong);
		color: var(--text);
	}
	.search .ph {
		flex: 1;
		text-align: left;
	}
	.search kbd {
		font-size: var(--fs-12);
		padding: 2px 6px;
		border-radius: 6px;
		border: 1px solid var(--line);
	}
	.icon-btn {
		display: grid;
		place-items: center;
		flex-shrink: 0;
		width: 40px;
		height: 40px;
		border-radius: var(--r-btn);
		color: var(--muted);
	}
	.icon-btn:hover,
	.icon-btn[aria-current='page'] {
		color: var(--text);
		background: var(--tile);
	}
	@media (min-width: 800px) {
		.nav,
		.search {
			display: flex;
		}
	}
	@media (width < 480px), (800px <= width < 1000px) {
		.bar {
			gap: 6px;
			padding-inline: 10px;
		}
	}
	@media (800px <= width < 1000px) {
		.search {
			min-width: 0;
		}
		.search kbd {
			display: none;
		}
	}
	.update {
		position: fixed;
		z-index: 30;
		left: 50%;
		top: calc(var(--header-h) + 10px);
		translate: -50% 0;
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 8px 8px 8px 14px;
		border-radius: 999px;
		background: var(--surface);
		border: 1px solid var(--line-strong);
		box-shadow: var(--shadow-2);
		font-size: var(--fs-14);
		white-space: nowrap;
	}
	.update button {
		height: 32px;
		padding: 0 12px;
		border-radius: 999px;
		border: 0;
		background: var(--primary);
		color: var(--on-primary);
		font-weight: 600;
		cursor: pointer;
	}
	.update .later {
		width: 32px;
		padding: 0;
		display: grid;
		place-items: center;
		background: var(--tile);
		color: var(--muted);
	}
	main {
		min-height: calc(100dvh - var(--header-h) - 160px);
		padding-bottom: calc(var(--s-8) + 64px);
		outline: none;
	}
	@media (min-width: 800px) {
		main {
			padding-bottom: var(--s-8);
		}
	}
	.foot {
		border-top: 1px solid var(--line);
		padding: var(--s-6) 0 calc(var(--s-6) + 72px + env(safe-area-inset-bottom));
		font-size: var(--fs-14);
	}
	@media (min-width: 800px) {
		.foot {
			padding-bottom: var(--s-6);
		}
	}
	.cols {
		display: grid;
		gap: var(--s-5);
	}
	@media (min-width: 720px) {
		.cols {
			grid-template-columns: 1fr auto;
		}
	}
	.about {
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
		max-width: 420px;
	}
	.foot nav {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, auto));
		gap: 6px var(--s-6);
	}
	.foot nav a {
		min-height: 24px;
		color: var(--muted);
	}
	/* Fingers get 44 px targets in the header and footer. */
	@media (pointer: coarse) {
		.brand {
			min-height: 44px;
		}
		.icon-btn {
			width: 44px;
			height: 44px;
		}
		.foot nav a {
			display: flex;
			align-items: center;
			min-height: 44px;
		}
	}
	.foot nav a:hover {
		color: var(--text);
	}
	.legal {
		margin-top: var(--s-4);
		font-size: var(--fs-12);
	}
	.tabbar {
		position: fixed;
		z-index: 20;
		left: 0;
		right: 0;
		bottom: 0;
		display: grid;
		grid-template-columns: repeat(4, 1fr);
		padding-bottom: env(safe-area-inset-bottom);
		background: var(--surface);
		border-top: 1px solid var(--line);
	}
	.tabbar a,
	.tabbar button {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 2px;
		min-height: 56px;
		border: 0;
		background: none;
		color: var(--muted);
		font-size: 11px;
		font-weight: 550;
		text-decoration: none;
		cursor: pointer;
	}
	.tabbar [aria-current='page'] {
		color: var(--accent);
	}
	@media (min-width: 800px) {
		.tabbar {
			display: none;
		}
	}
</style>
