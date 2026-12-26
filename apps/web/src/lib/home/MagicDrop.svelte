<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { tick } from 'svelte';
	import { formatBytes, type TFile } from '@tiffin/core';
	import { link } from '#lib/paths.js';
	import { catalogue, type Catalogue } from '#lib/catalogue.js';
	import { keys } from '#lib/keys.svelte.js';
	import { toTFile } from '#lib/stores/shelf.svelte.js';
	import { toasts } from '#lib/stores/toasts.svelte.js';
	import { ui } from '#lib/stores/ui.svelte.js';
	import DropZone from '#lib/ui/DropZone.svelte';
	import FileThumb from '#lib/ui/FileThumb.svelte';
	import MoreStudios from '#lib/ui/MoreStudios.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Button from '#lib/ui/Button.svelte';
	import sunset from './sunset.svg';

	let { dropped = $bindable([]), sampleHref }: { dropped?: TFile[]; sampleHref?: string } =
		$props();
	let busy = $state(false);
	let flattenedFolder = $state(false);
	let artwork: HTMLImageElement | undefined = $state();
	let heading: HTMLHeadingElement | undefined = $state();
	/** Which tools take which files: the whole catalogue, loaded with the first drop. */
	let cat = $state.raw<Catalogue | null>(null);
	const suggestions = $derived(cat?.dropChoices(dropped, flattenedFolder));
	const shown = $derived(suggestions?.tools.slice(0, 9) ?? []);

	/** Pre-fill from the OS (file handler / share sheet). */
	export async function take(list: File[]) {
		if (list.length) await onfiles(list);
	}

	async function onfiles(list: File[], folder = false) {
		busy = true;
		try {
			const [added, c] = await Promise.all([
				Promise.all(list.map((f) => toTFile(f))),
				catalogue().catch(() => null)
			]);
			cat = c;
			flattenedFolder = folder;
			dropped = added;
			await tick();
			heading?.focus();
		} catch {
			toasts.show({
				kind: 'error',
				title: "Couldn't read the files",
				body: 'Try choosing them again.'
			});
		} finally {
			busy = false;
		}
	}

	/** Turn the illustration into a full-size JPEG only when asked. The normal tool does the rest. */
	async function trySample() {
		const image = artwork;
		if (!image || !sampleHref || busy) return;
		busy = true;
		try {
			await image.decode();
			const canvas = document.createElement('canvas');
			canvas.width = image.naturalWidth;
			canvas.height = image.naturalHeight;
			const ctx = canvas.getContext('2d');
			if (!ctx) throw new Error('Canvas unavailable');
			ctx.drawImage(image, 0, 0);
			const blob = await new Promise<Blob | null>((resolve) =>
				canvas.toBlob(resolve, 'image/jpeg', 0.97)
			);
			if (!blob) throw new Error('JPEG unavailable');
			if (image.isConnected)
				void ui.openWithFiles(
					sampleHref,
					[{ name: 'sample-sunset.jpg', type: blob.type, blob }],
					undefined,
					'sample'
				);
		} catch {
			toasts.show({
				kind: 'error',
				title: "Couldn't create the sample image",
				body: 'Try again or choose a file from your device.'
			});
		} finally {
			busy = false;
		}
	}

	const total = $derived(dropped.reduce((n, f) => n + f.blob.size, 0));
</script>

<div class="magic">
	{#if !dropped.length}
		<DropZone
			{onfiles}
			variant="hero"
			paste
			title={keys.combo('V') ? tr('Drop or paste files here') : tr('Add your files')}
		>
			{#snippet children(choose)}
				<div class="landing">
					<div class="art" aria-hidden="true">
						<span class="sheet"><Icon name="file-text" size={24} /></span>
						<img bind:this={artwork} src={sunset} alt="" draggable="false" />
						<span class="sound"><Icon name="audio-lines" size={24} /></span>
					</div>
					<div>
						<p class="title">
							<span class="mouse">{tr('Drop or paste files here')}</span>
							<span class="touch">{tr('Add your files')}</span>
						</p>
						<p class="hint muted" role="status">
							{busy ? tr('Preparing…') : tr("We'll suggest tools that fit.")}
						</p>
					</div>
					<div class="actions">
						<Button variant="primary" icon="folder-open" disabled={busy} onclick={choose}>
							{tr('Choose files')}
						</Button>
						{#if sampleHref}
							<Button
								icon="play"
								disabled={busy}
								onclick={trySample}
								title={tr('Try Compress image with the sunset illustration')}
							>
								{tr('Try a sample')}
							</Button>
						{/if}
					</div>
				</div>
			{/snippet}
		</DropZone>
	{:else}
		<section class="card picked" aria-labelledby="magic-h">
			<header>
				<div class="files">
					{#each dropped.slice(0, 5) as f, i (i)}<FileThumb file={f} size={40} />{/each}
					{#if dropped.length > 5}<span class="more mono">+{dropped.length - 5}</span>{/if}
				</div>
				<div class="meta">
					<h2 id="magic-h" tabindex="-1" bind:this={heading}>
						{tr('What should we do with {value}?', {
							value:
								dropped.length === 1
									? `“${dropped[0]!.name}”`
									: tr('{count} files', { count: dropped.length })
						})}
					</h2>
					<p class="muted mono small">
						{tr('{total} · still only on this device', { total: formatBytes(total) })}
					</p>
				</div>
				<Button size="sm" variant="ghost" icon="x" onclick={() => (dropped = [])}>
					{tr('Start over')}
				</Button>
			</header>

			{#if cat && suggestions?.repick.length}
				<section class="repick" aria-label={tr('Open a folder directly')}>
					<p>
						{tr(
							'Home lists individual files without folder paths. It can skip hidden or unreadable entries. Select individual files for a sequence. For a folder check or rename, open a tool and choose the folder there.'
						)}
					</p>
					<div class="actions">
						{#each suggestions.repick as tool (tool.id)}
							<Button size="sm" href={cat.toolHref(tool)}>{tr(tool.title)}</Button>
						{/each}
					</div>
				</section>
			{/if}

			{#if suggestions && (suggestions.goals.length || suggestions.tools.length)}
				{#if suggestions.goals.length}
					<section aria-label={tr('Browse by task')} class="goals">
						{#each suggestions.goals as goal (goal.id)}
							{#if 'title' in goal}
								<button
									type="button"
									class="opt"
									data-cat={goal.category}
									onclick={() => ui.openWithFiles(cat!.toolHref(goal), dropped, goal)}
								>
									<Icon name={goal.icon} size={18} />
									<strong>
										{#if goal.id === 'pdf.from-images'}
											{tr('Combine into one PDF')}
										{:else if goal.id === 'image.compress' && dropped.length > 1}
											{tr('Smaller photos')}
										{:else}
											{tr(goal.title)}
										{/if}
									</strong>
								</button>
							{:else}
								<button
									type="button"
									class="opt recipe"
									onclick={() => ui.openWithFiles(link(`/recipes/${goal.id}`), dropped)}
								>
									<Icon name={cat!.recipeCard(goal).icon} size={18} />
									<span class="txt">
										<strong>{tr(goal.name)}</strong>
										<span class="muted">
											{tr(goal.steps.length === 1 ? '{count} step' : '{count} steps', {
												count: goal.steps.length
											})}
										</span>
									</span>
								</button>
							{/if}
						{/each}
					</section>
				{/if}
				<h3 class="eyebrow">{tr('Suggested tools')}</h3>
				<div class="grid tools">
					{#each shown as t (t.id)}
						<button
							type="button"
							class="opt"
							data-cat={t.category}
							onclick={() => ui.openWithFiles(cat!.toolHref(t), dropped, t)}
						>
							<span class="symbol"><Icon name={t.icon} size={20} /></span>
							<span class="txt">
								<strong>{tr(t.title)}</strong><span class="muted">{tr(t.summary)}</span>
							</span>
						</button>
					{/each}
				</div>
				{#if cat}<MoreStudios
						{cat}
						files={dropped}
						tools={suggestions.tools.slice(shown.length)}
					/>{/if}
				{#if suggestions.recipes.length}
					<h3 class="eyebrow">{tr('Recipes · several steps in one click')}</h3>
					<div class="grid">
						{#each suggestions.recipes.slice(0, 4) as r (r.id)}
							<button
								type="button"
								class="opt recipe"
								onclick={() => ui.openWithFiles(link(`/recipes/${r.id}`), dropped)}
							>
								<span class="symbol"><Icon name={cat!.recipeCard(r).icon} size={20} /></span>
								<span class="txt">
									<strong>{tr(r.name)}</strong><span class="muted">
										{#if r.steps.length === 1}
											{tr('{count} step', { count: 1 })} · {tr(r.description)}
										{:else}
											{tr('{count} steps · {description}', {
												count: r.steps.length,
												description: tr(r.description)
											})}
										{/if}
									</span>
								</span>
								<Icon name="arrow-right" size={18} />
							</button>
						{/each}
					</div>
				{/if}
			{:else if !cat}
				<p class="muted">
					{tr("Couldn't load the suggestions.")}
					<a href={link('/tools')}>{tr('Browse all tools')}</a>
					{tr('instead.')}
				</p>
			{:else}
				<p class="muted">
					{tr('No tool takes this exact mix of files. Try dropping one kind at a time, or')}
					<a href={link('/tools')}>
						{tr('browse all tools')}
					</a>.
				</p>
			{/if}
		</section>
	{/if}
</div>

<style>
	.magic {
		width: 100%;
	}
	.landing {
		display: grid;
		justify-items: center;
		gap: var(--s-4);
		text-align: center;
		padding: clamp(20px, 3vw, 36px) var(--s-3);
		border-radius: inherit;
		background: radial-gradient(ellipse at 50% 10%, var(--local-soft), transparent 75%);
	}
	.art {
		display: flex;
		align-items: center;
		padding: 4px 0;
	}
	.art span {
		display: grid;
		place-items: center;
		width: 50px;
		height: 58px;
		border: 1px solid color-mix(in srgb, currentColor 35%, transparent);
		border-radius: 10px;
		box-shadow: var(--shadow-1);
	}
	.sheet {
		color: var(--cat-pdf);
		background: color-mix(in srgb, var(--cat-pdf) 12%, var(--surface));
		transform: translateY(3px) rotate(-14deg);
	}
	.sound {
		color: var(--cat-media);
		background: color-mix(in srgb, var(--cat-media) 12%, var(--surface));
		transform: translateY(3px) rotate(14deg);
	}
	.art img {
		z-index: 1;
		width: 104px;
		aspect-ratio: 16 / 9;
		margin: 0 -6px;
		border-radius: 10px;
		border: 3px solid #fff;
		box-shadow: var(--shadow-2);
	}
	.title {
		font-size: var(--fs-20);
		font-weight: 650;
		letter-spacing: -0.02em;
	}
	/* Touch screens have nothing to drop. The page is made before anyone knows which one it is for. */
	.touch {
		display: none;
	}
	@media (hover: none) and (pointer: coarse) {
		.mouse {
			display: none;
		}
		.touch {
			display: inline;
		}
	}
	.hint {
		font-size: var(--fs-14);
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: var(--s-2);
	}
	.repick .actions {
		justify-content: flex-start;
		margin-top: var(--s-2);
	}
	@media (max-width: 380px) {
		.actions :global(svg) {
			display: none;
		}
	}
	@media (max-width: 719px) {
		.landing {
			padding-block: var(--s-3);
			gap: var(--s-2);
		}
		.art span {
			width: 36px;
			height: 38px;
		}
		.art img {
			width: 68px;
		}
	}
	.picked {
		padding: var(--s-5);
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
		text-align: start;
		animation: rise var(--t-panel) var(--ease-spring);
	}
	@keyframes rise {
		from {
			opacity: 0;
			transform: translateY(8px) scale(0.99);
		}
	}
	header {
		display: flex;
		align-items: center;
		gap: var(--s-3);
		flex-wrap: wrap;
	}
	.files {
		display: flex;
		align-items: center;
		gap: 4px;
	}
	.more {
		margin-inline-start: 6px;
		font-size: var(--fs-12);
		color: var(--muted);
	}
	.meta {
		flex: 1;
		min-width: 200px;
	}
	h2 {
		font-size: var(--fs-20);
		overflow-wrap: anywhere;
		margin-bottom: 6px;
	}
	.small {
		font-size: var(--fs-12);
	}
	.eyebrow {
		margin-top: var(--s-2);
	}
	.grid {
		display: grid;
		gap: var(--s-2);
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr));
	}
	@media (min-width: 900px) {
		.grid.tools {
			grid-template-columns: repeat(3, minmax(0, 1fr));
		}
	}
	.opt {
		display: flex;
		align-items: center;
		gap: var(--s-3);
		min-height: 64px;
		padding: var(--s-3);
		text-align: start;
		border: 1px solid var(--line);
		border-radius: var(--r-tile);
		background: var(--tile);
		cursor: pointer;
		transition:
			transform var(--t-press) var(--ease),
			border-color var(--t-micro) var(--ease),
			background var(--t-micro) var(--ease);
	}
	.opt:hover {
		background: var(--tile-hover);
		border-color: var(--line-strong);
	}
	.opt:active {
		transform: scale(0.985);
	}
	.opt.recipe {
		border-color: color-mix(in srgb, var(--primary) 40%, var(--line));
	}
	.goals {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: var(--s-2);
	}
	.goals .opt {
		min-inline-size: 0;
		min-block-size: 52px;
		gap: var(--s-2);
		padding: var(--s-2);
		font-size: var(--fs-14);
		line-height: 1.3;
		background: var(--primary-soft);
	}
	.goals .opt:hover {
		border-color: var(--accent);
	}
	.goals :global(svg) {
		color: var(--cat, var(--accent));
		flex: none;
	}
	@media (min-width: 800px) {
		.goals {
			grid-template-columns: repeat(auto-fit, minmax(0, 1fr));
		}
		.goals .opt {
			padding: var(--s-3);
		}
	}
	@media (max-width: 380px) {
		.goals :global(svg) {
			display: none;
		}
	}
	.txt {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
		overflow-wrap: anywhere;
		flex: 1;
	}
	.txt .muted {
		font-size: var(--fs-12);
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	@media (max-width: 600px) {
		.picked {
			padding: var(--s-3);
		}
		.tools .opt {
			min-height: 52px;
			padding: var(--s-2);
		}
		.tools .symbol {
			inline-size: 36px;
			block-size: 36px;
		}
		.tools .muted {
			display: none;
		}
	}
</style>
