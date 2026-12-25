<script lang="ts">
	import { phrase, uiLabel, type UiMessage, type TFile } from '@tiffin/core';

	import { tr } from '#lib/i18n/messages.svelte.js';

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
	let status = $state<UiMessage>('');
	let error = $state<UiMessage>('');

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
					if (!signal.aborted)
						status = phrase('Writing ZIP · {value}%', { value: Math.round(100 * p) });
				}
			});
			throwIfAborted(signal);
			await verifyZipCopies(zip, copies, signal, (i) => {
				status = phrase('Checking copy {index} of {count}…', {
					index: i + 1,
					count: copies.length
				});
			});
			throwIfAborted(signal);
			downloads.save({ name: 'renamed.zip', blob: zip, type: 'application/zip' });
			status = phrase('Checked all {count} names and copies byte for byte. Originals unchanged.', {
				count: copies.length
			});
		} catch (e) {
			if (!signal.aborted) {
				error = phrase('Could not prepare the ZIP. {value}', { value: phrase(fileError(e)) });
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
			<legend>{tr('Rename copies')}</legend>
			<div class="fields">
				<label>
					{tr('Prefix')}
					<input autocomplete="off" class="input" maxlength="80" bind:value={options.prefix} />
				</label>
				<label>
					{tr('Suffix')}
					<input autocomplete="off" class="input" maxlength="80" bind:value={options.suffix} />
				</label>
				<label>
					{tr('Numbering')}
					<select class="input" bind:value={options.numbering}>
						<option value="none">{tr('No numbers')}</option>
						<option value="append">{tr('Append -001, -002…')}</option>
						<option value="replace">{tr('Replace name with 001, 002…')}</option>
					</select>
				</label>
				{#if options.numbering !== 'replace'}
					<label>
						{tr('Find in names')}
						<input autocomplete="off" class="input" maxlength="80" bind:value={options.find} />
					</label>
					<label>
						{tr('Replace with')}
						<input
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
			{tr(
				'Find matches exact text, not extensions. Copies go into one ZIP without folders. Invalid characters are adjusted and names that match across case or Unicode forms are numbered.'
			)}
		</p>
		<div class="row">
			<h2>{tr('Preview')}</h2>
			<span role="status">
				{tr('{collisions} {value} resolved', {
					collisions,
					value: collisions === 1 ? tr('collision') : tr('collisions')
				})}
			</span>
		</div>
		<FileRows
			label={tr('Rename preview')}
			columns={['Original', uiLabel('ZIP name'), uiLabel('Change')]}
			rows={plan.map((entry, i) => [
				files[i]!.path,
				entry.name,
				entry.tooLong
					? tr('Too long')
					: entry.collision
						? tr('Collision · numbered')
						: entry.adjusted
							? tr('Adjusted')
							: entry.name === files[i]!.name
								? tr('Unchanged')
								: tr('Renamed')
			])}
		/>
		{#if tooLarge}<p role="alert">
				{tr('Choose up to {maxMB} MB in total on this device.', { maxMB })}
			</p>{/if}
		{#if tooLong}<p role="alert">
				{tr(
					'Shorten the marked names to at most 255 UTF-8 bytes. Try replacing names with numbers.'
				)}
			</p>{/if}
		<div class="row">
			<Button
				variant="primary"
				icon="download"
				busy={!!job}
				disabled={!!job || tooLarge || tooLong}
				onclick={() => save(files, plan)}
			>
				{tr('Download ZIP')}
			</Button>
			{#if job}<Button
					onclick={() => {
						reset();
						status = 'Cancelled. No ZIP downloaded.';
					}}
				>
					{tr('Cancel')}
				</Button>{/if}
			<p role="status">{tr(status)}</p>
		</div>
		{#if error}<p role="alert">{tr(error)}</p>{/if}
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
