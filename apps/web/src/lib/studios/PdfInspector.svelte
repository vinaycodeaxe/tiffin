<script lang="ts">
	import type { TFile } from '@tiffin/core';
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
			<strong>Attachments: {report.attachments ?? 'Unavailable'}</strong>
			<strong>Font resources: {report.fonts?.length ?? 'Unavailable'}</strong>
			<strong>
				Signature: {report.signed === null
					? 'Unavailable'
					: report.signed
						? 'Detected, not verified'
						: 'None detected'}
			</strong>
		</div>
		<p class="muted">
			Read-only. Counts named embedded files, document and page associations, and file attachment
			annotations. Attachments are not opened and scripts do not run.
		</p>
		<div class="panels">
			<section aria-label="Page details">
				<div class="row">
					<h2>Page geometry</h2>
					<label class="row">
						Page
						<select class="input" bind:value={index}>
							{#each report.pages as _, i (i)}<option value={i}>
									{i + 1} of {report.pages.length}
								</option>{/each}
						</select>
					</label>
				</div>
				<p>
					Rotation: {page.rotation === null ? 'Unavailable' : `${page.rotation}°`} · User unit: {page.unit ===
					null
						? 'Unavailable'
						: `${page.unit} pt`}
				</p>
				<dl>
					{#each Object.entries(page.boxes) as [label, box] (label)}
						<dt>{label}</dt>
						<dd>
							{#if box}
								{box.width} × {box.height}
								<span class="muted">
									[{box.x}, {box.y}, {box.x + box.width}, {box.y + box.height}]
								</span>
							{:else}Unavailable{/if}
						</dd>
					{/each}
				</dl>
				<p class="muted">
					Effective boxes before rotation, in PDF user units: width × height and [left, bottom,
					right, top]. Missing boxes use PDF defaults.
				</p>
			</section>
			<section aria-label="Document properties">
				<h2>Document properties</h2>
				<dl>
					{#each Object.entries(report.properties) as [label, value] (label)}
						<dt>{label}</dt>
						<dd><bdi>{value === null ? 'Unavailable' : value || 'Not set'}</bdi></dd>
					{/each}
				</dl>
			</section>
		</div>
		<h2>Page and form fonts</h2>
		{#if report.fonts?.length}
			<FileRows
				label="Font details"
				columns={['Base font', 'Type', 'Embedded']}
				rows={report.fonts.map((f) => [
					f.name || 'Unavailable',
					f.subtype || 'Unavailable',
					f.embedded === null ? 'Unavailable' : f.embedded ? 'Yes' : 'No'
				])}
			/>
		{:else}
			<p>{report.fonts ? 'No font resources listed.' : 'Font details unavailable.'}</p>
		{/if}
		<p class="muted">
			Listed resources may not appear in the visible text. Fonts used only in annotation appearances
			are not counted.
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
