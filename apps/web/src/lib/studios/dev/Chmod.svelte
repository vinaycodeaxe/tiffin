<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { messageDetail, uiLabel, type UiMessage } from '@tiffin/core';
	import {
		lettersOf,
		notesOn,
		numberFor,
		numberOf,
		readCommand,
		readLetters,
		readNumber,
		SETGID,
		SETUID,
		STICKY,
		USUAL,
		wordsOf,
		type Command
	} from '@tiffin/tools/dev/chmod';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { cancelQueryWrite, readQuery, writeQuery } from '#lib/url-state.js';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import CalcActions from '../CalcActions.svelte';

	const ROWS = [uiLabel('Owner'), uiLabel('Group'), uiLabel('Others')];
	const RIGHTS = [
		{ bit: 4, label: uiLabel('Can read') },
		{ bit: 2, label: uiLabel('Can write') },
		{ bit: 1, label: uiLabel('Can run') }
	];
	const SPECIAL: { bit: number; name: string; file: UiMessage; folder: UiMessage }[] = [
		{
			bit: SETUID,
			name: 'setuid',
			file: uiLabel('Whoever runs it gets the rights of its owner.'),
			folder: uiLabel('Does nothing for a folder.')
		},
		{
			bit: SETGID,
			name: 'setgid',
			file: uiLabel('Whoever runs it gets the rights of its group.'),
			folder: uiLabel('New files in it belong to its group.')
		},
		{
			bit: STICKY,
			name: 'sticky bit',
			file: uiLabel('Does nothing for a file.'),
			folder: uiLabel('People can only delete their own files in it.')
		}
	];
	type Field = 'number' | 'letters' | 'command';

	let mode = $state(0o755);
	let isFolder = $state(false);
	/** All modes so far, for the same file or folder. */
	let had = $state(0);
	/** Around the mode in a command: `sudo chmod -R` and the names. */
	let start = $state('chmod');
	let names = $state('');
	/** What somebody types, which needn't be right yet, and the mode when they began. */
	let typing = $state<{ field: Field; text: string; before: number; read?: Command }>();
	let error = $state<UiMessage>('');

	/** Special bits that somebody took away. A command has to say so, as not every system drops them by itself. */
	const lost = $derived(had & ~mode & (STICKY | (isFolder ? SETUID | SETGID : 0)));
	const command = $derived(
		[start, numberFor(mode, lost), names || (isFolder ? 'folder' : 'file')].join(' ')
	);
	const shown = $derived({ number: numberOf(mode), letters: lettersOf(mode), command });
	const valueOf = (field: Field) => (typing?.field === field ? typing.text : shown[field]);
	/** On Linux, `chmod 755` leaves a folder its setgid, and on macOS it doesn't. */
	const isUnclear = $derived(
		!!typing?.read && !typing.read.isChange && parseInt(typing.read.written, 8) !== mode
	);
	/** What somebody typed, as long as it's right: `chmod -R a+rX www` does something else than its number. */
	const copied = $derived(
		typing?.read && !error && !isUnclear
			? `${start} ${typing.read.written} ${names}`.trim()
			: command
	);
	const notes = $derived(notesOn(mode, isFolder));
	/** With -R, it's for a folder and everything in it. */
	const IS_DEEP = /\s(?:-[a-zA-Z]*R|--recursive)/;
	const isDeep = $derived(IS_DEEP.test(start));
	// Only folders and programs get the right to run then, and no program gets setuid or setgid.
	const deepWords = $derived(wordsOf(mode & 0o1777, 'X', lost));
	const words = $derived(
		[
			start,
			isDeep ? deepWords : wordsOf(mode, 'x', lost),
			names || (isFolder ? 'folder' : 'file')
		].join(' ')
	);
	const everything = $derived(`chmod -R ${deepWords} ${names || 'folder'}`);

	function set(next: number) {
		had |= mode;
		mode = next;
		typing = undefined;
		error = '';
	}
	function take(field: Field, text: string) {
		const before = typing?.field === field ? typing.before : mode;
		had |= before;
		typing = { field, text, before };
		error = '';
		try {
			if (field === 'number') mode = readNumber(text);
			else if (field === 'letters') {
				const read = readLetters(text);
				mode = read.mode;
				if (read.isFolder !== undefined && read.isFolder !== isFolder) had = 0;
				isFolder = read.isFolder ?? isFolder;
			} else {
				isFolder ||= IS_DEEP.test(text);
				const read = readCommand(text, before, isFolder);
				({ mode, start, names } = read);
				typing = { field, text, before, read };
			}
		} catch (e) {
			error = messageDetail(e);
		}
	}
	/** A command stays as it was typed, while `u+x` is more than what the field would show by itself. */
	const leave = (field: Field) => {
		if (!error && field !== 'command') typing = undefined;
	};
	function reset() {
		set(0o755);
		had = 0;
		isFolder = false;
		start = 'chmod';
		names = '';
	}

	onMount(() => {
		const query = readQuery();
		try {
			mode = readNumber(query.get('mode') ?? '755');
		} catch {
			// A link that somebody changed. The usual 755 stays.
		}
		isFolder = query.get('kind') === 'folder';
	});
	onDestroy(cancelQueryWrite);
	let untouched = true;
	$effect(() => {
		const link = {
			mode: mode === 0o755 && !isFolder ? '' : numberOf(mode),
			kind: isFolder ? 'folder' : ''
		};
		if (untouched) untouched = false;
		else writeQuery(link);
	});
</script>

{#snippet field(name: Field, label: string)}
	<label class="field">
		{label}
		<input
			class="input mono"
			dir="ltr"
			autocomplete="off"
			autocapitalize="off"
			spellcheck="false"
			translate="no"
			inputmode={name === 'number' ? 'numeric' : undefined}
			aria-invalid={typing?.field === name && !!error}
			aria-describedby={typing?.field === name && error ? 'chmod-error' : undefined}
			value={valueOf(name)}
			oninput={(e) => take(name, e.currentTarget.value)}
			onblur={() => leave(name)}
		/>
	</label>
{/snippet}

{#snippet line(text: string)}
	<div class="line">
		<code dir="ltr" translate="no">{text}</code>
		<CopyButton {text} label={tr('Copy')} ariaLabel={`${tr('Copy')}: ${text}`} />
	</div>
{/snippet}

<div class="studio">
	<Segmented
		label={tr('File or folder')}
		bind:value={
			() => (isFolder ? 'folder' : 'file'),
			(next) => {
				isFolder = next === 'folder';
				had = 0;
				typing = undefined;
				error = '';
			}
		}
		options={[
			{ value: 'file', label: tr('A file') },
			{ value: 'folder', label: tr('A folder') }
		]}
	/>
	<div class="columns">
		<section class="card pane" aria-labelledby="chmod-rights">
			<h2 id="chmod-rights">{tr('Who may do what')}</h2>
			<table>
				<thead>
					<tr>
						<td></td>
						{#each RIGHTS as { bit, label } (bit)}
							<th scope="col" id={`chmod-${bit}`}>{tr(label)} <small>{bit}</small></th>
						{/each}
						<td></td>
					</tr>
				</thead>
				<tbody>
					{#each ROWS as row, i (row)}
						{@const shift = 6 - i * 3}
						<tr>
							<th scope="row" id={`chmod-row-${i}`}>{tr(row)}</th>
							{#each RIGHTS as { bit } (bit)}
								<td>
									<label>
										<input
											type="checkbox"
											aria-labelledby={`chmod-row-${i} chmod-${bit}`}
											checked={!!(mode & (bit << shift))}
											onchange={() => set(mode ^ (bit << shift))}
										/>
									</label>
								</td>
							{/each}
							<td class="sum mono" aria-hidden="true">{(mode >> shift) & 7}</td>
						</tr>
					{/each}
				</tbody>
			</table>
			<p class="hint">
				{isFolder
					? tr(
							'In a folder, Read shows the names, Write adds and deletes, and Run opens what’s in it.'
						)
					: tr('Read shows what’s in it, Write changes it, and Run starts it as a program.')}
			</p>
			<fieldset>
				<legend>{tr('Special bits')}</legend>
				{#each SPECIAL as { bit, name, file, folder } (bit)}
					<label class="special">
						<input type="checkbox" checked={!!(mode & bit)} onchange={() => set(mode ^ bit)} />
						<span>
							<strong lang="en" translate="no">{name}</strong> <small>{bit >> 9}</small>
							<span class="hint">{tr(isFolder ? folder : file)}</span>
						</span>
					</label>
				{/each}
			</fieldset>
		</section>

		<div class="studio">
			<section class="card pane" aria-label={tr('The same in other words')}>
				<div class="pair">
					{@render field('number', tr('Number'))}
					{@render field('letters', tr('Letters and dashes'))}
				</div>
				{@render field('command', tr('Command'))}
				{#if error}<p class="problem" id="chmod-error" role="alert">{tr(error)}</p>{/if}
				{#if typing?.read && (typing.read.isChange || isUnclear) && !error}
					<p role="status">
						{tr('It makes {after} out of {before}.', {
							after: numberOf(mode),
							before: numberOf(typing.before)
						})}
					</p>
				{/if}
				<div class="row">
					<CopyButton text={copied} label={tr('Copy command')} variant="primary" size="md" />
				</div>
				<p class="hint">{tr('The same with letters:')}</p>
				{@render line(words)}
				{#if isFolder && !isDeep}
					<p class="hint">
						{tr(
							'For everything in it, too. The capital X opens the folders in it, without making every file a program:'
						)}
					</p>
					{@render line(everything)}
				{/if}
			</section>
			{#if notes.length}
				<ul class="card pane notes" aria-live="polite" aria-label={tr('Worth knowing')}>
					{#each notes as { isRisky, text } (text)}
						<li class:risky={isRisky}>
							<Icon name={isRisky ? 'triangle-exclamation-point' : 'info'} size={20} />
							<span>
								{#if isRisky}<strong>{tr('Risky')}</strong>{/if}
								{tr(text)}
							</span>
						</li>
					{/each}
				</ul>
			{/if}
		</div>
	</div>

	<section class="card pane" aria-labelledby="chmod-usual">
		<h2 id="chmod-usual">{tr('Often used')}</h2>
		<ul class="usual">
			{#each USUAL as [value, folder, text] (text)}
				<li>
					<button
						type="button"
						aria-pressed={mode === value && isFolder === folder}
						onclick={() => {
							set(value);
							if (isFolder !== folder) had = 0;
							isFolder = folder;
						}}
					>
						<strong class="mono">{numberOf(value)}</strong>
						<span class="mono letters" aria-hidden="true">
							<bdi dir="ltr">{lettersOf(value)}</bdi>
						</span>
						<span>{tr(text)}</span>
					</button>
				</li>
			{/each}
		</ul>
	</section>
	<CalcActions onreset={reset} />
</div>

<style>
	.studio,
	.pane,
	.field,
	.columns {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		align-content: start;
	}
	.studio,
	.columns {
		gap: var(--s-4);
	}
	@media (width >= 900px) {
		.columns {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	.pane {
		gap: var(--s-3);
		padding: clamp(12px, 3vw, 24px);
	}
	h2 {
		font-size: var(--fs-20);
	}
	table {
		inline-size: 100%;
		border-collapse: collapse;
	}
	th,
	td {
		padding: 0;
		text-align: center;
		font-weight: 600;
	}
	/* Each of these columns is as wide as its longest word. The first one gives way. */
	thead th {
		padding-inline: 2px;
		padding-block-end: 4px;
		overflow-wrap: break-word;
	}
	tbody tr {
		border-block-start: 1px solid var(--line);
	}
	tbody th {
		inline-size: 32%;
		padding-inline-end: var(--s-2);
		text-align: start;
		overflow-wrap: anywhere;
		hyphens: auto;
	}
	@media (width < 400px) {
		th {
			font-size: var(--fs-14);
		}
		thead th {
			font-size: var(--fs-12);
		}
	}
	td label {
		display: grid;
		place-items: center;
		min-block-size: 48px;
		cursor: pointer;
	}
	input[type='checkbox'] {
		flex: none;
		inline-size: 24px;
		block-size: 24px;
		margin: 0;
		accent-color: var(--accent);
	}
	.sum {
		inline-size: 2ch;
		font-size: var(--fs-20);
	}
	small,
	.hint {
		color: var(--muted);
		font-size: var(--fs-14);
		font-weight: 400;
	}
	fieldset {
		display: grid;
		gap: var(--s-2);
		min-inline-size: 0;
		margin: 0;
		padding: 0;
		border: 0;
	}
	legend {
		margin-block-end: var(--s-2);
		padding: 0;
		font-weight: 600;
	}
	.special {
		display: flex;
		gap: var(--s-3);
		min-block-size: 44px;
		cursor: pointer;
	}
	.special .hint {
		display: block;
	}
	.pair {
		display: grid;
		grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
		gap: var(--s-3);
	}
	.field {
		gap: 6px;
		font-size: var(--fs-14);
		font-weight: 600;
	}
	.field .input {
		font-weight: 400;
	}
	.problem {
		color: var(--danger);
	}
	.line {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-2);
		margin-block-start: calc(-1 * var(--s-2));
		padding-block: 4px;
		padding-inline: var(--s-3) 4px;
		border-radius: var(--r-input);
		background: var(--tile);
	}
	.line code {
		min-inline-size: 0;
		font-size: var(--fs-14);
		overflow-wrap: anywhere;
	}
	.line :global(button) {
		flex: none;
	}
	.notes,
	.usual {
		margin: 0;
		list-style: none;
	}
	.notes li {
		display: flex;
		gap: var(--s-3);
	}
	.notes li :global(svg) {
		flex: none;
		margin-block-start: 2px;
		color: var(--muted);
	}
	.notes .risky :global(svg),
	.risky strong {
		color: var(--danger);
	}
	.risky strong {
		display: block;
	}
	.usual {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 340px), 1fr));
		gap: var(--s-2);
		padding: 0;
	}
	.usual button {
		display: grid;
		grid-template-columns: 4ch auto;
		align-content: start;
		align-items: baseline;
		column-gap: var(--s-3);
		inline-size: 100%;
		block-size: 100%;
		padding: var(--s-2) var(--s-3);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		background: none;
		color: inherit;
		font: inherit;
		text-align: start;
		cursor: pointer;
	}
	.usual button[aria-pressed='true'] {
		border-color: var(--accent);
		background: var(--primary-soft);
	}
	.usual .letters {
		color: var(--muted);
		font-size: var(--fs-14);
	}
	.usual button span:last-child {
		grid-column: 2;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-2);
	}
</style>
