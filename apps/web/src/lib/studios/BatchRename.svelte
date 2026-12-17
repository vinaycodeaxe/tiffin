<script lang="ts">
	import type { TFile } from '@tiffin/core';
	import { renamePlan, type RenameOptions, type SelectedFile } from '@tiffin/tools/lib/file-set';
	import { verifyZipCopies, writeZip } from '@tiffin/tools/lib/zip';
	import { throwIfAborted } from '@tiffin/tools/lib/util';
	import { getDevice } from '#lib/engine/executor.js';
	import Button from '#lib/ui/Button.svelte';
	import { fileError } from './applicants/pdf';
	import { studioDownloads } from './downloads';
	import FileRows from './FileRows.svelte';
	import FileSet from './FileSet.svelte';

	let { takeFiles, maxFiles }: { takeFiles: () => TFile[]; maxFiles: number } = $props();
	const downloads = studioDownloads();
	const defaults: RenameOptions = {
		prefix: '',
		suffix: '',
		find: '',
		replacement: '',
		numbering: 'none'
	};
	const maxMB = Math.min(100, Math.floor(getDevice().memoryBudget / 8_000_000));
	let options = $state({ ...defaults });
	let job = $state.raw<AbortController>();
	let status = $state('');
	let error = $state('');

	function reset(clear = false) {
		job?.abort();
		downloads.reset();
		job = undefined;
		error = status = '';
		if (clear) options = { ...defaults };
	}

	async function save(files: TFile[], plan: ReturnType<typeof renamePlan>) {
		reset();
		const copies = files.map(({ type, blob }, i) => ({ name: plan[i]!.name, type, blob }));
		job = new AbortController();
		const { signal } = job;
		status = 'Preparing ZIP…';
		try {
			const zip = await writeZip(copies, {
				level: 'store',
				signal,
				onProgress: (p) => {
					if (!signal.aborted) status = `Writing ZIP · ${Math.round(100 * p)}%`;
				}
			});
			throwIfAborted(signal);
			await verifyZipCopies(zip, copies, signal, (i) => {
				status = `Checking copy ${i + 1} of ${copies.length}…`;
			});
			throwIfAborted(signal);
			downloads.save({ name: 'renamed.zip', blob: zip, type: 'application/zip' });
			status = `Checked all ${copies.length} names and copies byte for byte. Originals unchanged.`;
		} catch (e) {
			if (!signal.aborted) {
				error = `Could not prepare the ZIP. ${fileError(e)}`;
				status = '';
			}
		} finally {
			if (!signal.aborted) job = undefined;
		}
	}
</script>

<FileSet {takeFiles} limit={maxFiles} onreset={reset}>
	{#snippet children(files: SelectedFile[])}
		{@const plan = renamePlan(files, options)}
		{@const collisions = plan.filter((e) => e.collision).length}
		{@const tooLarge = files.reduce((sum, f) => sum + f.blob.size, 0) > maxMB * 1_000_000}
		{@const tooLong = plan.some((e) => e.tooLong)}
		<fieldset disabled={!!job} oninput={() => reset()}>
			<legend>Rename copies</legend>
			<div class="fields">
				<label>
					Prefix <input
						autocomplete="off"
						class="input"
						maxlength="80"
						bind:value={options.prefix}
					/>
				</label>
				<label>
					Suffix <input
						autocomplete="off"
						class="input"
						maxlength="80"
						bind:value={options.suffix}
					/>
				</label>
				<label>
					Numbering
					<select class="input" bind:value={options.numbering}>
						<option value="none">No numbers</option>
						<option value="append">Append -001, -002…</option>
						<option value="replace">Replace name with 001, 002…</option>
					</select>
				</label>
				{#if options.numbering !== 'replace'}
					<label>
						Find in names <input
							autocomplete="off"
							class="input"
							maxlength="80"
							bind:value={options.find}
						/>
					</label>
					<label>
						Replace with <input
							autocomplete="off"
							class="input"
							maxlength="80"
							bind:value={options.replacement}
						/>
					</label>
				{/if}
			</div>
		</fieldset>
		<p class="muted">
			Find matches exact text, not extensions. Copies go into one ZIP without folders. Invalid
			characters are adjusted and names that match across case or Unicode forms are numbered.
		</p>
		<div class="row">
			<h2>Preview</h2>
			<span role="status">
				{collisions}
				{collisions === 1 ? 'collision' : 'collisions'} resolved
			</span>
		</div>
		<FileRows
			label="Rename preview"
			columns={['Original', 'ZIP name', 'Change']}
			rows={plan.map((entry, i) => [
				files[i]!.path,
				entry.name,
				entry.tooLong
					? 'Too long'
					: entry.collision
						? 'Collision · numbered'
						: entry.adjusted
							? 'Adjusted'
							: entry.name === files[i]!.name
								? 'Unchanged'
								: 'Renamed'
			])}
		/>
		{#if tooLarge}<p role="alert">Choose up to {maxMB} MB in total on this device.</p>{/if}
		{#if tooLong}<p role="alert">
				Shorten the marked names to at most 255 UTF-8 bytes. Try replacing names with numbers.
			</p>{/if}
		<div class="row">
			<Button
				variant="primary"
				icon="download"
				busy={!!job}
				disabled={!!job || tooLarge || tooLong}
				onclick={() => save(files, plan)}
			>
				Download ZIP
			</Button>
			{#if job}<Button
					onclick={() => {
						reset();
						status = 'Cancelled. No ZIP downloaded.';
					}}
				>
					Cancel
				</Button>{/if}
			<p role="status">{status}</p>
		</div>
		{#if error}<p role="alert">{error}</p>{/if}
	{/snippet}
</FileSet>

<style>
	fieldset {
		min-width: 0;
		padding: 0;
		margin: 0;
		border: 0;
	}
	legend {
		font-weight: 650;
		margin-bottom: var(--s-2);
	}
	.fields {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 210px), 1fr));
		gap: var(--s-3);
	}
	.input {
		margin-top: var(--s-1);
	}
</style>
