<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { formatBytes, type TFile } from '@tiffin/core';
	import { link } from '#lib/paths.js';
	import { catalogue, type Catalogue } from '#lib/catalogue.js';
	import { SITE } from '#lib/site.js';
	import { prefs } from '#lib/stores/prefs.svelte.js';
	import { checklistKey, removeCode, savedCodes } from '#lib/stores/checklists.js';
	import { recipes } from '#lib/stores/recipes.svelte.js';
	import { stats } from '#lib/stores/stats.svelte.js';
	import MagicDrop from '#lib/home/MagicDrop.svelte';
	import PublicHead from '#lib/ui/PublicHead.svelte';
	import RecipeCard from '#lib/ui/RecipeCard.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const total = $derived(data.total);
	let dropped = $state.raw<TFile[]>([]);
	let checklists = $state.raw<{ code: string; title: string; summary?: () => string }[]>([]);
	let storageError = $state('');

	async function loadChecklists() {
		try {
			const codes = savedCodes();
			storageError = '';
			if (!codes.length) {
				checklists = [];
				return;
			}
			const { decodeChecklist, presets, roleNames, roles, ruleSummary } =
				await import('@tiffin/tools/lib/application');
			checklists = codes.map((code) => {
				const sheet = decodeChecklist(code);
				if (!sheet) return { code, title: 'Outdated checklist' };
				const summary = () =>
					roles
						.flatMap((role) => {
							const rule = sheet.rules[role];
							return rule ? [`${tr(roleNames[role])}: ${ruleSummary(rule, tr)}`] : [];
						})
						.join(' · ');
				return { code, title: presets[sheet.preset], summary };
			});
		} catch {
			storageError = 'Saved checklists are unavailable. You can still check files.';
		}
	}

	async function removeChecklist(code: string) {
		try {
			removeCode(code);
			await loadChecklists();
		} catch {
			storageError = 'Could not delete the checklist. Check your browser storage settings.';
		}
	}

	onMount(() => {
		void loadChecklists();
		function changed(event: StorageEvent) {
			if (!event.key || event.key === checklistKey) void loadChecklists();
		}
		window.addEventListener('storage', changed);
		return () => window.removeEventListener('storage', changed);
	});

	// Only the home page owns these fragments. Leave shared recipes and tool deep links alone.
	onMount(() => {
		function readMarker() {
			const { hash, search } = location;
			if (hash !== '#show-updated' && hash !== '#hide-updated') return;
			prefs.showUpdated = hash === '#show-updated';
			prefs.save();
			void goto(link(`/${search}`), { shallow: true, replace: true, reset: false });
		}
		readMarker();
		window.addEventListener('hashchange', readMarker);
		return () => window.removeEventListener('hashchange', readMarker);
	});

	// A first visit needs only the featured tools. Resolve personal shortcuts after hydration.
	let cat = $state.raw<Catalogue | null>(null);
	let unavailable = $state(false);
	$effect(() => {
		if (
			!cat &&
			(stats.data.pinnedTools.length || stats.data.recentTools.length || recipes.items.length)
		)
			void catalogue()
				.then((c) => (cat = c))
				.catch(() => (unavailable = true));
	});
	function cards(ids: string[]) {
		if (!cat) return [];
		const { registry, toolCard } = cat;
		return ids
			.map((id) => registry.get(id))
			.filter((t) => !!t)
			.map(toolCard);
	}
	const pinned = $derived(cards(stats.data.pinnedTools));
	const recent = $derived(
		cards(stats.data.recentTools.filter((id) => !stats.data.pinnedTools.includes(id))).slice(0, 4)
	);
	const featured = $derived(
		data.featured.filter(
			(t) => !pinned.some((p) => p.id === t.id) && !recent.some((r) => r.id === t.id)
		)
	);
	const mine = $derived(
		cat
			? [...recipes.items]
					.sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updated - a.updated)
					.slice(0, 2)
			: []
	);
	const showImpact = $derived(prefs.stats && !prefs.calm && stats.data.runs > 0);
	const description = $derived(
		`Compress a PDF with a 200 KB target, resize a photo or prepare a signature. ${total} free tools run on your device without uploading your files.`
	);
</script>

<PublicHead
	path="/"
	title={`${SITE.name} — ${tr(SITE.tagline)}`}
	socialTitle="Tiffin — your files never leave your device"
	{description}
/>

<section class="hero grid-bg">
	<div class="container" class:intro={!dropped.length}>
		<div class:visually-hidden={dropped.length > 0}>
			<h1>
				{#if language.current === 'en'}{tr('Quick fixes for')}
					<span>{tr('your files.')}</span>{:else}{tr('Quick fixes for your files.')}{/if}
			</h1>
			<p class="lede">
				{tr('Compress a PDF with a 200 KB target, resize a photo or convert audio. No uploads.')}
			</p>
			<ul class="proof" aria-label={tr('Guarantees')}>
				<li><Icon name="wifi-off" size={16} /> {tr('Works offline')}</li>
				<li><Icon name="zap" size={16} /> {tr('No sign-up')}</li>
				{#if SITE.source}<li><Icon name="git-branch" size={16} /> {tr('Open source')}</li>{/if}
			</ul>
		</div>
		<MagicDrop bind:dropped sampleHref={data.sampleHref} />
	</div>
</section>

{#if !dropped.length}
	<svg width="0" height="0" aria-hidden="true" style="position: absolute">
		<defs><g id="home-arrow"><Icon name="arrow-right" size={24} /></g></defs>
	</svg>
	{#snippet arrow(size: number)}
		<svg class="forward" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
			<use href="#home-arrow" />
		</svg>
	{/snippet}
	<section class="container block shortcuts" aria-labelledby="tools-h">
		<div class="head">
			<h2 id="tools-h">
				{pinned.length || recent.length ? tr('Your tools') : tr('Popular tools')}
			</h2>
			<a href={link('/tools')} class="see">
				{tr('All {total} tools', { total })}
				{@render arrow(16)}
			</a>
		</div>
		{#if unavailable}
			<p class="muted" role="status">
				{tr("Couldn't load your shortcuts and saved recipes. Try reloading the page.")}
			</p>
		{/if}
		{#each [{ title: 'Pinned', icon: 'pin', tools: pinned }, { title: 'Recent', icon: 'clock', tools: recent }] as group (group.title)}
			{#if group.tools.length}
				<section class="personal" aria-label={tr(group.title)}>
					<h3><Icon name={group.icon} size={16} /> {tr(group.title)}</h3>
					<div class="chips">
						{#each group.tools as t (t.id)}
							<a href={t.href}><Icon name={t.icon} size={16} /> {tr(t.title)}</a>
						{/each}
					</div>
				</section>
			{/if}
		{/each}
		{#if featured.length}
			<div class="quick">
				{#each featured.slice(0, 4) as t (t.id)}
					<a href={t.href} class="card">
						<span class="icon"><Icon name={t.icon} size={22} /></span>
						{@render arrow(18)}
						<strong>{tr(t.title)}</strong>
						<span class="summary">{tr(t.summary)}</span>
					</a>
				{/each}
			</div>
		{/if}
		{#if featured.length > 4}
			<div class="chips more-tools">
				{#each featured.slice(4) as t (t.id)}
					<a href={t.href}><Icon name={t.icon} size={16} /> {tr(t.title)}</a>
				{/each}
			</div>
		{/if}
		<p class="more muted">
			{tr('No file handy? Open')} <a href={data.puzzleHref}>{tr('Audio visualiser')}</a>
			{tr('and choose')}
			<strong>{tr('Try a puzzle')}</strong>
			{tr('to find a word in a spectrogram.')}
		</p>
	</section>

	<section class="container apply" aria-labelledby="apply-h">
		<div class="card">
			<h2 id="apply-h">{tr('Applying for a job or exam?')}</h2>
			<div class="chips">
				{#each data.applicants as t (t.id)}
					<a href={t.href}>
						<Icon name={t.icon} size={18} />{tr(t.title)}{@render arrow(16)}
					</a>
				{/each}
			</div>
			{#if checklists.length}
				<h3 class="eyebrow">{tr('Saved requirements · no files')}</h3>
				{#each checklists as entry, index (entry.code)}
					<div class="saved">
						{#if entry.summary}
							<a href={link(`/tools/application-file-checker#saved=${entry.code}`)}>
								<strong>{tr(entry.title)}</strong>
								<span class="muted">{entry.summary()}</span>
							</a>
						{:else}
							<span>{tr(entry.title)}</span>
						{/if}
						<Button
							size="sm"
							variant="ghost"
							icon="trash"
							aria-label={tr('Delete {title} {index}', {
								title: tr(entry.title),
								index: index + 1
							})}
							onclick={() => removeChecklist(entry.code)}
						>
							{tr('Delete')}
						</Button>
					</div>
				{/each}
			{/if}
			{#if storageError}<p role="status" class="muted">{tr(storageError)}</p>{/if}
		</div>
	</section>

	<section class="container block" aria-labelledby="recipes-h">
		<div class="head">
			<div>
				<h2 id="recipes-h">{tr('Recipes: many steps, one click')}</h2>
				<p class="muted sub">
					{tr(
						'Save a sequence of tools and reuse it on one file or a hundred. Share the steps as a link.'
					)}
				</p>
			</div>
			<Button href={link('/recipes/new')} icon="plus">{tr('New recipe')}</Button>
		</div>
		<div class="recipes">
			{#each mine as r (r.id)}
				<RecipeCard
					recipe={r}
					steps={cat?.recipeSteps(r) ?? []}
					href={link(`/recipes/run?id=${r.id}`)}
					badge={tr('Yours')}
					meta={r.runs === 1 ? tr('1 run') : tr('{runs} runs', { runs: r.runs })}
				/>
			{/each}
			{#each data.starters.slice(0, data.starters.length - mine.length) as r (r.id)}
				<RecipeCard
					starter
					recipe={r}
					steps={r.steps}
					href={link(`/recipes/${r.id}`)}
					meta={tr(r.audience)}
				/>
			{/each}
		</div>
		<p class="more">
			<a href={link('/recipes')}>{tr('All recipes')} {@render arrow(14)}</a>
		</p>
	</section>
{/if}

<section class="container block" aria-labelledby="cats-h">
	<h2 id="cats-h" class="head">{tr('Browse by kind')}</h2>
	<div class="cats">
		{#each data.categories as c (c.id)}
			<a class="cat card" href={link(`/tools#${c.id}`)}>
				<strong>{tr(c.title)}</strong>
				<span class="muted">{tr(c.blurb)}</span>
				<span class="mono count">{tr('{count} tools', { count: c.count })}</span>
			</a>
		{/each}
	</div>
</section>

{#if showImpact}
	<section class="container block" aria-labelledby="impact-h">
		<div class="card impact">
			<h2 id="impact-h">
				{tr('Your impact')} <span class="muted small">{tr('· counted only in this browser')}</span>
			</h2>
			<dl>
				<div>
					<dt>{tr('Files handled')}</dt>
					<dd class="mono">{stats.data.files.toLocaleString()}</dd>
				</div>
				<div>
					<dt>{tr('Kept off the cloud')}</dt>
					<dd class="mono">{formatBytes(stats.data.keptLocal)}</dd>
				</div>
				<div>
					<dt>{tr('Space saved')}</dt>
					<dd class="mono">{formatBytes(stats.data.saved)}</dd>
				</div>
				<div>
					<dt>{tr('Recipe runs')}</dt>
					<dd class="mono">{stats.data.recipeRuns.toLocaleString()}</dd>
				</div>
			</dl>
		</div>
	</section>
{/if}

<section class="container block" aria-labelledby="how-h">
	<div class="card how">
		<div>
			<h2 id="how-h">{tr('How can it work without uploading?')}</h2>
			<p class="muted">
				{tr('Tiffin downloads the tools to your device. In')}
				<a href={data.redactorHref}>
					{tr('Screen recording redactor')}
				</a>{tr(
					', you can hide a notification and mute a spoken name without uploading the clip. See the security policy and live request counter in the Privacy center.'
				)}
			</p>
		</div>
		<Button href={link('/privacy')} icon="shield">{tr('See the proof')}</Button>
	</div>
</section>

<style>
	:global([dir='rtl']) .forward {
		scale: -1 1;
	}
	.hero {
		border-bottom: 1px solid var(--line);
		padding-block: clamp(24px, 4vw, 56px);
		background-position: center top;
	}
	.intro {
		display: grid;
		align-items: center;
		text-align: center;
		gap: var(--s-5);
	}
	h1 {
		font-size: clamp(1.625rem, 8vw, var(--fs-48));
		letter-spacing: -0.045em;
		line-height: 1.06;
	}
	h1 span {
		color: var(--accent);
	}
	.lede {
		font-size: clamp(1rem, 1.6vw, 1.125rem);
		color: var(--muted);
		max-width: 44ch;
		margin: var(--s-3) auto 0;
	}
	.proof {
		list-style: none;
		margin: var(--s-4) 0 0;
		padding: 0;
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: var(--s-2) clamp(10px, 3vw, 20px);
		color: var(--muted);
		font-size: var(--fs-12);
	}
	.proof li {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.proof :global(svg) {
		color: var(--local);
	}
	@media (max-width: 380px), (max-width: 719px) and (max-height: 760px) {
		.hero {
			padding-block: var(--s-4);
		}
		.intro {
			gap: var(--s-4);
		}
		.lede {
			font-size: var(--fs-14);
		}
		.proof {
			gap: var(--s-2);
			margin-top: var(--s-3);
		}
	}
	@media (min-width: 880px) {
		.intro {
			grid-template-columns: 0.95fr 1.05fr;
			text-align: start;
			gap: var(--s-7);
		}
		h1 {
			font-size: clamp(2.75rem, 4.6vw, 3.75rem);
		}
		h1 span {
			display: block;
		}
		.lede {
			margin: var(--s-4) 0 0;
		}
		.proof {
			justify-content: start;
			font-size: var(--fs-14);
			margin-top: var(--s-5);
		}
	}
	.block {
		--font-mono: var(--font-label-mono);
		margin-top: var(--s-7);
	}
	.apply {
		margin-top: var(--s-5);
	}
	.apply .card,
	.saved {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: var(--s-3);
	}
	.apply .card {
		padding: var(--s-4);
		background: var(--local-soft);
	}
	.apply h2 {
		font-size: var(--fs-20);
	}
	.apply h3,
	.saved {
		width: 100%;
	}
	.apply .chips a {
		min-height: 44px;
		padding-inline: 10px;
		gap: 6px;
	}
	.saved {
		border-top: 1px solid var(--line);
		padding-top: 8px;
		font-size: var(--fs-14);
	}
	.saved a {
		display: grid;
		flex: 1 1 200px;
		gap: 2px;
	}
	.head {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: var(--s-3);
		flex-wrap: wrap;
		margin-bottom: var(--s-4);
	}
	h2 {
		font-size: clamp(var(--fs-20), 3vw, var(--fs-24));
	}
	.sub {
		max-width: 62ch;
		margin-top: 6px;
	}
	.see,
	.more a {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		min-height: 24px;
		font-weight: 600;
		font-size: var(--fs-14);
	}
	.more {
		margin-top: var(--s-3);
	}
	.shortcuts {
		margin-top: clamp(16px, 3vw, 36px);
	}
	.shortcuts .head {
		align-items: center;
		margin-bottom: var(--s-3);
	}
	.personal {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		margin-bottom: var(--s-3);
		gap: var(--s-2);
	}
	.personal h3 {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-width: 84px;
		color: var(--muted);
		font-size: var(--fs-14);
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-2);
	}
	.personal .chips {
		flex: 1 1 250px;
	}
	.chips a {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-height: 40px;
		padding: 4px 14px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--surface);
		color: var(--text);
		font-size: var(--fs-14);
		font-weight: 550;
	}
	.chips a :global(svg) {
		color: var(--muted);
		flex: none;
	}
	.personal a :global(svg) {
		color: var(--accent);
	}
	.more-tools {
		margin-top: var(--s-4);
	}
	.quick {
		display: grid;
		gap: var(--s-3);
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}
	.quick a {
		--tone: var(--accent);
		display: grid;
		grid-template-columns: 1fr auto;
		gap: 8px;
		align-content: start;
		align-items: center;
		padding: 14px;
		color: var(--muted);
		font-size: var(--fs-14);
		transition:
			border-color var(--t-state) var(--ease),
			background var(--t-state) var(--ease);
	}
	.quick a:nth-child(2) {
		--tone: var(--local);
	}
	.quick a:nth-child(3) {
		--tone: var(--warning);
	}
	.quick a:nth-child(4) {
		--tone: var(--focus);
	}
	.quick a:hover,
	.chips a:hover {
		border-color: var(--line-strong);
		background: var(--tile);
		text-decoration: none;
	}
	.quick .icon {
		display: grid;
		place-items: center;
		width: 38px;
		height: 38px;
		background: color-mix(in srgb, var(--tone) 12%, transparent);
		color: var(--tone);
		border-radius: var(--r-btn);
	}
	.quick strong {
		grid-column: 1 / -1;
		line-height: 1.25;
		color: var(--text);
		letter-spacing: -0.01em;
		font-weight: 650;
		hyphens: auto;
	}
	.summary {
		display: none;
	}
	@media (max-width: 380px), (max-width: 719px) and (max-height: 800px) {
		.quick {
			gap: var(--s-2);
		}
		.quick a {
			display: flex;
			padding: var(--s-2);
			min-height: 50px;
			overflow-wrap: anywhere;
		}
		.quick .icon {
			flex: none;
			width: 30px;
			height: 30px;
			border-radius: var(--r-input);
		}
		.quick a > :global(svg) {
			display: none;
		}
	}
	@media (max-width: 380px) {
		:global(html:not([lang='en'])) .quick a {
			flex-direction: column;
			align-items: start;
		}
	}
	@media (max-width: 719px) and (max-height: 680px) {
		.hero {
			padding-block: var(--s-3);
		}
		.intro {
			gap: var(--s-3);
		}
		.shortcuts {
			margin-top: var(--s-3);
		}
		.shortcuts .head {
			margin-bottom: var(--s-2);
		}
	}
	@media (min-width: 720px) {
		.quick {
			grid-template-columns: repeat(4, minmax(0, 1fr));
		}
		.quick a {
			padding: var(--s-4);
		}
		.quick strong {
			font-size: var(--fs-16);
		}
		.summary {
			display: block;
			grid-column: 1 / -1;
			line-height: 1.4;
		}
	}
	.recipes {
		display: grid;
		gap: var(--s-3);
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 280px), 1fr));
	}
	.cats {
		display: grid;
		gap: var(--s-3);
		grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
	}
	.cat {
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: var(--s-4);
		color: var(--text);
		box-shadow: none;
		transition: border-color var(--t-micro) var(--ease);
	}
	.cat:hover {
		border-color: var(--line-strong);
		text-decoration: none;
	}
	.cat .muted {
		font-size: var(--fs-14);
	}
	.count {
		margin-top: 6px;
		font-size: var(--fs-12);
		color: var(--accent);
	}
	.impact {
		padding: var(--s-5);
	}
	.impact h2 {
		font-size: var(--fs-20);
	}
	.small {
		font-size: var(--fs-14);
		font-weight: 500;
	}
	dl {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
		gap: var(--s-4);
		margin: var(--s-4) 0 0;
	}
	dt {
		color: var(--muted);
		font-size: var(--fs-14);
	}
	dd {
		margin: 4px 0 0;
		font-size: var(--fs-24);
		font-weight: 650;
		color: var(--local);
	}
	.how {
		padding: var(--s-5);
		display: flex;
		gap: var(--s-4);
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
	}
	.how > div {
		max-width: 70ch;
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
	}
	@media (pointer: coarse) {
		.see,
		.more a,
		.chips a {
			min-height: 44px;
		}
	}
</style>
