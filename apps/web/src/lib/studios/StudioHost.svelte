<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, onMount, tick, untrack } from 'svelte';
	import { browser } from '$app/env';
	import type { TFile, ToolMeta } from '@tiffin/core';
	import { link } from '#lib/paths.js';
	import { holdFiles } from '#lib/storage/held-files.js';
	import { shelf } from '#lib/stores/shelf.svelte.js';
	import { ui } from '#lib/stores/ui.svelte.js';
	import Icon from '#lib/ui/Icon.svelte';
	import type { StudioComponent } from './loaders';

	interface Props {
		tool: ToolMeta;
		/** The studio's files (studio-code.server.ts). */
		code: string[];
		/** How tall the studio opens on a phone and on a laptop, in px (heights.json). */
		heights?: number[];
		/** What the tool does: something to read while it loads, and the page's main content at first paint. */
		about: string;
	}
	let { tool, code, heights, about }: Props = $props();

	// All of them at once, while the page is still starting. Otherwise a phone waits for one trip after another.
	if (browser)
		for (const file of untrack(() => code)) {
			if (document.querySelector(`link[href$="${file}"]`)) continue;
			const early = document.createElement('link');
			const style = file.endsWith('.css');
			early.rel = style ? 'preload' : 'modulepreload';
			early.as = style ? 'style' : 'script';
			// As Vite asks for them, or they'd come twice.
			early.crossOrigin = '';
			early.href = link(`/_app/immutable/${file}`);
			document.head.append(early);
		}

	let Studio = $state<StudioComponent | null>(null);
	let files = $state.raw<TFile[]>([]);
	let failed = $state(false);
	/** The placeholder is there, until the studio has loaded and settled. */
	let waiting = $state(true);
	let settling = $state(false);
	/** The studio may use its files for as long as it's there. */
	let release: (() => void) | undefined;
	onDestroy(() => release?.());

	function takeFiles() {
		const picked = files;
		files = [];
		return picked;
	}

	/** Waits for something that the studio can do without, but not long. */
	const briefly = (wanted: Promise<unknown>) =>
		Promise.race([wanted.catch(() => {}), new Promise((done) => setTimeout(done, 1500))]);

	/**
	 * For a studio whose first look depends on something it reads first, such as saved notes. The placeholder stays until
	 * then, so the page doesn't move twice. If it takes long, the studio shows as it is.
	 */
	function settle(reading: Promise<unknown>) {
		settling = true;
		void briefly(reading).then(() => (settling = waiting = false));
	}

	onMount(async () => {
		files = ui.takeTemporary(tool.id);
		if (!files.length && !tool.temporary && ui.handoff.length) {
			files = shelf.get(ui.handoff);
			ui.handoff = [];
		}
		release = holdFiles(files);
		try {
			const { loaders } = await import('./loaders');
			const found = await loaders[tool.ui ?? '']?.();
			// On a first visit in another language, its texts come just after the tool. With them, the tool appears once,
			// rather than changing under somebody's hands.
			await briefly(language.selection);
			if (found) Studio = found.default;
			else failed = true;
		} catch {
			failed = true;
		}
		// On mount, the studio may ask to wait.
		await tick();
		waiting = settling;
	});
</script>

{#if Studio}
	<div class="studio" class:settling>
		<Studio
			{tool}
			{files}
			{takeFiles}
			{settle}
			mode={tool.mode}
			accept={tool.accepts}
			maxFiles={tool.maxFiles}
		/>
	</div>
{:else if failed}
	<div class="card state" role="alert">
		<Icon name="triangle-exclamation-point" size={24} />
		<p>
			{tr("This studio couldn't load. Try again online, or download the tool code here:")}
			<a href={link('/settings')}>{tr('Settings & offline')}</a>
		</p>
	</div>
{/if}
{#if waiting}
	<div
		class="card state skeleton"
		style:--phone={heights && `${heights[0]}px`}
		style:--laptop={heights && `${heights[1]}px`}
		aria-busy="true"
		aria-label={tr('Loading {title}', { title: tr(tool.title) })}
	>
		<p>{about}</p>
		<span></span><span></span><span></span>
	</div>
{/if}

<style>
	.studio {
		display: contents;
	}
	.settling {
		display: none;
	}
	.state {
		padding: var(--s-6);
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--s-3);
		text-align: center;
		color: var(--muted);
	}
	/* As tall as the studio will be, so the text below doesn't move. Without a number, that text starts off screen. */
	.skeleton {
		height: var(--phone, 100vh);
		align-items: stretch;
		justify-content: flex-start;
		padding: var(--s-4);
		overflow: hidden;
		text-align: start;
		container-type: size;
	}
	.skeleton > * {
		flex: none;
	}
	.skeleton p {
		max-inline-size: 65ch;
	}
	/* Below a low tool, the text on the first screen already says the same. */
	@container (height < calc(100svh - 500px)) {
		.skeleton p {
			display: none;
		}
	}
	@media (width >= 600px) {
		.skeleton {
			height: calc((var(--phone, 100vh) + var(--laptop, 100vh)) / 2);
			padding: var(--s-5);
		}
	}
	@media (width >= 960px) {
		.skeleton {
			height: var(--laptop, 100vh);
		}
	}
	/* Nothing will come. The text below follows the header. */
	@media (scripting: none) {
		.skeleton {
			display: none;
		}
	}
	.skeleton span {
		display: block;
		height: 44px;
		border-radius: var(--r-input);
		background: linear-gradient(90deg, var(--tile) 0%, var(--tile-hover) 50%, var(--tile) 100%);
		background-size: 200% 100%;
		animation: shimmer 1.4s linear infinite;
	}
	.skeleton span:nth-of-type(2) {
		height: 180px;
	}
	.skeleton span:nth-of-type(3) {
		width: 40%;
	}
	@keyframes shimmer {
		to {
			background-position: -200% 0;
		}
	}
</style>
