<script lang="ts">
	import type { TFile } from '@tiffin/core';
	import { duplexPlan, interleave, type Unpaired } from '@tiffin/tools/lib/pdf-duplex';
	import type { ReviewPdf } from '@tiffin/tools/lib/pdf-review';
	import Button from '#lib/ui/Button.svelte';
	import { fileError } from './applicants/pdf';
	import { studioDownloads } from './downloads';
	import PdfIntake from './PdfIntake.svelte';
	import PdfSheet from './PdfSheet.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	const downloads = studioDownloads();
	let documents = $state.raw<ReviewPdf[]>([]);
	let reverse = $state(false);
	let unpaired = $state<Unpaired>('');
	let start = $state(0);
	let job = $state.raw<AbortController>();
	let error = $state('');
	let status = $state('');
	const front = $derived(documents[0]);
	const back = $derived(documents[1]);
	const plan = $derived(
		front &&
			back &&
			duplexPlan(front.doc.getPageCount(), back.doc.getPageCount(), reverse, unpaired)
	);

	function reset() {
		job?.abort();
		downloads.reset();
		job = undefined;
		start = 0;
		reverse = false;
		unpaired = '';
		status = error = '';
	}

	async function save() {
		if (!front || !back || !plan || plan.pending) return;
		job = new AbortController();
		const { signal } = job;
		status = 'Copying and checking page order…';
		error = '';
		try {
			const out = await interleave(front, back, reverse, unpaired, signal);
			if (!signal.aborted) {
				downloads.save(out);
				status = `Reopened and checked ${plan.order.length} pages in preview order.`;
			}
		} catch (e) {
			if (!signal.aborted) {
				error = fileError(e);
				status = '';
			}
		} finally {
			if (!signal.aborted) job = undefined;
		}
	}
</script>

<PdfIntake {takeFiles} pair bind:documents onreset={reset}>
	{#if front && back && plan}
		<div class="row">
			<Button
				icon="arrow-left-right"
				disabled={!!job}
				onclick={() => {
					if (front && back) documents = [back, front];
					reset();
				}}
			>
				Swap stacks
			</Button>
			<label class="row toggle">
				<input
					type="checkbox"
					disabled={!!job}
					bind:checked={reverse}
					onchange={() => {
						start = 0;
						unpaired = '';
						status = error = '';
					}}
				/>
				Reverse backs
			</label>
			<p class="muted">Reverse if the last back was scanned first.</p>
		</div>
		{#if plan.extra}
			<div class="unequal">
				<p role="status">
					The stacks have different lengths. {plan.extra} unpaired {plan.extra === 1
						? 'page'
						: 'pages'}
					in {front.doc.getPageCount() > back.doc.getPageCount() ? 'fronts' : 'backs'}.
					{plan.pending ? 'Only complete pairs are shown until you choose.' : ''}
				</p>
				<label class="row">
					Unpaired pages
					<select
						class="input"
						required
						disabled={!!job}
						bind:value={unpaired}
						onchange={() => {
							start = 0;
							status = error = '';
						}}
					>
						<option value="">Choose an action</option>
						<option value="append">Keep at the end</option>
						<option value="pairs">Omit {plan.extra} · pairs only</option>
					</select>
				</label>
			</div>
		{/if}
		<h2>Preview order · {plan.order.length} pages</h2>
		<div class="order" role="group" aria-label="Output page order">
			{#each plan.order as step, i (i)}
				<button
					type="button"
					aria-pressed={i === start || i === start + 1}
					onclick={() => (start = i - (i % 2))}
				>
					{i + 1}. {step.side === 'front' ? 'Front' : 'Back'}
					{step.index + 1}
				</button>
			{/each}
		</div>
		<div class="previews">
			{#each plan.order.slice(start, start + 2) as step, i (i)}
				{@const label = `${step.side === 'front' ? 'Front' : 'Back'} ${step.index + 1}`}
				<figure>
					<figcaption>Output {start + i + 1} · {label}</figcaption>
					<PdfSheet
						file={step.side === 'front' ? front.file : back.file}
						page={step.index + 1}
						alt={label}
						maxSide={720}
					/>
				</figure>
			{/each}
		</div>
		<div class="row">
			<Button
				variant="primary"
				icon="download"
				busy={!!job}
				disabled={!!job || plan.pending}
				onclick={save}
			>
				Download PDF
			</Button>
			{#if job}
				<Button
					onclick={() => {
						job?.abort();
						job = undefined;
						status = 'Cancelled. No PDF downloaded.';
					}}
				>
					Cancel
				</Button>
			{/if}
			<p role="status">{status}</p>
		</div>
		{#if error}<p role="alert">{error}</p>{/if}
		<p class="muted">
			For scanned pages. Document-level bookmarks, interactive forms and attachments may not carry
			over.
		</p>
	{/if}
</PdfIntake>

<style>
	.toggle {
		cursor: pointer;
		min-height: 44px;
	}
	.toggle input {
		width: 20px;
		height: 20px;
	}
	.unequal {
		background: var(--tile);
		padding: var(--s-3);
		border-radius: var(--r-input);
	}
	.unequal label {
		margin-top: var(--s-2);
	}
	.order {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-2);
		max-height: 12rem;
		overflow: auto;
		padding: 4px;
	}
	.order button {
		border-radius: var(--r-input);
		padding: var(--s-2) var(--s-3);
		min-height: 44px;
		background: var(--tile);
		border: 1px solid var(--line);
		cursor: pointer;
	}
	.order button[aria-pressed='true'] {
		background: var(--primary-soft);
		border-color: var(--accent);
		font-weight: 650;
	}
	.previews {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 210px), 1fr));
		gap: var(--s-3);
	}
	figure {
		margin: 0;
		padding: var(--s-3);
		border-radius: var(--r-tile);
		background: var(--tile);
	}
	figcaption {
		font-weight: 600;
		margin-bottom: var(--s-2);
	}
	.previews :global(img) {
		object-fit: contain;
		max-height: 340px;
	}
</style>
