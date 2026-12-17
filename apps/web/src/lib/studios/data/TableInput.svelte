<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { sniffMime, ToolError, type TFile } from '@tiffin/core';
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
	let weights = $state('');
	let reader = $state.raw<FileReader>();
	let error = $state('');
	let status = $state('');
	const formats = $derived(onlist ? 'CSV, TSV or TXT' : onjson ? 'CSV, TSV or JSON' : 'CSV or TSV');

	function invalidate() {
		onclear();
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
							`Record ${first.record}: ${first.message} Check the separator or use CSV validator.`
						);
					if (!table.rows.length)
						throw new ToolError('Include at least one row below the headings.');
				}
				ontable(table);
			}
		} catch (e) {
			if (!(e instanceof ToolError)) throw e;
			error = e.message;
		}
	}

	function open(files: (TFile | File)[]) {
		reset();
		const file = files[0];
		if (!file || files.length !== 1) {
			error = `Choose just one ${formats} file.`;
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
				error = `Choose a UTF-8 ${formats} file.`;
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

<section class="card pane no-print" aria-label="Input data">
	<h2>{onlist ? 'Numbers or table' : 'Your table'}</h2>
	<DropZone
		accept={['.csv', '.tsv', ...(onlist ? ['.txt'] : []), ...(onjson ? ['.json'] : []), ...accept]}
		onfiles={open}
		onreject={(message: string) => {
			reset();
			error = message;
		}}
		paste
		title="Drop one {formats} file"
		hint="UTF-8 · up to 1 MiB · not saved"
	/>
	<label>
		Input format
		<select
			class="input"
			bind:value={format}
			disabled={!!reader}
			onchange={() => {
				weights = '';
				invalidate();
			}}
		>
			{#if onlist}<option value="list">Number list</option>{/if}
			<option value=",">Comma (CSV)</option>
			<option value={tab}>Tab (TSV)</option>
			<option value=";">Semicolon</option>
			{#if onjson}<option value="json">JSON array of objects</option>{/if}
		</select>
	</label>
	<label>
		{format === 'list' ? 'Values' : format === 'json' ? 'JSON table' : 'Table with headings'}
		<textarea
			class="input"
			rows="6"
			autocomplete="off"
			spellcheck="false"
			autocapitalize="off"
			placeholder={format === 'list'
				? '13, -2, 7'
				: format === 'json'
					? '[{"id":"001","amount":10}]'
					: 'Paste a table, including the first row'}
			bind:value={text}
			disabled={!!reader}
			oninput={invalidate}></textarea>
	</label>
	{#if format === 'list'}
		<label>
			Weights (optional)
			<textarea
				class="input"
				rows="2"
				spellcheck="false"
				autocomplete="off"
				placeholder="One per value, in the same order"
				bind:value={weights}
				disabled={!!reader}
				oninput={invalidate}></textarea>
		</label>
		<p class="muted hint">
			Separate up to 10,000 numbers with commas, spaces or line breaks. Use a dot for decimals, no
			thousands separators.
		</p>
	{:else if format === 'json'}
		<p class="muted hint">
			Up to 10,000 flat objects, 128 fields and 100,000 cells. Use the same keys in each row.
		</p>
	{:else}
		<p class="muted hint">
			Up to 10,000 data rows, 128 columns and 100,000 cells. Use double quotes around fields with
			separators or line breaks.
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
				Cancel
			</Button>
		{:else}
			<Button variant="primary" onclick={submit}>{action}</Button>
			<Button
				onclick={() => {
					reset();
					text = example;
					submit();
				}}
			>
				Try example
			</Button>
		{/if}
		<Button variant="ghost" icon="rotate-ccw" onclick={reset}>Reset</Button>
	</div>
	{#if reader || status}<p role="status">{reader ? 'Reading file…' : status}</p>{/if}
	{#if error}<p role="alert">{error}</p>{/if}
</section>
