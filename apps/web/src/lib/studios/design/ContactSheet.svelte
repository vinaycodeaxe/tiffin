<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { UiMessage } from '@tiffin/core';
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
				<section class="card panel" aria-label={tr('Photo index preview')}>
					{#if layout.error !== undefined}
						<p role="alert">{tr(layout.error)}</p>
					{:else}
						{@const current = Math.min(page, layout.pages - 1)}
						<div class="row between">
							<Button disabled={!current} onclick={() => (page = current - 1)}>
								{tr('Previous')}
							</Button>
							<p role="status">
								{tr('Page {value} of {pages}', { value: current + 1, pages: layout.pages })}
							</p>
							<Button disabled={current + 1 >= layout.pages} onclick={() => (page = current + 1)}>
								{tr('Next')}
							</Button>
						</div>
						<div class="paper" style:aspect-ratio="{layout.width}/{layout.height}">
							<strong>
								{tr('Contact sheet · {value} / {pages}', {
									value: current + 1,
									pages: layout.pages
								})}
							</strong>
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
									<figcaption dir="ltr">{labels[cell.index]}</figcaption>
								</figure>
							{/each}
						</div>
						<p class="hint">
							{tr(
								'Layout preview · {count} photos on {pages} {label} {value}. Long labels are shortened to fit.',
								{
									count: items.length,
									pages: layout.pages,
									label: tr(paper.label),
									value: layout.pages === 1 ? tr('page') : tr('pages')
								}
							)}
						</p>
						{#key layout}
							{#key names}
								<BuildDownload
									label={tr('Download contact sheet PDF')}
									build={async (signal: AbortSignal, progress: (note: UiMessage) => void) => {
										const { contactPdf } = await import('./contact-pdf.js');
										return contactPdf(items, layout, labels, signal, progress);
									}}
								/>
							{/key}
						{/key}
					{/if}
				</section>
				<section class="card panel" aria-label={tr('Print layout')}>
					<h2>{tr('Print layout')}</h2>
					<label>
						{tr('Paper size')}<select class="input" bind:value={paper}>
							{#each papers.slice(0, 4) as size (size.label)}<option value={size}>
									{tr(size.label)}
								</option>{/each}
						</select>
					</label>
					<label class="check">
						<input type="checkbox" bind:checked={landscape} />{tr('Landscape')}
					</label>
					<div class="pair">
						<label>
							{tr('Columns')}<input
								class="input"
								type="number"
								min="1"
								max="6"
								bind:value={columns}
							/>
						</label>
						<label>
							{tr('Rows')}<input class="input" type="number" min="1" max="8" bind:value={rows} />
						</label>
					</div>
					<label class="check">
						<input type="checkbox" bind:checked={names} />{tr('Include filenames')}
					</label>
					<p class="hint">
						{tr(
							'Uncheck for numbers only. The PDF contains thumbnails on white, not original files. Print at actual size.'
						)}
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
