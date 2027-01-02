<script lang="ts">
	import { getContext, onMount } from 'svelte';
	import { formatBytes, uiLabel, type TFile, type UiMessage } from '@tiffin/core';
	import { closePdfjs, openPdfjs } from '@tiffin/tools/lib/pdfjs';
	import { inspectPdf, type ReviewPdf } from '@tiffin/tools/lib/pdf-review';
	import { inspectActions, ITSELF, type Report } from '@tiffin/tools/security/pdf/actions';
	import {
		looks,
		said,
		signsIn,
		wordsOn,
		type Look,
		type Words
	} from '@tiffin/tools/security/pdf/links';
	import { openForCheck } from '@tiffin/tools/security/pdf/open';
	import { fileError } from '#lib/files.js';
	import { language, ltr, tr } from '#lib/i18n/messages.svelte.js';
	import { assetUrl } from '#lib/paths.js';
	import Button from '#lib/ui/Button.svelte';
	import { focusOn } from './data/focus';
	import DataDesk from './DataDesk.svelte';
	import FileRows from './FileRows.svelte';
	import { EXAMPLE, letterheadLimits as limits } from './pdf-tools';
	import PdfPicker from './PdfPicker.svelte';
	import PdfActions from './received/PdfActions.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();

	const PROPERTIES: Record<keyof ReturnType<typeof inspectPdf>['properties'], string> = {
		Title: uiLabel('Title'),
		Author: uiLabel('Author'),
		Subject: uiLabel('Document subject'),
		Keywords: uiLabel('Keywords'),
		Creator: uiLabel('Made with'),
		Producer: uiLabel('PDF producer'),
		Created: uiLabel('Created on'),
		Modified: uiLabel('Modified on')
	};
	let pdf = $state.raw<ReviewPdf>();
	let actions = $state.raw<Report>();
	/** What the links say and what's odd about them takes two more engines. Until then, nothing is called harmless. */
	let checking = $state(false);
	let words = $state.raw<Words>(new Map());
	let known = $state.raw<Look[]>([]);
	/** One of the two didn't load or couldn't read it. */
	let unsure = $state(false);
	let locked = $state.raw<{ file: TFile; wrong: boolean }>();
	let password = $state('');
	let sha256 = $state('');
	let error = $state<UiMessage>('');
	let opening = $state(false);
	let job: AbortController | undefined;
	let index = $state(0);
	const withExample = getContext<(() => boolean) | undefined>(EXAMPLE);
	const report = $derived(pdf && inspectPdf(pdf));
	const page = $derived(report?.pages[index]);
	const told = $derived(actions ? said(actions.links, words, known) : []);
	const signs = $derived(actions ? [...actions.signs, ...signsIn(actions.links, told)] : []);
	const answer = $derived(
		signs.length
			? uiLabel('It has signs of a harmful file')
			: checking
				? uiLabel('Checking the file…')
				: actions?.actions.some(({ when }) => ITSELF.has(when))
					? uiLabel('It does something by itself')
					: uiLabel('It does nothing by itself')
	);

	onMount(() => {
		const files = takeFiles();
		if (files.length) void select(files);
		else if (withExample?.()) void tryExample();
		return clear;
	});

	function clear() {
		job?.abort();
		job = undefined;
		pdf = actions = locked = undefined;
		words = new Map();
		known = [];
		password = sha256 = error = '';
		opening = checking = unsure = false;
		index = 0;
	}

	/** One thing at a time: a new file, or “Cancel”, ends what was going on. */
	async function run(work: (signal: AbortSignal) => Promise<void>) {
		clear();
		const { signal } = (job = new AbortController());
		opening = true;
		try {
			await work(signal);
		} catch (e) {
			if (!signal.aborted) error = fileError(e);
		}
		if (!signal.aborted) opening = false;
	}

	async function select(files: TFile[], key?: string) {
		const [file] = files;
		await run(async (signal) => {
			if (!file || files.length > 1) return void (error = 'Choose one PDF at a time.');
			const opened = await openForCheck(file, signal, limits, key);
			if (signal.aborted) return;
			if (!opened) {
				locked = { file, wrong: !!key };
				return void focusOn('pdf-password');
			}
			const bytes = new Uint8Array(await file.blob.arrayBuffer());
			if (signal.aborted) return;
			const found = inspectActions(opened.doc, bytes);
			checking = found.links.length > 0;
			actions = found;
			pdf = opened;
			void addUp(bytes, signal);
			if (checking) void checkLinks(found, bytes, key, signal);
		});
	}

	async function addUp(bytes: Uint8Array<ArrayBuffer>, signal: AbortSignal) {
		const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
		if (!signal.aborted)
			sha256 = Array.from(sum, (byte) => byte.toString(16).padStart(2, '0')).join('');
	}

	async function checkLinks(
		{ links }: Report,
		bytes: Uint8Array<ArrayBuffer>,
		key: string | undefined,
		signal: AbortSignal
	) {
		async function read() {
			if (!links.some(({ places }) => places.some((place) => place.page !== null))) return;
			const doc = await openPdfjs(bytes, '', assetUrl, key, { signal });
			const found = await wordsOn(doc, links, signal).finally(() => closePdfjs(doc));
			if (!signal.aborted) words = found;
		}
		const scripts = new Intl.DisplayNames(language.current, { type: 'script' });
		const done = await Promise.allSettled([
			read(),
			looks(links, signal, (code) => scripts.of(code) ?? code).then((all) => {
				if (!signal.aborted) known = all;
			})
		]);
		if (signal.aborted) return;
		unsure = done.some(({ status }) => status === 'rejected');
		checking = false;
	}

	async function tryExample() {
		await run(async (signal) => {
			const { samplePdf } = await import('@tiffin/tools/security/pdf/sample');
			const type = 'application/pdf';
			const blob = new Blob([await samplePdf()], { type });
			if (!signal.aborted) void select([{ name: 'invoice-4821.pdf', type, blob }]);
		});
	}
</script>

<svelte:window onpagehide={clear} />

<DataDesk single>
	<div class="desk" class:open={report}>
		<PdfPicker
			{limits}
			{opening}
			count={pdf || locked ? 1 : 0}
			{error}
			onfiles={(files: TFile[]) => void select(files)}
			oncancel={() => {
				clear();
				error = 'Cancelled. No files changed.';
			}}
			onclear={clear}
			onsample={() => void tryExample()}
		>
			{#if locked}
				{@const { file, wrong } = locked}
				<form
					onsubmit={(event) => {
						event.preventDefault();
						void select([file], password);
					}}
				>
					<p>
						{tr('“{name}” is locked with a password.', { name: file.name })}
						{tr(
							'Be careful if the password came in the same mail: harmful files are locked so that virus scanners can’t look inside.'
						)}
					</p>
					<label>
						{tr('Password')}
						<input
							id="pdf-password"
							class="input"
							type="password"
							autocomplete="off"
							aria-invalid={wrong}
							aria-describedby={wrong ? 'pdf-wrong' : undefined}
							bind:value={password}
						/>
					</label>
					{#if wrong}
						<p id="pdf-wrong" role="alert">
							{tr("That password didn't work — check it and try again.")}
						</p>
					{/if}
					<div>
						<Button type="submit" variant="primary" disabled={!password}>{tr('Open')}</Button>
					</div>
				</form>
			{/if}
			{#if pdf && report}
				{@const count = report.pages.length}
				<div role="status">
					<h2><bdi>{pdf.file.name}</bdi></h2>
					<p><strong>{tr(answer)}</strong></p>
					<p class="muted">
						{tr(count === 1 ? '{count} page · {size}' : '{count} pages · {size}', {
							count,
							size: formatBytes(pdf.file.blob.size)
						})}
					</p>
				</div>
			{/if}
		</PdfPicker>

		{#if pdf && actions && report && page}
			<div class="findings">
				<PdfActions
					file={pdf.file}
					report={actions}
					{told}
					{signs}
					{answer}
					{checking}
					{unsure}
					{sha256}
				/>
			</div>

			<div class="about">
				<section class="card pane" aria-label={tr('Page details')}>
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
					<p class="hint">
						{tr(
							'Effective boxes before rotation, in PDF user units: width × height and [left, bottom, right, top]. Missing boxes use PDF defaults.'
						)}
					</p>
				</section>
				<section class="card pane" aria-label={tr('Document properties')}>
					<h2>{tr('Document properties')}</h2>
					<dl>
						{#each Object.entries(PROPERTIES) as [name, label] (name)}
							{@const value = report.properties[name as keyof typeof PROPERTIES]}
							<dt>{tr(label)}</dt>
							<dd><bdi>{value === null ? tr('Unavailable') : value || tr('Not set')}</bdi></dd>
						{/each}
					</dl>
					<p>
						{tr('Signature: {value}', {
							value:
								report.signed === null
									? tr('Unavailable')
									: report.signed
										? tr('Detected, not verified')
										: tr('None detected')
						})}
					</p>
				</section>
				<section class="card pane" aria-label={tr('Page and form fonts')}>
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
						<p>
							{report.fonts ? tr('No font resources listed.') : tr('Font details unavailable.')}
						</p>
					{/if}
					<p class="hint">
						{tr(
							'Listed resources may not appear in the visible text. Fonts used only in annotation appearances are not counted.'
						)}
					</p>
				</section>
			</div>
		{/if}
	</div>
</DataDesk>

<style>
	form,
	.desk,
	.findings,
	.about {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		align-content: start;
		gap: var(--s-4);
	}
	form {
		gap: var(--s-3);
	}
	@media (min-width: 900px) {
		.open {
			grid-template: auto 1fr / minmax(0, 3fr) minmax(0, 2fr);
		}
		.about {
			grid-area: 1 / 2 / span 2;
		}
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: var(--s-2);
	}
	dl {
		display: grid;
		grid-template-columns: 1fr 2fr;
		gap: var(--s-2);
		margin: 0;
	}
	dd span {
		display: block;
		font-weight: 400;
	}
</style>
