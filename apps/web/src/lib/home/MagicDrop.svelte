<script lang="ts">
	import { goto } from '$app/navigation';
	import { accepts, formatBytes, type ToolMeta } from '@tiffin/core';
	import { link } from '#lib/paths.js';
	import { catalogue, type Catalogue } from '#lib/catalogue.js';
	import { shelf, type ShelfItem } from '#lib/stores/shelf.svelte.js';
	import { ui } from '#lib/stores/ui.svelte.js';
	import DropZone from '#lib/ui/DropZone.svelte';
	import FileThumb from '#lib/ui/FileThumb.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Button from '#lib/ui/Button.svelte';

	let dropped = $state<ShelfItem[]>([]);
	let busy = $state(false);
	/** Which tools take which files: the whole catalogue, loaded with the first drop. */
	let cat = $state.raw<Catalogue | null>(null);

	/** Pre-fill from the OS (file handler / share sheet). */
	export async function take(list: File[]) {
		if (list.length) await onfiles(list);
	}

	async function onfiles(list: File[]) {
		busy = true;
		try {
			const [added, c] = await Promise.all([shelf.addFiles(list), catalogue().catch(() => null)]);
			cat = c;
			dropped = added;
		} finally {
			busy = false;
		}
	}

	/** Featured tools first, then tools made for this file type, then tools that take any file. */
	const rank = (t: ToolMeta) => {
		const i = cat!.FEATURED.indexOf(t.id);
		return i !== -1 ? i : t.accepts.includes('*/*') ? 200 : 100;
	};

	/** Tools that can take every dropped file, best first. */
	const tools = $derived.by((): ToolMeta[] => {
		if (!dropped.length || !cat) return [];
		const types = [...new Set(dropped.map((f) => f.type))];
		return cat.registry
			.all()
			.filter((t) => t.accepts.length && types.every((m) => accepts(t.accepts, m)))
			.filter((t) => !(t.minFiles && dropped.length < t.minFiles))
			.sort((a, b) => rank(a) - rank(b));
	});

	const recipes = $derived.by(() => {
		if (!dropped.length || !cat) return [];
		const { registry } = cat;
		return cat.starterRecipes.filter((r) => {
			const first = registry.get(r.steps[0]!.tool);
			return !!first && dropped.every((f) => accepts(first.accepts, f.type));
		});
	});

	function go(href: string) {
		ui.handoff = dropped.map((f) => f.id);
		void goto(href);
	}

	const total = $derived(dropped.reduce((n, f) => n + f.blob.size, 0));
</script>

<div class="magic">
	{#if !dropped.length}
		<DropZone
			{onfiles}
			variant="hero"
			paste
			title="Drop any file — Tiffin suggests what to do"
			hint="PDF, images, audio, video, CSV, JSON, Excel, ZIP… · or paste with ⌘V"
		/>
		{#if busy}<p class="muted center">Reading…</p>{/if}
	{:else}
		<section class="card picked" aria-labelledby="magic-h">
			<header>
				<div class="files">
					{#each dropped.slice(0, 5) as f (f.id)}<FileThumb file={f} size={40} />{/each}
					{#if dropped.length > 5}<span class="more mono">+{dropped.length - 5}</span>{/if}
				</div>
				<div class="meta">
					<h2 id="magic-h">
						What should we do with {dropped.length === 1
							? `“${dropped[0]!.name}”`
							: `${dropped.length} files`}?
					</h2>
					<p class="muted mono small">{formatBytes(total)} · still only on this device</p>
				</div>
				<Button size="sm" variant="ghost" icon="x" onclick={() => (dropped = [])}>
					Start over
				</Button>
			</header>

			{#if recipes.length}
				<h3 class="eyebrow">Recipes · several steps in one click</h3>
				<div class="grid">
					{#each recipes.slice(0, 4) as r (r.id)}
						<button type="button" class="opt recipe" onclick={() => go(link(`/recipes/${r.id}`))}>
							<span class="emoji" aria-hidden="true">{r.emoji}</span>
							<span class="txt">
								<strong>{r.name}</strong><span class="muted">
									{r.steps.length} steps · {r.description}
								</span>
							</span>
							<Icon name="arrow-right" size={18} />
						</button>
					{/each}
				</div>
			{/if}

			{#if tools.length}
				<h3 class="eyebrow">Tools</h3>
				<div class="grid">
					{#each tools.slice(0, 9) as t (t.id)}
						<button type="button" class="opt" onclick={() => go(cat!.toolHref(t))}>
							<span class="ic"><Icon name={t.icon} size={20} /></span>
							<span class="txt">
								<strong>{t.title}</strong><span class="muted">{t.summary}</span>
							</span>
						</button>
					{/each}
				</div>
			{:else if !cat}
				<p class="muted">
					Couldn't load the suggestions. <a href={link('/tools')}>Browse all tools</a> instead.
				</p>
			{:else}
				<p class="muted">
					No tool takes this exact mix of files. Try dropping one kind at a time, or <a
						href={link('/tools')}
					>
						browse all tools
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
	.center {
		text-align: center;
		margin-top: var(--s-2);
	}
	.picked {
		padding: var(--s-5);
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
		text-align: left;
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
		margin-left: 6px;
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
		grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
	}
	.opt {
		display: flex;
		align-items: center;
		gap: var(--s-3);
		min-height: 64px;
		padding: var(--s-3);
		text-align: left;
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
	.ic {
		display: grid;
		place-items: center;
		width: 40px;
		height: 40px;
		flex: none;
		border-radius: 12px;
		background: var(--primary-soft);
		color: var(--accent);
	}
	.emoji {
		font-size: 28px;
		width: 40px;
		text-align: center;
		flex: none;
	}
	.txt {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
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
</style>
