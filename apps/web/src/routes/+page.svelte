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
	import Checks from '#lib/home/Checks.svelte';
	import Example from '#lib/home/Example.svelte';
	import Goals from '#lib/home/Goals.svelte';
	import MagicDrop from '#lib/home/MagicDrop.svelte';
	import { recipeIcon } from '#lib/recipes/icons.js';
	import PublicHead from '#lib/ui/PublicHead.svelte';
	import RecipeCard from '#lib/ui/RecipeCard.svelte';
	import ToolList from '#lib/ui/ToolList.svelte';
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
	const popular = $derived(
		data.featured
			.filter((t) => !pinned.some((p) => p.id === t.id) && !recent.some((r) => r.id === t.id))
			.slice(0, 8)
	);
	const mine = $derived(
		cat
			? [...recipes.items]
					.sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updated - a.updated)
					.slice(0, 3)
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
	{#if !dropped.length}<Checks />{/if}
</section>

{#if !dropped.length}
	{#if pinned.length || recent.length || unavailable}
		<section class="container block" aria-labelledby="yours-h">
			<div class="section-head"><h2 id="yours-h">{tr('Your tools')}</h2></div>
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
								<a href={t.href} data-cat={t.category}>
									<Icon name={t.icon} size={16} />
									{tr(t.title)}
								</a>
							{/each}
						</div>
					</section>
				{/if}
			{/each}
		</section>
	{/if}

	{#if checklists.length || storageError}
		<section class="container block" aria-labelledby="checks-h">
			<div class="card checks">
				<h2 id="checks-h">{tr('Saved requirements · no files')}</h2>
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
				{#if storageError}<p role="status" class="muted">{tr(storageError)}</p>{/if}
			</div>
		</section>
	{/if}

	<div class="container block start">
		<Goals goals={data.goals} />
		<Example href={data.sampleHref} />
	</div>

	<section class="container block" aria-labelledby="tools-h">
		<div class="section-head">
			<h2 id="tools-h">{tr('Popular tools')}</h2>
			<a href={link('/tools')} class="see-all">
				{tr('All {total} tools', { total })}<Icon name="arrow-right" size={16} />
			</a>
		</div>
		<ToolList tools={popular} pairs columns={4} />
	</section>

	<section class="container block" aria-labelledby="cats-h">
		<div class="section-head"><h2 id="cats-h">{tr('Categories')}</h2></div>
		<ul class="cats links narrow">
			{#each data.categories as c (c.id)}
				<li>
					<a class="card" data-cat={c.id} href={c.href}>
						<span class="symbol"><Icon name={c.icon} size={20} /></span>
						<strong>{tr(c.title)}</strong>
						<span class="muted">{tr('{count} tools', { count: c.count })}</span>
					</a>
				</li>
			{/each}
		</ul>
	</section>

	<section class="container block" aria-labelledby="recipes-h">
		<div class="section-head">
			<h2 id="recipes-h">{tr('Recipes: many steps, one click')}</h2>
			<a href={link('/recipes')} class="see-all">
				{tr('All recipes')}<Icon name="arrow-right" size={16} />
			</a>
		</div>
		<div class="recipe-grid three">
			{#each mine as r (r.id)}
				<RecipeCard
					brief
					recipe={r}
					icon={recipeIcon(r.emoji)}
					steps={cat?.recipeSteps(r) ?? []}
					href={link(`/recipes/run?id=${r.id}`)}
					badge={tr('Yours')}
					meta={r.runs === 1 ? tr('1 run') : tr('{runs} runs', { runs: r.runs })}
				/>
			{/each}
			{#each data.starters.slice(0, data.starters.length - mine.length) as r (r.id)}
				<RecipeCard
					brief
					starter
					recipe={r}
					icon={r.icon}
					steps={r.steps}
					href={link(`/recipes/${r.id}`)}
					meta={tr(r.audience)}
				/>
			{/each}
		</div>
	</section>
{/if}

{#if showImpact}
	<section class="container block" aria-labelledby="impact-h">
		<div class="card impact">
			<h2 id="impact-h">
				{tr('Your impact')} <span class="muted small">{tr('· counted only in this browser')}</span>
			</h2>
			<dl>
				<div>
					<dt>{tr('Files handled')}</dt>
					<dd class="mono">{stats.data.files.toLocaleString(language.intl)}</dd>
				</div>
				<div>
					<dt>{tr('Kept off the cloud')}</dt>
					<dd class="mono"><bdi>{formatBytes(stats.data.keptLocal)}</bdi></dd>
				</div>
				<div>
					<dt>{tr('Space saved')}</dt>
					<dd class="mono"><bdi>{formatBytes(stats.data.saved)}</bdi></dd>
				</div>
				<div>
					<dt>{tr('Recipe runs')}</dt>
					<dd class="mono">{stats.data.recipeRuns.toLocaleString(language.intl)}</dd>
				</div>
			</dl>
		</div>
	</section>
{/if}

<section class="container block" aria-labelledby="how-h">
	<div class="card how">
		<span class="shield"><Icon name="shield-check" size={24} /></span>
		<div>
			<h2 id="how-h">{tr('How can it work without uploading?')}</h2>
			<p class="muted">
				{tr(
					'Your browser does the work. The site sends a tool to your device, so your file has no reason to leave it. The Privacy center counts every request the page makes, so you can check.'
				)}
			</p>
		</div>
		<Button href={link('/privacy')} icon="shield">{tr('See the proof')}</Button>
	</div>
</section>

<style>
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
		line-height: var(--lines, 1.06);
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
	@media (max-width: 719px) {
		.hero {
			padding-block: var(--s-4);
		}
		.intro {
			gap: var(--s-4);
		}
		.lede {
			font-size: var(--fs-14);
			margin-top: var(--s-2);
		}
		.proof {
			gap: var(--s-2) var(--s-3);
			margin-top: var(--s-2);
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
		margin-block-start: var(--s-5);
	}
	@media (width >= 720px) {
		.block {
			margin-block-start: var(--s-7);
		}
	}
	.start {
		display: grid;
		gap: var(--s-5);
	}
	@media (width >= 1040px) {
		.start {
			grid-template-columns: minmax(0, 2.15fr) minmax(0, 1fr);
			gap: var(--s-3);
		}
	}
	.checks {
		padding: var(--s-4);
	}
	.checks h2 {
		font-size: var(--fs-16);
	}
	.saved {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: var(--s-3);
		margin-block-start: var(--s-3);
		padding-block-start: var(--s-2);
		border-block-start: 1px solid var(--line);
		font-size: var(--fs-14);
	}
	.saved a {
		display: grid;
		flex: 1 1 200px;
		gap: 2px;
	}
	.personal {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-2);
	}
	.personal + .personal {
		margin-block-start: var(--s-3);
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
		flex: 1 1 250px;
		flex-wrap: wrap;
		gap: var(--s-2);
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
	.chips a:hover {
		border-color: var(--line-strong);
		background: var(--tile);
		text-decoration: none;
	}
	.chips a :global(svg) {
		flex: none;
		color: var(--cat);
	}
	@media (pointer: coarse) {
		.chips a {
			min-height: 44px;
		}
	}
	.cats {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: var(--s-2);
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.cats a {
		display: grid;
		justify-items: center;
		align-content: center;
		gap: 6px;
		block-size: 100%;
		padding: 10px 6px;
		color: var(--text);
		box-shadow: none;
		font-size: 0.8125rem;
		line-height: var(--lines, 1.25);
		text-align: center;
		transition: border-color var(--t-state) var(--ease);
	}
	.cats a:hover {
		border-color: color-mix(in srgb, var(--cat) 55%, var(--line));
		text-decoration: none;
	}
	.cats strong {
		font-weight: 600;
	}
	.cats .muted {
		display: none;
	}
	@media (width < 720px) {
		.cats .symbol {
			inline-size: 34px;
			block-size: 34px;
			border-radius: 10px;
		}
	}
	@media (width >= 720px) {
		.cats {
			grid-template-columns: repeat(4, minmax(0, 1fr));
			gap: var(--s-3);
		}
		.cats a {
			grid-template-columns: auto minmax(0, 1fr);
			justify-items: start;
			gap: 0 var(--s-3);
			padding: var(--s-3);
			text-align: start;
		}
		.cats .symbol {
			grid-row: 1 / 3;
		}
		.cats strong {
			align-self: end;
			font-size: 0.9375rem;
		}
		.cats .muted {
			display: block;
			align-self: start;
		}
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
		display: grid;
		gap: var(--s-3) var(--s-4);
		padding: var(--s-4);
	}
	.how h2 {
		font-size: var(--fs-20);
	}
	.how p {
		margin-block-start: var(--s-1);
		max-inline-size: 72ch;
		font-size: var(--fs-14);
	}
	.how > :global(.btn) {
		justify-self: start;
	}
	.shield {
		display: none;
		place-items: center;
		inline-size: 52px;
		block-size: 52px;
		border-radius: 14px;
		background: var(--local-soft);
		color: var(--local);
	}
	@media (width >= 720px) {
		.how {
			grid-template-columns: auto minmax(0, 1fr) auto;
			align-items: center;
			padding: var(--s-5);
		}
		.how p {
			font-size: var(--fs-16);
		}
		.shield {
			display: grid;
		}
	}
</style>
