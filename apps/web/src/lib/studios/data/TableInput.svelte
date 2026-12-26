<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount, untrack } from 'svelte';
	import {
		phrase,
		sniffMime,
		ToolError,
		uiLabel,
		messageDetail,
		type UiMessage,
		type TFile
	} from '@tiffin/core';

	import {
		checkCsv,
		MAX_INPUT,
		type CheckedTable,
		type Delimiter
	} from '@tiffin/tools/lib/csv-check';
	import DropZone from '#lib/ui/DropZone.svelte';
	import Button from '#lib/ui/Button.svelte';

	let {
		takeFiles,
		accept,
		action,
		example,
		inspect = false,
		ontable,
		onjson,
		onlist,
		onclear
	}: {
		takeFiles: () => TFile[];
		accept: string[];
		action: string;
		example: string;
		inspect?: boolean;
		ontable: (table: CheckedTable) => void;
		onjson?: (text: string) => void;
		onlist?: (text: string, weights: string) => void;
		onclear: () => void;
	} = $props();

	type Format = Delimiter | 'list' | 'json';
	const tab: Delimiter = '\t';
	const initial: Format = untrack(() => (onlist ? 'list' : ','));
	let format = $state<Format>(initial);
	let text = $state('');
	/** A file or the sample has been here, so adding a file is no longer what to do first. */
	let started = $state(false);
	/** What the page shows is of this text. */
	let current = $state(false);
	let weights = $state('');
	let reader = $state.raw<FileReader>();
	let error = $state<UiMessage>('');
	let status = $state('');
	const formats = $derived(
		onlist
			? uiLabel('CSV, TSV or TXT')
			: onjson
				? uiLabel('CSV, TSV or JSON')
				: uiLabel('CSV or TSV')
	);

	function invalidate() {
		onclear();
		current = false;
		status = '';
		error = '';
	}

	function stop() {
		reader?.abort();
		reader = undefined;
	}

	function reset() {
		stop();
		text = '';
		weights = '';
		format = initial;
		invalidate();
	}

	function sample() {
		reset();
		started = true;
		text = example;
		submit();
	}

	function submit() {
		invalidate();
		try {
			if (format === 'list') {
				onlist?.(text, weights);
			} else if (format === 'json') {
				onjson?.(text);
			} else {
				const table = checkCsv(text, format);
				if (!inspect) {
					const first = table.problems[0];
					if (first)
						throw new ToolError(
							phrase('Record {record}: {message} Check the separator or use CSV validator.', {
								record: first.record,
								message: first.detail
							})
						);
					if (!table.rows.length)
						throw new ToolError('Include at least one row below the headings.');
				}
				ontable(table);
			}
			current = true;
		} catch (e) {
			if (!(e instanceof ToolError)) throw e;
			error = messageDetail(e);
		}
	}

	function open(files: (TFile | File)[]) {
		reset();
		started = true;
		const file = files[0];
		if (!file || files.length !== 1) {
			error = phrase('Choose just one {formats} file.', { formats: phrase(formats) });
			return;
		}
		const blob = 'blob' in file ? file.blob : file;
		if (blob.size > MAX_INPUT) {
			error = 'Use a UTF-8 file up to 1 MiB.';
			return;
		}
		const active = new FileReader();
		reader = active;
		active.onerror = () => {
			if (reader !== active) return;
			reader = undefined;
			error = 'Could not read this file. Choose it again or paste its contents.';
		};
		active.onload = () => {
			if (reader !== active) return;
			reader = undefined;
			if (!(active.result instanceof ArrayBuffer)) {
				error = 'Could not read the file as text.';
				return;
			}
			const bytes = new Uint8Array(active.result);
			const sniffed = sniffMime(bytes.subarray(0, 512), file.name);
			const type = sniffed === 'text/plain' && accept.includes(file.type) ? file.type : sniffed;
			if (!accept.includes(type)) {
				error = phrase('Choose a UTF-8 {formats} file.', { formats: phrase(formats) });
				return;
			}
			try {
				text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
			} catch (e) {
				if (!(e instanceof TypeError)) throw e;
				error = 'Could not decode this file. Save it as UTF-8 and try again.';
				return;
			}
			format =
				type === 'application/json'
					? 'json'
					: type === 'text/plain'
						? 'list'
						: type === 'text/tab-separated-values'
							? tab
							: ',';
			submit();
		};
		active.readAsArrayBuffer(blob);
	}

	onMount(() => {
		const files = takeFiles();
		if (files.length) open(files);
		return stop;
	});
</script>

<section class="card pane no-print" aria-label={tr('Input data')}>
	<h2>{onlist ? tr('Numbers or table') : tr('Your table')}</h2>
	<DropZone
		accept={['.csv', '.tsv', ...(onlist ? ['.txt'] : []), ...(onjson ? ['.json'] : []), ...accept]}
		onfiles={open}
		onreject={(message: string) => {
			reset();
			error = message;
		}}
		paste
		variant={started ? 'compact' : 'hero'}
		main={!text.trim()}
		title={started
			? tr('Choose another file')
			: tr('Add a {formats} file', { formats: tr(formats) })}
		hint={tr('UTF-8 · up to 1 MiB · not saved')}
		onsample={started ? undefined : sample}
	/>
	<label>
		{tr('Input format')}
		<select
			class="input"
			bind:value={format}
			disabled={!!reader}
			onchange={() => {
				weights = '';
				invalidate();
			}}
		>
			{#if onlist}<option value="list">{tr('Number list')}</option>{/if}
			<option value=",">{tr('Comma (CSV)')}</option>
			<option value={tab}>{tr('Tab (TSV)')}</option>
			<option value=";">{tr('Semicolon')}</option>
			{#if onjson}<option value="json">{tr('JSON array of objects')}</option>{/if}
		</select>
	</label>
	<label>
		{format === 'list'
			? tr('Values')
			: format === 'json'
				? tr('JSON table')
				: tr('Table with headings')}
		<textarea
			dir="ltr"
			class="input"
			rows="6"
			autocomplete="off"
			spellcheck="false"
			autocapitalize="off"
			placeholder={format === 'list'
				? '13, -2, 7'
				: format === 'json'
					? '[{"id":"001","amount":10}]'
					: tr('Paste a table, including the first row')}
			bind:value={text}
			disabled={!!reader}
			oninput={invalidate}></textarea>
	</label>
	{#if format === 'list'}
		<label>
			{tr('Weights (optional)')}
			<textarea
				dir="ltr"
				class="input"
				rows="2"
				spellcheck="false"
				autocomplete="off"
				placeholder={tr('One per value, in the same order')}
				bind:value={weights}
				disabled={!!reader}
				oninput={invalidate}></textarea>
		</label>
		<p class="muted hint">
			{tr(
				'Separate up to 10,000 numbers with commas, spaces or line breaks. Use a dot for decimals, no thousands separators.'
			)}
		</p>
	{:else if format === 'json'}
		<p class="muted hint">
			{tr(
				'Up to 10,000 flat objects, 128 fields and 100,000 cells. Use the same keys in each row.'
			)}
		</p>
	{:else}
		<p class="muted hint">
			{tr(
				'Up to 10,000 data rows, 128 columns and 100,000 cells. Use double quotes around fields with separators or line breaks.'
			)}
		</p>
	{/if}
	<div class="actions">
		{#if reader}
			<Button
				onclick={() => {
					reset();
					status = 'Reading cancelled.';
				}}
			>
				{tr('Cancel')}
			</Button>
		{:else}
			<Button variant={text.trim() && !current ? 'primary' : 'secondary'} onclick={submit}>
				{action}
			</Button>
		{/if}
		<Button
			variant="ghost"
			icon="rotate-ccw"
			onclick={() => {
				reset();
				started = false;
			}}
		>
			{tr('Reset')}
		</Button>
	</div>
	{#if reader || status}<p role="status">{reader ? tr('Reading file…') : tr(status)}</p>{/if}
	{#if error}<p role="alert">{tr(error)}</p>{/if}
</section>
