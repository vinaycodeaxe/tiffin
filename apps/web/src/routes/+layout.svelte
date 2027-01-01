<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { hasTranslation, isToolLocale } from '#lib/i18n/tool-pages.js';
	import '@fontsource-variable/geist';
	import '@fontsource-variable/geist-mono';
	import '@fontsource/atkinson-hyperlegible-next/400.css';
	import '@fontsource/atkinson-hyperlegible-next/700.css';
	import '../app.css';
	import { onMount } from 'svelte';
	import { dev, version } from '$app/env';
	import { onNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { keys } from '#lib/keys.svelte.js';
	import { categoryLinks, popularLinks } from '#lib/nav.js';
	import { offlineUpkeep } from '#lib/offline.js';
	import { assetUrl, link } from '#lib/paths.js';
	import { ledger } from '#lib/stores/ledger.svelte.js';
	import { install } from '#lib/stores/install.svelte.js';
	import { prefs } from '#lib/stores/prefs.svelte.js';
	import { shelf } from '#lib/stores/shelf.svelte.js';
	import { holdFiles } from '#lib/storage/held-files.js';
	import { tab } from '#lib/run/tab.svelte.js';
	import { ui } from '#lib/stores/ui.svelte.js';
	import { SITE } from '#lib/site.js';
	import TiffinMark from '#lib/ui/TiffinMark.svelte';
	import PrivacyMeter from '#lib/ui/PrivacyMeter.svelte';
	import LanguagePicker from '#lib/ui/LanguagePicker.svelte';
	import CommandPalette from '#lib/ui/CommandPalette.svelte';
	import SupportLink from '#lib/ui/SupportLink.svelte';
	import Toasts from '#lib/ui/Toasts.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	let waiting: ServiceWorker | null = null;
	let englishLink = false;

	// Wait for real navigations, never for hover preloads. Reusing the same tool route keeps
	// the files and ongoing work in memory while following a language link.
	onNavigate(({ from, to }) => {
		if (!from?.params || !to?.params || from.url.pathname === to.url.pathname) return;
		delete document.documentElement.dataset.back;
		const { lang, slug } = to.params;
		const restore = englishLink || isToolLocale(from.params.lang);
		englishLink = false;
		if (isToolLocale(lang) && slug && hasTranslation(slug))
			return prefs.selectLanguage(lang, false);
		if (isToolLocale(from.params.lang) && slug === from.params.slug) {
			englishLink = true;
			return prefs.selectLanguage('en', false);
		}
		if (restore) return prefs.restoreLanguage();
	});

	$effect(() => holdFiles(shelf.items));

	onMount(() => {
		const root = document.documentElement;
		// Signals that the app is interactive (used by end-to-end tests).
		root.dataset.ready = 'true';
		const start = performance.now();
		// The page's task from before a refresh can take a moment longer (app.html).
		void Promise.resolve(tab.back)
			.then((shown) => shown?.())
			.then(() => {
				const { back } = root.dataset;
				delete root.dataset.back;
				// It has changed the height of what's above. Later than that, somebody may have scrolled by themselves.
				if (back && performance.now() - start < 1000)
					scrollTo({ top: Number(back), behavior: 'instant' });
			});
		prefs.apply();
		keys.init();
		if (!isToolLocale(page.params.lang)) void prefs.restoreLanguage();
		ledger.start();
		install.init();
		void shelf.load();
		// Later, as the tabs of a browser that was closed can all come back at once.
		setTimeout(() => void tidyWork().catch(() => {}), 20_000);
		offerToAssistant();
		if (!dev) void registerServiceWorker();
		// The page is there before its scripts, so somebody may have pressed a button already.
		window.early?.();
	});

	/** Deletes what closed tabs have left behind: large results, and files for after a refresh. */
	async function tidyWork() {
		if (localStorage.getItem('tiffin:work'))
			await (await import('#lib/storage/work-files.js')).tidy();
	}

	/** A browser's own AI assistant can find and open tools here. Only browsers with one load the code for that. */
	function offerToAssistant() {
		try {
			const { toolManager } = window;
			const host = toolManager ?? document.modelContext ?? navigator.modelContext;
			if (!host) return;
			const offered = import('#lib/assistant.js')
				.then(({ offerTools }) => offerTools(host, host === toolManager))
				.catch(() => {});
			host.waitForToolsUntil?.(offered);
		} catch {
			// This interface is still changing, and nothing else here depends on it.
		}
	}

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
			// Another tab has accepted it. Tasks here go on, and the offer comes back once they're over.
			if (tab.tasks?.precious) return void (ui.updateReady = true);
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
		ui.updateReady = false;
		if (waiting === navigator.serviceWorker.controller) location.reload();
		else waiting?.postMessage({ type: 'skip-waiting' });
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
	const themeAction = $derived(
		prefs.resolvedTheme === 'dark' ? tr('Switch to light theme') : tr('Switch to dark theme')
	);
	/** Marks the current section. Route IDs, unlike URLs, never include the base path. */
	const current = (path: string) => {
		const id = page.route.id ?? '';
		if (path === '/tools' && page.params.slug) return 'page';
		return id === path || id.startsWith(`${path}/`) ? 'page' : undefined;
	};
</script>

<svelte:head>
	<meta property="og:site_name" content={SITE.name} />
</svelte:head>

<a class="skip" href="#main">{tr('Skip to content')}</a>

<header class="top">
	<div class="container bar">
		<a href={link('/')} class="brand" aria-label={tr('{name} — home', { name: SITE.name })}>
			<TiffinMark size={28} />
			<span class="word">Tiffin</span>
		</a>
		<nav class="nav" aria-label={tr('Main')}>
			{#each NAV as n (n.path)}
				<a href={link(n.path)} aria-current={current(n.path)}>{tr(n.label)}</a>
			{/each}
		</nav>
		<span class="grow"></span>
		<button
			type="button"
			class="search"
			onclick={() => (ui.paletteOpen = true)}
			title={tr('Search tools…')}
			aria-keyshortcuts="Meta+K Control+K /"
		>
			<Icon name="search" size={16} />
			<span class="ph">{tr('Search tools…')}</span>
			{#if keys.combo('K')}<kbd class="mono">{keys.combo('K')}</kbd>{/if}
		</button>
		{#if tab.TaskCenter}<tab.TaskCenter />{/if}
		<PrivacyMeter />
		<LanguagePicker />
		<!-- Phones follow the device; Settings has the choice. -->
		<button
			type="button"
			class="icon-btn theme"
			aria-label={themeAction}
			title={themeAction}
			onclick={() => prefs.toggleTheme()}
		>
			<Icon name="sun" />
			<Icon name="moon" />
		</button>
		{#if page.route.id === '/' && !prefs.calm}
			<SupportLink header />
		{/if}
		<a
			class="icon-btn"
			href={link('/settings')}
			aria-label={tr('Settings')}
			aria-current={current('/settings')}
		>
			<Icon name="settings" size={20} />
		</a>
	</div>
</header>

<!-- Not while a task is at work, or has made something that's only here. -->
{#if ui.updateReady && !tab.tasks?.precious}
	<div class="update" role="status">
		<Icon name="sparkles" size={16} />
		<span>{tr('A new version of Tiffin is ready.')}</span>
		<button type="button" onclick={applyUpdate}>{tr('Refresh')}</button>
		<button
			type="button"
			class="later"
			onclick={() => (ui.updateReady = false)}
			aria-label={tr('Later')}
		>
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
				{tr(
					"Your files never leave your device. Every tool runs in your browser, and tools you've used work offline."
				)}
			</p>
		</div>
		{#each [{ id: 'foot-tools', title: 'Tools', links: categoryLinks }, { id: 'foot-popular', title: 'Popular tools', links: popularLinks }] as group (group.id)}
			<nav class="narrow" aria-labelledby={group.id}>
				<h2 id={group.id}>{tr(group.title)}</h2>
				{#each group.links as l (l.path)}<a href={link(l.path)}>{tr(l.title)}</a>{/each}
			</nav>
		{/each}
		<nav class="narrow" aria-label={tr('Footer')}>
			<h2>{SITE.name}</h2>
			<a href={link('/tools')}>{tr('All tools')}</a>
			<a href={link('/recipes')}>{tr('Recipes')}</a>
			<a href={link('/privacy')}>{tr('Privacy center')}</a>
			<a href={link('/settings')}>{tr('Settings & offline')}</a>
			<a href={link('/about')}>{tr('About & licences')}</a>
			{#if SITE.source}<a href={SITE.source} rel="noopener noreferrer">{tr('Source code')}</a>{/if}
			<span class="wide"><SupportLink /></span>
		</nav>
	</div>
	<p class="container legal muted">
		{tr('{value} No accounts, no ads, no tracking, no uploads.', {
			value: SITE.source ? tr('Free and open source (AGPL-3.0).') : tr('Free to use.')
		})}
	</p>
	{#if prefs.showUpdated}
		<p class="container legal muted">
			{tr('Last updated:')}
			{#if updated}
				<time datetime={updated.toISOString()}>
					{updated.toLocaleString(language.current, {
						dateStyle: 'medium',
						timeStyle: 'long'
					})}
				</time>
			{:else}
				{!ledger.online
					? tr('offline')
					: updated === null
						? tr('unavailable for this version')
						: '…'}
			{/if}
		</p>
	{/if}
</footer>

<nav class="tabbar" aria-label={tr('Quick links')}>
	<a href={link('/')} aria-current={page.route.id === '/' ? 'page' : undefined}>
		<Icon name="house" size={20} /><span>{tr('Home')}</span>
	</a>
	{#each NAV.slice(0, 2) as n (n.path)}
		<a href={link(n.path)} aria-current={current(n.path)}>
			<Icon name={n.icon} size={20} /><span>{tr(n.label)}</span>
		</a>
	{/each}
	<button type="button" onclick={() => (ui.paletteOpen = true)}>
		<Icon name="search" size={20} /><span>{tr('Search')}</span>
	</button>
</nav>

<CommandPalette />
<Toasts />

<style>
	.skip {
		position: absolute;
		inset-inline-start: 8px;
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
		--font-mono: var(--font-label-mono);
		height: 100%;
		display: flex;
		align-items: center;
		gap: var(--s-2);
	}
	.bar .brand,
	.nav {
		flex: none;
		white-space: nowrap;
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
		margin-inline-start: var(--s-2);
	}
	.nav a {
		display: flex;
		align-items: center;
		min-height: 40px;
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
		justify-content: center;
		gap: 8px;
		height: 38px;
		flex: 0 1 220px;
		min-width: 44px;
		container-type: inline-size;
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
		text-align: start;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.search kbd {
		font-size: var(--fs-12);
		padding: 2px 6px;
		border-radius: 6px;
		border: 1px solid var(--line);
	}
	/* Reserve space for the brand and translated navigation before the optional shortcut. */
	@container (width < 145px) {
		.search kbd {
			display: none;
		}
	}
	@container (width < 95px) {
		.search .ph {
			position: absolute;
			width: 1px;
			height: 1px;
			clip-path: inset(50%);
		}
	}
	.icon-btn {
		display: grid;
		place-items: center;
		flex-shrink: 0;
		cursor: pointer;
		border: none;
		background: none;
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
	/* The pre-paint script sets the theme before hydration. Keep both SVG trees stable. */
	:global([data-theme='dark']) .icon-btn :global(.lucide-moon),
	:global([data-theme='light']) .icon-btn :global(.lucide-sun) {
		display: none;
	}
	@media (min-width: 800px) {
		.nav,
		.search {
			display: flex;
		}
	}
	@media (width < 600px), (800px <= width < 1100px) {
		.bar {
			gap: 2px;
			padding-inline: 8px;
		}
	}
	@media (width < 600px) {
		.bar {
			padding-inline-start: var(--s-4);
		}
		.theme {
			display: none;
		}
	}
	@media (width < 375px), (800px <= width < 940px) {
		.bar .word {
			display: none;
		}
	}
	@media (800px <= width < 1100px) {
		.search {
			height: 44px;
			padding: 0;
			flex: none;
		}
		.nav a {
			padding-inline: 6px;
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
		width: max-content;
		max-width: calc(100% - 16px);
		flex-wrap: wrap;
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
		padding-bottom: var(--s-7);
		outline: none;
	}
	@media (min-width: 800px) {
		main {
			padding-bottom: var(--s-8);
		}
	}
	/* Its end stays clear of the tab bar on phones. */
	.foot {
		border-top: 1px solid var(--line);
		padding: var(--s-5) 0 calc(var(--s-4) + 57px + env(safe-area-inset-bottom));
		background: color-mix(in srgb, var(--surface) 55%, var(--bg));
		font-size: var(--fs-14);
	}
	@media (min-width: 800px) {
		.foot {
			padding: var(--s-7) 0 var(--s-6);
		}
	}
	.cols {
		display: grid;
		gap: var(--s-4);
	}
	.about {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--s-2);
		max-width: 420px;
	}
	.foot h2 {
		grid-column: 1 / -1;
		font-size: var(--fs-14);
		letter-spacing: -0.01em;
	}
	.foot nav {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		align-content: start;
		gap: 0 var(--s-2);
	}
	.wide {
		grid-column: span 2;
	}
	.foot nav a {
		display: flex;
		align-items: center;
		min-height: 32px;
		padding-block: 4px;
		line-height: var(--lines, 1.3);
		color: var(--muted);
	}
	@media (min-width: 720px) {
		.cols {
			grid-template-columns: repeat(3, minmax(0, 1fr));
			gap: var(--s-6);
		}
		.about {
			grid-column: 1 / -1;
		}
		.foot nav {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		.foot h2 {
			margin-block-end: var(--s-1);
		}
	}
	@media (min-width: 1040px) {
		.cols {
			grid-template-columns: minmax(0, 1.1fr) minmax(0, 1.2fr) minmax(0, 1.3fr) minmax(0, 1.3fr);
		}
		.about {
			grid-column: auto;
			padding-inline-end: var(--s-5);
		}
	}
	/* Fingers get 44 px targets in the header and footer. */
	@media (pointer: coarse) {
		.brand,
		.nav a,
		.search {
			min-width: 44px;
			min-height: 44px;
			justify-content: center;
		}
		.icon-btn {
			width: 44px;
			height: 44px;
		}
		.foot nav a {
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
		/* A long word, like “Recipes” in Tamil, takes some room from the others rather than break. */
		grid-template-columns: repeat(4, minmax(min-content, 1fr));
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
		text-align: center;
		/* The page allows a break anywhere, and then the grid can't tell how much room a word needs. */
		overflow-wrap: normal;
		padding-inline: 2px;
		min-width: 0;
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
