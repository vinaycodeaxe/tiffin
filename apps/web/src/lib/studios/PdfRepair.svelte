<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy } from 'svelte';
	import { phrase, renameFile, uiLabel, type TFile, type UiMessage } from '@tiffin/core';

	import type { RepairReport } from '@tiffin/tools/lib/pdf-repair';
	import { getDevice } from '#lib/engine/executor.js';
	import { loadFailure } from '#lib/offline.js';
	import { firstButton, holdFocus } from '#lib/focus.js';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import { fileError } from './applicants/pdf';
	import PdfSheet from './PdfSheet.svelte';
	import PrivacyPanel from './PrivacyPanel.svelte';
	import PrivateDownload from './PrivateDownload.svelte';
	import PrivateFile from './PrivateFile.svelte';
	import type { RepairRequest, RepairResponse } from './repair.worker';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	const limit = getDevice().memoryBudget < 512 * 1024 * 1024 ? 40 : 200;
	/** Repaired files can have any number of pages. */
	const preview = { limits: { megabytes: 1000, pages: 100_000 }, lenient: true };

	let source = $state.raw<TFile>();
	let worker: Worker | undefined;
	let progress = $state(0);
	let step = $state<UiMessage>('');
	let busy = $state(false);
	let locked = $state(false);
	let password = $state('');
	let error = $state<UiMessage>('');
	let report = $state.raw<RepairReport>();
	let copy = $state.raw<TFile>();
	let page = $state(1);
	let viewer = $state<HTMLElement>();

	const count = (state: RepairReport['pages'][number]['state']) =>
		report?.pages.filter((p) => p.state === state).length ?? 0;
	const whole = $derived(count('whole'));
	const doubtful = $derived(count('doubtful'));
	const missing = $derived(report?.missing ?? 0);
	/** Without its page count, nobody can tell whether pages are missing. */
	const complete = $derived(
		!!report && whole === report.pages.length && !missing && report.listed !== null
	);
	const good = $derived(complete && !report?.losses.length);
	const found = $derived([...(report?.losses ?? []), ...(report?.notes ?? [])]);
	const troubled = $derived(
		(report?.pages ?? []).map((p, i) => ({ ...p, number: i + 1 })).filter((p) => p.notes.length)
	);
	const headline = $derived.by((): UiMessage => {
		if (!report) return '';
		const pages = report.pages.length;
		if (report.outcome === 'healthy') return uiLabel('No damage found');
		if (complete)
			return good
				? phrase('Repaired: all {count} pages are complete', { count: pages })
				: phrase('All {count} pages are complete, but other parts are missing or damaged', {
						count: pages
					});
		const lost = pages - whole - doubtful;
		if (lost && report.outcome === 'content')
			return phrase('The file opens, but {count} of its {pages} pages have lost content', {
				count: lost,
				pages
			});
		if (report.listed === null)
			return phrase('Saved {count} page(s). The file no longer says how many it had', {
				count: pages
			});
		if (!lost && !missing)
			return phrase('Saved {pages} page(s), but {count} may be wrong', { pages, count: doubtful });
		return phrase('Saved {whole} complete page(s) out of {total}', {
			whole,
			total: report.listed
		});
	});

	let working = $state<HTMLElement>();
	let unlock = $state<HTMLElement>();
	let outcome = $state<HTMLElement>();
	/** Where the keyboard goes when “Cancel” goes away with the progress. */
	const done = () =>
		outcome ?? unlock?.querySelector('input') ?? firstButton(document.querySelector('main .drop'));

	function stop() {
		worker?.terminate();
		worker = undefined;
		busy = false;
	}

	/** A sample still being made must not replace a file chosen meanwhile. */
	let turn = 0;
	function clear(message: UiMessage = '') {
		turn++;
		stop();
		source = copy = undefined;
		report = undefined;
		locked = false;
		password = '';
		error = message;
		page = 1;
	}
	onDestroy(stop);

	function choose(file: TFile) {
		clear();
		if (file.blob.size > limit * 1_000_000) {
			error = phrase('This file is too large to repair on this device. The limit is {limit} MB.', {
				limit
			});
			return;
		}
		source = file;
		start();
	}

	function start() {
		if (!source) return;
		stop();
		const { name, blob } = source;
		busy = true;
		progress = 0;
		step = uiLabel('Opening the file…');
		error = '';
		const lost = (loaded: boolean) => {
			stop();
			source = undefined;
			if (!loaded) error = loadFailure().description;
			else
				error = uiLabel(
					'The repair stopped unexpectedly. The file may need more memory than this device has, so try it on a computer.'
				);
		};
		try {
			worker = new Worker(new URL('./repair.worker.ts', import.meta.url), {
				type: 'module',
				name: 'tiffin-repair'
			});
		} catch {
			lost(false);
			return;
		}
		// A worker whose code couldn't be fetched sends a plain event rather than an ErrorEvent.
		worker.onerror = (e) => lost(e instanceof ErrorEvent);
		worker.onmessage = ({ data }: MessageEvent<RepairResponse>) => {
			if ('progress' in data) {
				progress = data.progress;
				step = data.message;
				return;
			}
			stop();
			if ('error' in data) {
				locked = data.locked;
				error = data.error;
				// Without a password to try, only another file helps.
				if (!locked) source = undefined;
				return;
			}
			locked = false;
			password = '';
			report = data.report;
			page = data.report.pages.findIndex((p) => p.state !== 'whole') + 1 || 1;
			copy = {
				name: renameFile(name, { suffix: 'repaired', ext: 'pdf' }),
				type: 'application/pdf',
				blob: new Blob([data.bytes], { type: 'application/pdf' })
			};
		};
		worker.postMessage({ blob, name, password: password || undefined } satisfies RepairRequest);
	}

	/** On phones the preview is below the report, so it has to come into view as well. */
	function look(number: number) {
		page = number;
		if (viewer && viewer.getBoundingClientRect().top > innerHeight * 0.6) viewer.scrollIntoView();
	}

	async function example() {
		clear();
		const mine = turn;
		try {
			const { sampleDamagedPdf } = await import('@tiffin/tools/lib/pdf-samples');
			const bytes = (await sampleDamagedPdf()) as Uint8Array<ArrayBuffer>;
			if (mine !== turn) return;
			choose({ name: 'garden-report.pdf', type: 'application/pdf', blob: new Blob([bytes]) });
		} catch (e) {
			if (mine === turn) error = fileError(e);
		}
	}
</script>

<PrivacyPanel label={tr('PDF repair')} onclear={source || error ? () => clear() : undefined}>
	{#if !source}
		<PrivateFile
			{takeFiles}
			variant="hero"
			title={tr('Add a PDF')}
			hint={tr('Up to {limit} MB. The original file stays as it is.', { limit })}
			accept={['application/pdf', '.pdf']}
			onfile={choose}
			onreject={(message: string) => clear(message)}
			next={() => firstButton(working)}
		>
			{#snippet alternate()}
				<Button size="lg" icon="play" onclick={example}>{tr('Try a damaged sample')}</Button>
			{/snippet}
		</PrivateFile>
	{:else}
		<p><bdi>{source.name}</bdi></p>
	{/if}

	{#if busy}
		<div class="working" bind:this={working} {@attach holdFocus(done)}>
			<progress value={progress} max="1" aria-label={tr('Repair progress')}></progress>
			<p role="status">{tr(step)}</p>
			<Button onclick={() => clear(uiLabel('Cancelled. Nothing was saved.'))}>
				{tr('Cancel')}
			</Button>
		</div>
	{/if}

	{#if error}<p role="alert">{tr(error)}</p>{/if}
	{#if locked && source}
		<form
			class="unlock"
			bind:this={unlock}
			{@attach holdFocus(done)}
			onsubmit={(e) => {
				e.preventDefault();
				start();
			}}
		>
			<label class="task-field">
				{tr('Password of the PDF')}
				<input class="input" type="password" autocomplete="off" bind:value={password} />
			</label>
			<Button type="submit" variant="primary" disabled={!password || busy}>
				{tr('Try again')}
			</Button>
		</form>
	{/if}

	{#if report && copy}
		<div class="outcome" class:good role="status">
			<Icon name={good ? 'circle-check' : 'triangle-exclamation-point'} size={20} />
			<h2 tabindex="-1" bind:this={outcome}>{tr(headline)}</h2>
		</div>
		{#if report.outcome !== 'healthy'}
			<dl class="readings" style:--reading="7rem">
				<div>
					<dt>{tr('Complete pages')}</dt>
					<dd>{whole}</dd>
				</div>
				<div>
					<dt>{tr('Pages with parts missing')}</dt>
					<dd>{count('partial')}</dd>
				</div>
				{#if doubtful}
					<div>
						<dt>{tr('Pages that may be wrong')}</dt>
						<dd>{doubtful}</dd>
					</div>
				{/if}
				<div>
					<dt>{tr('Pages that are now blank')}</dt>
					<dd>{count('blank')}</dd>
				</div>
				<div>
					<dt>{tr('Pages that weren’t found')}</dt>
					<dd>{report.listed === null ? tr('Unknown: the page count was lost') : missing}</dd>
				</div>
			</dl>
		{/if}
		<div class="desk">
			<div class="side">
				{#if report.outcome === 'healthy'}
					<p>
						{tr(
							'All {count} pages are there, and nothing on them was found missing or altered. If an app still can’t open the file, try the freshly written copy below.',
							{ count: report.pages.length }
						)}
					</p>
				{:else if whole + doubtful < report.pages.length || missing || report.losses.length}
					<p>
						{tr(
							'Tiffin couldn’t find the missing parts in the file, so it can’t bring them back. Look for another copy in your email, a backup or the app that made it.'
						)}
					</p>
				{/if}
				{#if report.unchecked}
					<p>
						{tr(
							'{count} picture(s) are of a kind that can only be checked by eye, such as fax scans. Look through the pages to be sure.',
							{ count: report.unchecked }
						)}
					</p>
				{/if}
				{#if found.length}
					<section aria-label={tr('What was found in the file')}>
						<h3>{tr('What was found in the file')}</h3>
						<ul>
							{#each found as note, i (i)}<li>{tr(note)}</li>{/each}
						</ul>
					</section>
				{/if}
				{#if troubled.length}
					<section aria-label={tr('Pages to check')}>
						<h3>{tr('Pages to check')}</h3>
						<!-- Scrolls when there are many, so the keyboard has to reach it. -->
						<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
						<ul class="review-list" tabindex="0" aria-label={tr('Pages to check')}>
							{#each troubled as p (p.number)}
								<li class="review-row">
									<span>{p.notes.map((note) => tr(note)).join(' ')}</span>
									<Button size="sm" onclick={() => look(p.number)}>
										{tr('Show page {page}', { page: p.number })}
									</Button>
								</li>
							{/each}
						</ul>
					</section>
				{/if}
				<PrivateDownload
					file={copy}
					label={report.outcome === 'healthy'
						? tr('Save a new copy anyway')
						: tr('Download repaired copy')}
				/>
			</div>
			<div class="viewer" bind:this={viewer}>
				<label class="row">
					{tr('Preview page')}
					<select class="input" bind:value={page}>
						{#each report.pages as p, i (i)}
							<option value={i + 1}>
								{p.state === 'whole'
									? i + 1
									: p.state === 'blank'
										? tr('{page} (blank)', { page: i + 1 })
										: p.state === 'doubtful'
											? tr('{page} (may be wrong)', { page: i + 1 })
											: tr('{page} (parts missing)', { page: i + 1 })}
							</option>
						{/each}
					</select>
				</label>
				<div class="mat">
					<PdfSheet
						file={copy}
						{page}
						options={preview}
						alt={tr('Repaired copy, page {page}', { page })}
					/>
				</div>
			</div>
		</div>
	{/if}
</PrivacyPanel>

<style>
	.working,
	.viewer,
	section {
		display: grid;
		gap: var(--s-2);
	}
	.desk,
	.side {
		display: grid;
		gap: var(--s-4);
		grid-template-columns: minmax(0, 1fr);
		align-items: start;
	}
	@media (min-width: 900px) {
		.desk {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	.working {
		justify-items: start;
	}
	progress {
		width: 100%;
	}
	.unlock {
		display: grid;
		gap: var(--s-3);
		max-width: 420px;
		justify-items: start;
	}
	.outcome {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		color: var(--warning);
	}
	.outcome.good {
		color: var(--local);
	}
	.outcome h2 {
		color: var(--text);
	}
	h3 {
		font-size: var(--fs-16);
	}
	section ul:not(.review-list) {
		margin: 0;
		padding-inline-start: 1.2em;
	}
	.row {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--s-2);
	}
	.row select {
		width: auto;
	}
	.mat {
		width: min(100%, 560px);
		margin: auto;
		background: var(--tile);
		padding: clamp(6px, 2vw, 20px);
		border-radius: var(--r-tile);
	}
</style>
