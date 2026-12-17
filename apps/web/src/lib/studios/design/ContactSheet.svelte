<script lang="ts">
	import { contactLayout, papers } from '@tiffin/tools/lib/print';
	import Button from '#lib/ui/Button.svelte';
	import { previewUrl } from '../applicants/pdf.js';
	import type { Artwork, Intake } from '../publishing/stills.svelte.js';
	import Workspace from '../publishing/Workspace.svelte';
	import ArtworkSet from './ArtworkSet.svelte';
	import BuildDownload from './BuildDownload.svelte';

	let { takeFiles, accept, maxFiles }: Intake & { maxFiles: number } = $props();
	let columns = $state(3);
	let rows = $state(4);
	let paper = $state.raw(papers[0]!);
	let landscape = $state(false);
	let names = $state(true);
	let page = $state(0);
</script>

<Workspace>
	<ArtworkSet {takeFiles} {accept} {maxFiles}>
		{#snippet children(items: Artwork[])}
			{@const layout = contactLayout(paper, landscape, columns, rows, items.length)}
			{@const labels = items.map(({ name }, i) =>
				names ? `${i + 1}. ${name.replace(/[\r\n\t]/g, ' ')}` : `Photo ${i + 1}`
			)}
			<div class="split">
				<section class="card panel" aria-label="Photo index preview">
					{#if layout.error !== undefined}
						<p role="alert">{layout.error}</p>
					{:else}
						{@const current = Math.min(page, layout.pages - 1)}
						<div class="row between">
							<Button disabled={!current} onclick={() => (page = current - 1)}>Previous</Button>
							<p role="status">Page {current + 1} of {layout.pages}</p>
							<Button disabled={current + 1 >= layout.pages} onclick={() => (page = current + 1)}>
								Next
							</Button>
						</div>
						<div class="paper" style:aspect-ratio="{layout.width}/{layout.height}">
							<strong>Contact sheet · {current + 1} / {layout.pages}</strong>
							{#each layout.cells.slice(current * layout.capacity, (current + 1) * layout.capacity) as cell (items[cell.index])}
								<figure
									style:width="{(100 * cell.width) / layout.width}%"
									style:height="{(100 * (cell.height + 15)) / layout.height}%"
									style:left="{(100 * cell.x) / layout.width}%"
									style:top="{(100 * cell.y) / layout.height}%"
								>
									<img
										{@attach previewUrl(items[cell.index]!.thumb.blob)}
										alt=""
										style:height="{(100 * cell.height) / (cell.height + 15)}%"
									/>
									<figcaption>{labels[cell.index]}</figcaption>
								</figure>
							{/each}
						</div>
						<p class="hint">
							Layout preview · {items.length} photos on {layout.pages}
							{paper.label}
							{layout.pages === 1 ? 'page' : 'pages'}. Long labels are shortened to fit.
						</p>
						{#key layout}
							{#key names}
								<BuildDownload
									label="Download contact sheet PDF"
									build={async (signal: AbortSignal, progress: (note: string) => void) => {
										const { contactPdf } = await import('./contact-pdf.js');
										return contactPdf(items, layout, labels, signal, progress);
									}}
								/>
							{/key}
						{/key}
					{/if}
				</section>
				<section class="card panel" aria-label="Print layout">
					<h2>Print layout</h2>
					<label>
						Paper size<select class="input" bind:value={paper}>
							{#each papers.slice(0, 4) as size (size.label)}<option value={size}>
									{size.label}
								</option>{/each}
						</select>
					</label>
					<label class="check"><input type="checkbox" bind:checked={landscape} />Landscape</label>
					<div class="pair">
						<label>
							Columns<input class="input" type="number" min="1" max="6" bind:value={columns} />
						</label>
						<label>
							Rows<input class="input" type="number" min="1" max="8" bind:value={rows} />
						</label>
					</div>
					<label class="check">
						<input type="checkbox" bind:checked={names} />Include filenames
					</label>
					<p class="hint">
						Uncheck for numbers only. The PDF contains thumbnails on white, not original files.
						Print at actual size.
					</p>
				</section>
			</div>
		{/snippet}
	</ArtworkSet>
</Workspace>

<style>
	.paper {
		container-type: inline-size;
		position: relative;
		background: white;
		color: #111;
		width: min(100%, 520px);
		margin: auto;
		border: 1px solid var(--line);
	}
	strong {
		position: absolute;
		left: 4%;
		top: 2%;
		font-size: 2cqw;
	}
	figure {
		position: absolute;
		margin: 0;
		text-align: center;
		overflow: hidden;
	}
	img {
		display: block;
		object-fit: contain;
		width: 100%;
	}
	figcaption {
		font: 500 1.65cqw/1.25 system-ui;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
</style>
