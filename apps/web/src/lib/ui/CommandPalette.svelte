<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { tick } from 'svelte';
	import { keys } from '#lib/keys.svelte.js';
	import { link } from '#lib/paths.js';
	import { catalogue, type Catalogue } from '#lib/catalogue.js';
	import { recipes } from '#lib/stores/recipes.svelte.js';
	import { ui } from '#lib/stores/ui.svelte.js';
	import Button from './Button.svelte';
	import Icon from './Icon.svelte';

	interface Item {
		kind: 'tool' | 'recipe' | 'page';
		title: string;
		sub: string;
		icon: string;
		href: string;
		/** A tool's category, for its colour. */
		category?: string;
	}

	const PAGES: Item[] = [
		{
			kind: 'page',
			title: 'All tools',
			sub: 'Browse every tool',
			icon: 'layout-grid',
			href: link('/tools')
		},
		{
			kind: 'page',
			title: 'Recipes',
			sub: 'One-click workflows',
			icon: 'layers',
			href: link('/recipes')
		},
		{
			kind: 'page',
			title: 'New recipe',
			sub: 'Stack tools into a workflow',
			icon: 'plus',
			href: link('/recipes/new')
		},
		{
			kind: 'page',
			title: 'Privacy center',
			sub: 'See exactly what leaves your device',
			icon: 'shield',
			href: link('/privacy')
		},
		{
			kind: 'page',
			title: 'Settings & offline packs',
			sub: 'Theme, calm mode, downloads',
			icon: 'settings',
			href: link('/settings')
		}
	];

	let q = $state('');
	let active = $state(0);
	// Tool search needs the whole catalogue: loaded the first time the palette opens.
	let cat = $state.raw<Catalogue | null>(null);
	let failed = $state(false);
	function load() {
		failed = false;
		return catalogue()
			.then((c) => (cat = c))
			.catch(() => (failed = true));
	}
	$effect(() => {
		if (ui.paletteOpen && !cat) void load();
	});
	let input: HTMLInputElement | undefined = $state();
	let dialog: HTMLDialogElement | undefined = $state();
	let list: HTMLUListElement | undefined = $state();

	const pages = $derived(
		PAGES.map((item) => ({
			...item,
			title: tr(item.title),
			sub: tr(item.sub),
			english: `${item.title} ${item.sub}`
		}))
	);
	const results = $derived.by((): Item[] => {
		const query = q.trim().toLowerCase();
		const catalogueHits =
			cat?.searchCatalogue(query, query ? 12 : 8, language.messages?.lookup, recipes.items) ?? [];
		const items = catalogueHits.map((hit): Item => {
			if (hit.kind === 'tool') {
				const t = hit.tool;
				return {
					kind: 'tool',
					title: tr(t.title),
					sub: tr(t.summary),
					icon: t.icon,
					category: t.category,
					href: cat!.toolHref(t, page.params.lang)
				};
			}
			const r = hit.recipe;
			const count = r.steps.length;
			const label = r.heading
				? tr(count === 1 ? '{count} step' : '{count} steps', { count })
				: count === 1
					? tr('Yours')
					: tr('Your recipe · {count} steps', { count });
			return {
				kind: 'recipe',
				title: r.heading ? tr(r.name) : r.name,
				sub: r.heading
					? `${label} · ${tr(r.heading)}`
					: [label, ...r.steps.map((s) => tr(s.title))].join(' · '),
				icon: r.icon,
				href: link(r.heading ? `/recipes/${r.id}` : `/recipes/run?id=${r.id}`)
			};
		});
		const matches = (item: Item & { english: string }) =>
			`${item.title} ${item.sub} ${item.english}`.toLowerCase().includes(query);
		const pageHits = query ? pages.filter(matches) : pages.slice(0, 2);
		return [...items, ...pageHits];
	});

	$effect(() => {
		void q;
		active = 0;
		if (list) list.scrollTop = 0;
	});

	$effect(() => {
		if (!dialog) return;
		if (ui.paletteOpen && !dialog.open) {
			dialog.showModal();
			q = '';
			void tick().then(() => input?.focus());
		} else if (!ui.paletteOpen && dialog.open) dialog.close();
	});

	function onKey(e: KeyboardEvent) {
		if (!ui.paletteOpen && (e.target as Element)?.closest?.('dialog')) return;
		if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
			e.preventDefault();
			ui.paletteOpen = !ui.paletteOpen;
		} else if (
			e.key === '/' &&
			!ui.paletteOpen &&
			!(e.target as HTMLElement)?.closest('input, textarea, select, [contenteditable]')
		) {
			e.preventDefault();
			ui.paletteOpen = true;
		}
	}

	function choose(item: Item | undefined) {
		if (!item) return;
		ui.paletteOpen = false;
		void goto(item.href);
	}

	function listKey(e: KeyboardEvent) {
		if (e.isComposing) return;
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			const step = e.key === 'ArrowDown' ? 1 : -1;
			active = (active + step + results.length) % Math.max(results.length, 1);
			list?.children.item(active)?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
		} else if (e.key === 'Enter') {
			e.preventDefault();
			if (cat) choose(results[active]);
			// Typed faster than the catalogue arrived (or it failed: retry): open the best match once it's in,
			// unless the palette was closed meanwhile.
			else
				void load()
					.then(() => tick())
					.then(() => cat && ui.paletteOpen && choose(results[active]));
		}
	}
</script>

<svelte:window onkeydown={onKey} />

<dialog
	bind:this={dialog}
	class="palette"
	aria-label={tr('Search tools and recipes')}
	onclose={() => (ui.paletteOpen = false)}
	onclick={(e) => e.target === dialog && (ui.paletteOpen = false)}
>
	{#if ui.paletteOpen}
		<div class="box">
			<div class="search">
				<Icon name="search" size={18} />
				<input
					bind:this={input}
					bind:value={q}
					dir="auto"
					onkeydown={listKey}
					placeholder={tr('Search tools, recipes and settings…')}
					aria-label={tr('Search')}
					role="combobox"
					aria-expanded="true"
					aria-controls="palette-list"
					aria-activedescendant={results[active] ? `pal-${active}` : undefined}
					autocomplete="off"
					autocorrect="off"
					autocapitalize="off"
					spellcheck="false"
				/>
				{#if q}
					<Button
						variant="ghost"
						icon="x"
						aria-label={tr('Clear search')}
						onclick={() => {
							q = '';
							input?.focus();
						}}
					/>
				{:else}
					<kbd>esc</kbd>
				{/if}
			</div>
			<ul bind:this={list} id="palette-list" role="listbox" aria-label={tr('Search results')}>
				{#each results as r, i (r.href)}
					<!-- Keyboard selection is handled on the combobox input (aria-activedescendant). -->
					<!-- svelte-ignore a11y_click_events_have_key_events -->
					<li
						id="pal-{i}"
						role="option"
						aria-selected={i === active}
						class:active={i === active}
						data-cat={r.category}
						onpointermove={() => (active = i)}
						onclick={() => choose(r)}
					>
						<span class="symbol"><Icon name={r.icon} size={18} /></span>
						<span class="txt">
							<span class="t">{r.title}</span>
							<span class="s" class:steps={r.kind === 'recipe'}>{r.sub}</span>
						</span>
						<span class="kind mono">
							{r.kind === 'tool' ? tr('tool') : r.kind === 'recipe' ? tr('recipe') : tr('page')}
						</span>
					</li>
				{/each}
			</ul>
			<p class="status" role="status">
				{#if failed}
					{tr("Couldn't load the tool list. Check your connection, then press Enter to try again.")}
				{:else if !cat}
					{tr('Loading tools…')}
				{:else if !results.length}
					{tr('No matches. Try “compress”, “heic”, “sign” or “zip”.')}
				{/if}
			</p>
			<footer class="mono">
				<span><kbd>↑</kbd><kbd>↓</kbd> {tr('move')}</span><span>
					<kbd>↵</kbd>
					{tr('open')}
				</span>
				{#if keys.combo('K')}<span><kbd>{keys.combo('K')}</kbd> {tr('toggle')}</span>{/if}
			</footer>
		</div>
	{/if}
</dialog>

<style>
	.palette {
		--font-mono: var(--font-label-mono);
		padding: 0;
		border: 0;
		background: transparent;
		width: min(640px, calc(100vw - 24px));
		max-height: min(560px, 80vh);
		margin: 12vh auto auto;
		overflow: visible;
	}
	.palette::backdrop {
		background: rgb(0 0 0 / 0.5);
		backdrop-filter: blur(3px);
	}
	.box {
		display: flex;
		flex-direction: column;
		max-height: min(560px, 80vh);
		border-radius: 18px;
		background: var(--glass);
		backdrop-filter: blur(20px) saturate(150%);
		border: 1px solid var(--line-strong);
		box-shadow: var(--shadow-2);
		overflow: hidden;
		animation: open 180ms var(--ease) both;
	}
	@keyframes open {
		from {
			opacity: 0;
			transform: translateY(-6px) scale(0.985);
		}
	}
	.search {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 0 16px;
		border-bottom: 1px solid var(--line);
		color: var(--muted);
	}
	.search input {
		flex: 1;
		min-inline-size: 0;
		min-height: 56px;
		border: 0;
		background: transparent;
		color: var(--text);
		font-size: var(--fs-16);
		outline: none;
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 6px;
		overflow: auto;
	}
	li {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 10px 12px;
		border-radius: 12px;
		cursor: pointer;
	}
	li.active {
		background: var(--tile-hover);
	}
	li .symbol {
		inline-size: 34px;
		block-size: 34px;
		border-radius: 10px;
	}
	.txt {
		display: grid;
		min-width: 0;
		flex: 1;
	}
	.t {
		font-weight: 600;
		font-size: var(--fs-14);
	}
	.s {
		color: var(--muted);
		font-size: var(--fs-12);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.steps {
		white-space: normal;
	}
	.kind {
		max-inline-size: 28%;
		font-size: 11px;
		color: var(--muted);
		text-transform: uppercase;
		letter-spacing: 0.06em;
	}
	.status {
		margin: 0;
		padding: 0 18px;
		color: var(--muted);
		font-size: var(--fs-14);
	}
	.status:not(:empty) {
		padding-block: 4px 16px;
	}
	kbd {
		font-family: var(--font-mono);
		font-size: 11px;
		padding: 2px 6px;
		border-radius: 6px;
		border: 1px solid var(--line);
		background: var(--tile);
		color: var(--muted);
	}
	footer {
		display: flex;
		flex-wrap: wrap;
		gap: 16px;
		padding: 8px 16px;
		border-top: 1px solid var(--line);
		font-size: 11px;
		color: var(--muted);
	}
	footer kbd {
		margin-inline-end: 4px;
	}
	@media (max-width: 560px) {
		footer {
			display: none;
		}
		.palette {
			margin-top: 8px;
		}
	}
</style>
