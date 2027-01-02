<script lang="ts">
	import { ltr, tr } from '#lib/i18n/messages.svelte.js';
	import { uiLabel, type TFile } from '@tiffin/core';

	import { inspectPdf, type ReviewPdf } from '@tiffin/tools/lib/pdf-review';
	import FileRows from './FileRows.svelte';
	import PdfIntake from './PdfIntake.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	let documents = $state.raw<ReviewPdf[]>([]);
	let index = $state(0);
	const report = $derived(documents[0] && inspectPdf(documents[0]));
	const page = $derived(report?.pages[index]);
</script>

<PdfIntake {takeFiles} bind:documents readOnly onreset={() => (index = 0)}>
	{#if report && page}
		<div class="facts" role="status">
			<strong>
				{tr('Attachments: {value}', { value: report.attachments ?? tr('Unavailable') })}
			</strong>
			<strong>
				{tr('Font resources: {value}', { value: report.fonts?.length ?? tr('Unavailable') })}
			</strong>
			<strong>
				{tr('Signature: {value}', {
					value:
						report.signed === null
							? tr('Unavailable')
							: report.signed
								? tr('Detected, not verified')
								: tr('None detected')
				})}
			</strong>
		</div>
		<p class="muted">
			{tr(
				'Read-only. Counts named embedded files, document and page associations, and file attachment annotations. Attachments are not opened and scripts do not run.'
			)}
		</p>
		<div class="panels">
			<section aria-label={tr('Page details')}>
				<div class="row">
					<h2>{tr('Page geometry')}</h2>
					<label class="row">
						{tr('Page')}
						<select class="input" bind:value={index}>
							{#each report.pages as _, i (i)}<option value={i}>
									{tr('{index} of {count}', { index: i + 1, count: report.pages.length })}
								</option>{/each}
						</select>
					</label>
				</div>
				<p>
					{tr('Rotation: {value} · User unit: {value2}', {
						value: page.rotation === null ? tr('Unavailable') : `${page.rotation}°`,
						value2: page.unit === null ? tr('Unavailable') : `${page.unit} pt`
					})}
				</p>
				<dl>
					{#each Object.entries(page.boxes) as [label, box] (label)}
						<dt>{label}</dt>
						<dd>
							{#if box}
								{ltr(`${box.width} × ${box.height}`)}
								<span class="muted">
									{ltr(`[${box.x}, ${box.y}, ${box.x + box.width}, ${box.y + box.height}]`)}
								</span>
							{:else}{tr('Unavailable')}{/if}
						</dd>
					{/each}
				</dl>
				<p class="muted">
					{tr(
						'Effective boxes before rotation, in PDF user units: width × height and [left, bottom, right, top]. Missing boxes use PDF defaults.'
					)}
				</p>
			</section>
			<section aria-label={tr('Document properties')}>
				<h2>{tr('Document properties')}</h2>
				<dl>
					{#each Object.entries(report.properties) as [label, value] (label)}
						<dt>{label}</dt>
						<dd><bdi>{value === null ? tr('Unavailable') : value || tr('Not set')}</bdi></dd>
					{/each}
				</dl>
			</section>
		</div>
		<h2>{tr('Page and form fonts')}</h2>
		{#if report.fonts?.length}
			<FileRows
				label={tr('Font details')}
				columns={[uiLabel('Base font'), 'Type', uiLabel('Embedded')]}
				rows={report.fonts.map((f) => [
					f.name || tr('Unavailable'),
					f.subtype || 'Unavailable',
					f.embedded === null ? tr('Unavailable') : f.embedded ? tr('Yes') : tr('No')
				])}
			/>
		{:else}
			<p>{report.fonts ? tr('No font resources listed.') : tr('Font details unavailable.')}</p>
		{/if}
		<p class="muted">
			{tr(
				'Listed resources may not appear in the visible text. Fonts used only in annotation appearances are not counted.'
			)}
		</p>
	{/if}
</PdfIntake>

<style>
	.facts,
	.panels {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr));
		gap: var(--s-4);
	}
	.facts strong,
	section {
		background: var(--tile);
		border-radius: var(--r-input);
		padding: var(--s-3);
	}
	dl {
		display: grid;
		grid-template-columns: 1fr 2fr;
		gap: var(--s-2);
	}
	dd {
		margin: 0;
	}
	dt {
		font-weight: 600;
	}
	dd span {
		display: block;
	}
	.row + p {
		margin-top: var(--s-3);
	}
</style>
