<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, onMount } from 'svelte';
	import { baseName, phrase, uiLabel, type TFile, type UiMessage } from '@tiffin/core';
	import type {
		ColumnUse,
		DuplicateGroup,
		FromTable,
		TableLayout
	} from '@tiffin/tools/lib/contacts';
	import type { DateOrder } from '@tiffin/tools/lib/dates';
	import { displayName, isFile, type Contact, type VcardVersion } from '@tiffin/tools/lib/vcard';
	import { makeFile } from '@tiffin/tools/lib/util';
	import type { TableColumn } from '#lib/engine/jobs/contacts.js';
	import type { SheetInfo } from '#lib/engine/jobs/sheets.js';
	import { StudioWorker } from '#lib/engine/studio-worker.js';
	import Button from '#lib/ui/Button.svelte';
	import DataTable from '#lib/ui/DataTable.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import DataDesk from '../DataDesk.svelte';
	import { studioDownloads } from '../downloads';
	import { picked } from '../file-selection';
	import { choiceOf, choices } from './contact-uses';
	import { focusOn } from './focus';
	import { sheetLimits } from './limits';
	import SheetChoice from './SheetChoice.svelte';
	import { Task } from './task.svelte.js';
	import TaskStatus from './TaskStatus.svelte';

	let {
		takeFiles,
		accept,
		maxFiles = 500
	}: { takeFiles: () => TFile[]; accept: string[]; maxFiles?: number } = $props();

	const GROUPS = 20;
	const ROWS = 20;
	const worker = new StudioWorker('contacts');
	const downloads = studioDownloads();
	const opening = new Task();
	const checking = new Task();
	const saving = new Task();
	/** What was opened, for the page. */
	let source = $state('');
	/** The start of a saved file's name. */
	let base = 'contacts';
	let refused = $state<UiMessage>('');
	let notes = $state.raw<UiMessage[]>([]);
	let sheets = $state.raw<SheetInfo[]>([]);
	let sheet = $state(0);
	let columns = $state.raw<TableColumn[]>([]);
	let uses = $state.raw<(ColumnUse | null)[]>([]);
	/** Which way round the table writes its dates, and what to do when that could be either. */
	let dates = $state.raw<FromTable['dates']>('clear');
	let order = $state<DateOrder>('dmy');
	/** Dates in the table whose year it doesn't show, and whether to do without those years. */
	let hidden = $state(0);
	let leaveYears = $state(true);
	let unread = $state.raw<FromTable['unread']>([]);
	let contacts = $state.raw<Contact[]>([]);
	/** Lists as they were before each merge. */
	let past = $state.raw<Contact[][]>([]);
	let groups = $state.raw<DuplicateGroup[]>([]);
	/** False while the list is new or has changed, also when the search was cancelled. */
	let searched = $state(false);
	/** Contacts with details that go into the notes, in Outlook's layout and in version 2.1. */
	let noted = $state.raw({ outlook: 0, old: 0 });
	let dismissed = $state.raw<ReadonlySet<string>>(new Set());
	/** Ticks that someone has changed, by the contact's number. */
	let ticks = $state.raw<ReadonlyMap<number, boolean>>(new Map());
	let shownGroups = $state(GROUPS);
	let search = $state('');
	let format = $state<'vcf' | 'xlsx' | 'csv'>('xlsx');
	let version = $state<VcardVersion>('3.0');
	let layout = $state<TableLayout>('plain');

	const numbers = new WeakMap<Contact, number>();
	let last = 0;
	/** The same contact keeps its number while the list around it changes. */
	function numberOf(contact: Contact): number {
		let number = numbers.get(contact);
		if (number === undefined) numbers.set(contact, (number = ++last));
		return number;
	}
	const signature = (group: DuplicateGroup) =>
		group.members.map((i) => numberOf(contacts[i]!)).join(' ');

	const listed = $derived(
		contacts.map((contact) => [
			displayName(contact),
			contact.phones.map(({ value }) => value).join(', '),
			contact.emails.map(({ value }) => value).join(', '),
			contact.company
		])
	);
	const found = $derived.by(() => {
		const wanted = search.trim().toLowerCase();
		return wanted
			? listed.filter((row) => row.some((text) => text.toLowerCase().includes(wanted)))
			: listed;
	});
	const open = $derived(groups.filter((group) => !dismissed.has(signature(group))));
	const copies = $derived(open.filter((group) => group.identical));
	const unsure = $derived(open.filter((group) => !group.identical));
	const withFiles = $derived(
		contacts.filter((contact) => contact.photo || contact.other.some(isFile)).length
	);
	const intoNotes = $derived.by(() => {
		if (format === 'vcf') return version === '2.1' ? noted.old : 0;
		return layout === 'outlook' ? noted.outlook : 0;
	});

	onMount(() => {
		const files = takeFiles();
		if (files.length) void add(files);
	});
	onDestroy(() => worker.close());

	function reset() {
		worker.close();
		downloads.reset();
		for (const task of [opening, checking, saving]) task.clear();
		source = search = '';
		refused = '';
		notes = sheets = columns = uses = unread = [];
		dates = 'clear';
		order = 'dmy';
		hidden = 0;
		leaveYears = true;
		show([]);
	}

	function close() {
		reset();
		void focusOn('contacts-file');
	}

	/** A new list: nothing that was decided about the last one applies. */
	function show(list: Contact[]) {
		contacts = list;
		past = [];
		groups = [];
		searched = false;
		noted = { outlook: 0, old: 0 };
		dismissed = new Set();
		ticks = new Map();
		shownGroups = GROUPS;
	}

	const isTable = ({ name }: TFile) => /\.(?:xlsx|xlsm|xlsb|xls|ods|csv|tsv)$/i.test(name);

	async function add(files: TFile[]) {
		reset();
		if (files.length > maxFiles)
			return void (refused = phrase('Use up to {count} files at a time.', { count: maxFiles }));
		const [first] = files;
		if (!first) return;
		if (files.some(isTable)) {
			if (files.length > 1)
				return void (refused = uiLabel('Choose one table at a time, or only .vcf files.'));
			return openTable(first);
		}
		const doing =
			files.length > 1
				? phrase('Reading {count} files…', { count: files.length })
				: phrase('Reading {name}…', { name: first.name });
		await opening.run(doing, async () => {
			const read = await worker.run('read', { files });
			source = files.length > 1 ? tr('{count} .vcf files', { count: files.length }) : first.name;
			base = files.length > 1 ? 'contacts' : baseName(first.name);
			notes = [
				...(read.versions.length
					? [phrase('Read as vCard {versions}.', { versions: read.versions.join(', ') })]
					: []),
				...(read.cut
					? [
							uiLabel(
								'The last contact is cut off, as when a download stops early. Copy the file again if someone is missing.'
							)
						]
					: []),
				...(read.unread.length
					? [
							phrase(
								read.unread.length === 1
									? 'Line {line} couldn’t be read.'
									: '{count} lines couldn’t be read, starting with line {line}.',
								{ count: read.unread.length.toLocaleString('en-US'), line: read.unread[0]! }
							)
						]
					: [])
			];
			show(read.contacts);
			format = 'xlsx';
		});
		await check();
	}

	async function openTable(file: TFile) {
		const done = await opening.run(phrase('Reading {name}…', { name: file.name }), async () => {
			const opened = await worker.run(
				'open',
				{ id: 0, file, limits: sheetLimits() },
				{ keep: 'file' }
			);
			source = file.name;
			base = baseName(file.name);
			sheets = opened;
			format = 'vcf';
			await pick(
				Math.max(
					0,
					opened.findIndex((info) => !info.hidden && info.rows > 0)
				)
			);
		});
		if (done) await convert();
	}

	async function pick(next: number) {
		sheet = next;
		columns = await worker.run('columns', {
			book: 0,
			sheet: next,
			header: sheets[next]!.header
		});
		uses = columns.map(({ use }) => use);
	}

	async function pickHeader(next: number, header: number) {
		const done = await opening.run(uiLabel('Reading…'), async () => {
			const info = await worker.run('look', { book: 0, sheet: next, header });
			sheets = sheets.map((old, i) => (i === next ? info : old));
			await pick(next);
		});
		if (done) await convert();
	}

	/** Contacts from the table, as its columns are described now. */
	async function convert() {
		downloads.reset();
		const now = uses;
		const done = await checking.run(uiLabel('Reading contacts…'), async () => {
			const made = await worker.run('fromTable', {
				ref: { book: 0, sheet, header: sheets[sheet]!.header },
				uses: now,
				order,
				hiddenYears: !leaveYears
			});
			show(made.contacts);
			({ dates, hidden } = made);
			unread = made.unread;
			notes = [
				...(made.shortened.length
					? [
							phrase(
								made.shortened.length === 1
									? 'A spreadsheet has rounded the phone number in row {row}, and its last digits are gone. Set that column to Text in the original table and export it again.'
									: 'A spreadsheet has rounded phone numbers in {count} rows, such as row {row}, and the last digits are gone. Set that column to Text in the original table and export it again.',
								{
									count: made.shortened.length.toLocaleString('en-US'),
									row: made.shortened[0]!
								}
							)
						]
					: []),
				...(made.skipped
					? [
							phrase(
								made.skipped === 1
									? 'One row has nothing in the chosen columns.'
									: '{count} rows have nothing in the chosen columns.',
								{ count: made.skipped.toLocaleString('en-US') }
							)
						]
					: [])
			];
		});
		if (checking.error) {
			show([]);
			unread = [];
			dates = 'clear';
			hidden = 0;
		}
		if (done) await check();
	}

	async function check() {
		const list = contacts;
		if (!list.length) return;
		await checking.run(uiLabel('Looking for duplicates…'), async () => {
			// This takes no time, and the page needs it even when the search is cancelled.
			const counts = await worker.run('noted', { contacts: list });
			if (list === contacts) noted = counts;
			const found = await worker.run('duplicates', { contacts: list });
			if (list !== contacts) return;
			groups = found;
			searched = true;
		});
	}

	/** After a change to the list. Duplicates are positions in it, so the old ones say nothing now. */
	async function settle(list: Contact[], before: Contact[][]) {
		downloads.reset();
		contacts = list;
		past = before;
		groups = [];
		searched = false;
		await check();
		await refocus();
	}

	/** The button that was pressed is gone, so carry on from the next thing to check. */
	const refocus = () => focusOn('duplicates', 'contacts-list');

	/** Puts one contact where the first of its duplicates was. */
	async function merge(members: number[]) {
		const before = contacts;
		let merged: Contact | undefined;
		await checking.run(uiLabel('Merging…'), async () => {
			const same = members.map((i) => before[i]!);
			({ contact: merged } = await worker.run('merge', { contacts: same }));
		});
		if (!merged) return;
		const rest = members.slice(1);
		const list = before.map((contact, i) => (i === members[0] ? merged! : contact));
		await settle(
			list.filter((_, i) => !rest.includes(i)),
			[...past, before]
		);
	}

	/** Copies are the same in every detail, so the first of each is all there is to keep. */
	function dropCopies() {
		const extra = new Set(copies.flatMap((group) => group.members.slice(1)));
		return settle(
			contacts.filter((_, i) => !extra.has(i)),
			[...past, contacts]
		);
	}

	const undo = () => settle(past.at(-1)!, past.slice(0, -1));

	async function keepApart(group: DuplicateGroup) {
		dismissed = new Set([...dismissed, signature(group)]);
		await refocus();
	}

	const joined = (group: DuplicateGroup) =>
		group.members.filter((i) => ticks.get(numberOf(contacts[i]!)) ?? group.likely.includes(i));
	function toggle(contact: Contact, on: boolean) {
		ticks = new Map([...ticks, [numberOf(contact), on]]);
	}
	/** A contact has one photo, so merging these loses the others. */
	const photosDiffer = (members: number[]) =>
		new Set(
			members.flatMap((i) => {
				const { photo } = contacts[i]!;
				return photo ? ['url' in photo ? photo.url : photo.data] : [];
			})
		).size > 1;

	const sharing = {
		name: uiLabel('Same name'),
		phone: uiLabel('Same number'),
		email: uiLabel('Same email')
	};
	const facts = (contact: Contact) =>
		[
			...contact.phones.map(({ value }) => value),
			...contact.emails.map(({ value }) => value),
			contact.company,
			contact.title,
			...contact.addresses.map(({ street, city }) => [street, city].filter(Boolean).join(', ')),
			contact.birthday,
			contact.notes
		].filter(Boolean);

	/** A guess that says more than the choices do, in words. */
	function wording(use: ColumnUse): string {
		if (use.field === 'type') return tr('What kind of number, address or other detail it is');
		const near = choices.find(
			({ use: choice }) =>
				choice.field === use.field &&
				choice.part === use.part &&
				(use.field === 'address' || choice.type === 'other' || !choice.type)
		);
		return use.type && use.type !== 'other'
			? `${tr(near?.label ?? use.field)} (${use.type})`
			: tr(near?.label ?? use.field);
	}
	function setUse(index: number, value: string) {
		uses = uses.map((use, i) =>
			i !== index
				? use
				: value === 'none'
					? null
					: value === 'guess'
						? columns[index]!.use
						: choices[Number(value)]!.use
		);
		void convert();
	}

	async function sample() {
		let text = '';
		await opening.run(uiLabel('Making an example…'), async () => {
			text = await worker.run('sample', undefined);
		});
		if (text) await add([makeFile('example.vcf', 'text/vcard', text)]);
	}

	async function save() {
		downloads.reset();
		// As chosen now, even if something else is chosen before the file is ready.
		const chosen = { contacts, layout, format, version };
		const name = `${base}.${format}`;
		await saving.run(uiLabel('Making the file…'), async () => {
			const blob =
				chosen.format === 'vcf'
					? await worker.run('saveVcards', chosen)
					: await worker.run('saveTable', { ...chosen, format: chosen.format });
			downloads.save({ name, type: blob.type, blob });
		});
	}
</script>

<svelte:window onpagehide={reset} />

<DataDesk single={!source}>
	<section class="card pane" aria-labelledby="contacts-file">
		<h2 id="contacts-file" tabindex="-1">{tr('Contacts')}</h2>
		<DropZone
			accept={['.vcf', '.vcard', '.xlsx', '.xls', '.xlsm', '.ods', '.csv', '.tsv', ...accept]}
			paste
			onreject={(message: string) => (refused = message)}
			onfiles={(files: File[]) => add(files.map(picked))}
			variant={source ? 'compact' : 'hero'}
			title={source ? tr('Open other contacts') : tr('Add .vcf files, or an Excel or CSV table')}
			hint={source || tr('Nothing is saved or remembered')}
			onsample={source ? undefined : sample}
		/>
		{#if source}
			<div class="actions">
				<Button variant="ghost" icon="x" onclick={close}>{tr('Close')}</Button>
			</div>
		{/if}
		{#if refused}<p role="alert">{tr(refused)}</p>{/if}
		<TaskStatus task={opening} oncancel={() => worker.cancel()} />
		{#each notes as note, i (i)}<p class="hint">{tr(note)}</p>{/each}

		{#if columns.length}
			<SheetChoice {sheets} {sheet} onpick={pickHeader} />
			<div>
				<h3 id="contact-columns">{tr('What each column holds')}</h3>
				<p class="hint muted">{tr('Check these against the values under each heading.')}</p>
			</div>
			<ul class="columns" aria-labelledby="contact-columns">
				{#each columns as column, i (i)}
					{@const use = uses[i] ?? null}
					{@const odd = column.use && choiceOf(column.use) < 0}
					<li>
						<label>
							<span><bdi>{column.name}</bdi></span>
							<span class="hint muted">
								<bdi>{column.values.join(' · ') || tr('Blank in every row')}</bdi>
							</span>
							<select
								class="input"
								value={use === null ? 'none' : choiceOf(use) < 0 ? 'guess' : String(choiceOf(use))}
								onchange={(e) => setUse(i, e.currentTarget.value)}
							>
								{#if odd}<option value="guess">{wording(column.use)}</option>{/if}
								<option value="none">{tr('Leave out')}</option>
								{#each choices as { label }, at (at)}
									<option value={String(at)}>{tr(label)}</option>
								{/each}
							</select>
						</label>
					</li>
				{/each}
			</ul>
			{#if dates === 'unclear'}
				<div class="group">
					<p>{tr('The table has dates such as 03/04/2026. Which comes first?')}</p>
					<Segmented
						label={tr('Order in dates')}
						bind:value={
							() => order,
							(next) => {
								order = next;
								void convert();
							}
						}
						options={[
							{ value: 'dmy', label: uiLabel('Day: 3 April') },
							{ value: 'mdy', label: uiLabel('Month: 4 March') }
						]}
					/>
				</div>
			{/if}
			{#if hidden}
				<div class="group">
					<p>
						{tr(
							'Dates with a hidden year: {count}. Spreadsheets add the current year when someone types only the day and month.',
							{ count: hidden.toLocaleString(language.intl) }
						)}
					</p>
					<label class="check">
						<input
							type="checkbox"
							checked={leaveYears}
							onchange={(e) => {
								leaveYears = e.currentTarget.checked;
								void convert();
							}}
						/>
						{tr('Leave out the hidden years')}
					</label>
				</div>
			{/if}
			{#if unread.length}
				<div class="group" role="status">
					<p>{tr('Dates that can’t be read go into the notes:')}</p>
					<ul>
						{#each unread.slice(0, ROWS) as { row, text }, i (i)}
							<li class="hint">{tr('Row {row}: {text}', { row, text })}</li>
						{/each}
					</ul>
					{#if unread.length > ROWS}
						<p class="hint muted">
							{tr('And {count} more.', {
								count: (unread.length - ROWS).toLocaleString(language.intl)
							})}
						</p>
					{/if}
				</div>
			{/if}
		{/if}
	</section>

	{#if source}
		<section class="card pane" aria-labelledby="contacts-list">
			<h2 id="contacts-list" tabindex="-1" aria-live="polite">
				{contacts.length === 1
					? tr('One contact')
					: tr('{count} contacts', { count: contacts.length.toLocaleString(language.intl) })}
			</h2>
			<TaskStatus task={checking} oncancel={() => worker.cancel()} />
			{#if past.length}
				<div class="actions">
					<Button size="sm" icon="undo-2" disabled={checking.busy} onclick={undo}>
						{tr('Undo the last merge')}
					</Button>
				</div>
			{/if}
			{#if contacts.length}
				{#if contacts.length > 10}
					<label>
						{tr('Find a contact')}
						<input class="input" type="search" autocomplete="off" bind:value={search} />
					</label>
				{/if}
				<DataTable
					label={tr('Contact list')}
					columns={[tr('Full name'), tr('Phone'), tr('Email'), tr('Company')]}
					rows={found}
					height={320}
				/>
				{#if open.length}
					<div>
						<h3 id="duplicates" tabindex="-1">{tr('Possible duplicates')}</h3>
						<p class="hint muted">
							{tr(
								'Families and offices share numbers, so only names that match are ticked. Tick everyone who is the same person, then merge. Details that differ go into the notes.'
							)}
						</p>
					</div>
					{#if copies.length}
						<div class="group">
							<p>
								{copies.length === 1
									? tr('One contact is there more than once, exactly the same.')
									: tr('{count} contacts are there more than once, exactly the same.', {
											count: copies.length.toLocaleString(language.intl)
										})}
							</p>
							<div class="actions">
								<Button icon="copy" disabled={checking.busy} onclick={dropCopies}>
									{tr('Remove the extra copies')}
								</Button>
							</div>
						</div>
					{/if}
					{#each unsure.slice(0, shownGroups) as group (signature(group))}
						{@const chosen = joined(group)}
						<fieldset class="group">
							<legend>{group.shared.map((kind) => tr(sharing[kind])).join(' · ')}</legend>
							{#each group.members as i (i)}
								{@const contact = contacts[i]!}
								<label class="check">
									<input
										type="checkbox"
										checked={chosen.includes(i)}
										onchange={(e) => toggle(contact, e.currentTarget.checked)}
									/>
									<span>
										<strong><bdi>{displayName(contact) || tr('No name')}</bdi></strong>
										<span class="hint muted"><bdi>{facts(contact).join(' · ')}</bdi></span>
									</span>
								</label>
							{/each}
							{#if photosDiffer(chosen)}
								<p class="hint">
									{tr('These have different photos. Only the first one is kept.')}
								</p>
							{/if}
							<div class="actions">
								<Button
									size="sm"
									disabled={checking.busy || chosen.length < 2}
									onclick={() => merge(chosen)}
								>
									{chosen.length > 2
										? tr('Merge these {count}', { count: chosen.length })
										: tr('Merge')}
								</Button>
								<Button size="sm" variant="ghost" onclick={() => keepApart(group)}>
									{tr('Keep apart')}
								</Button>
							</div>
						</fieldset>
					{/each}
					{#if unsure.length > shownGroups}
						<Button onclick={() => (shownGroups += GROUPS)}>
							{tr('Show more ({count} left)', {
								count: (unsure.length - shownGroups).toLocaleString(language.intl)
							})}
						</Button>
					{/if}
				{:else if contacts.length > 1 && searched}
					<p class="good">
						<Icon name="circle-check" size={18} />
						{tr('No duplicates left to check.')}
					</p>
				{:else if contacts.length > 1 && !checking.busy && !checking.unloaded}
					<div class="actions">
						<Button icon="search" onclick={() => settle(contacts, past)}>
							{tr('Find duplicates')}
						</Button>
					</div>
				{/if}

				<h3>{tr('Save as')}</h3>
				<Segmented
					label={tr('File type')}
					bind:value={format}
					options={[
						{ value: 'xlsx', label: 'Excel (.xlsx)' },
						{ value: 'csv', label: 'CSV' },
						{ value: 'vcf', label: 'vCard (.vcf)' }
					]}
				/>
				{#if format === 'vcf'}
					<label>
						{tr('vCard version')}
						<select class="input" bind:value={version}>
							<option value="3.0">{tr('3.0, for most phones and apps')}</option>
							<option value="4.0">{tr('4.0, the newest')}</option>
							<option value="2.1">{tr('2.1, for older phones')}</option>
						</select>
					</label>
				{:else}
					<label>
						{tr('Columns')}
						<select class="input" bind:value={layout}>
							<option value="plain">{tr('Every detail in a column of its own')}</option>
							<option value="google">{tr('As Google Contacts imports them')}</option>
							<option value="outlook">{tr('As Outlook imports them')}</option>
						</select>
					</label>
					{#if withFiles}
						<p class="hint">
							{withFiles === 1
								? tr(
										'A table can’t hold photos or other files, so those of one contact are left out. A vCard keeps them.'
									)
								: tr(
										'A table can’t hold photos or other files, so those of {count} contacts are left out. A vCard keeps them.',
										{ count: withFiles.toLocaleString(language.intl) }
									)}
						</p>
					{/if}
				{/if}
				{#if intoNotes}
					<p class="hint">
						{intoNotes === 1
							? tr(
									'One contact has details that this kind of file has no place for. They go into its notes.'
								)
							: tr(
									'{count} contacts have details that this kind of file has no place for. They go into their notes.',
									{ count: intoNotes.toLocaleString(language.intl) }
								)}
					</p>
				{/if}
				<div class="actions">
					<Button
						variant="primary"
						icon="download"
						disabled={saving.busy || checking.busy}
						onclick={save}
					>
						{tr('Save contacts')}
					</Button>
				</div>
				<TaskStatus task={saving} oncancel={() => worker.cancel()} />
			{/if}
		</section>
	{/if}
</DataDesk>

<style>
	.columns {
		display: grid;
		gap: var(--s-3);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.columns li {
		padding-top: var(--s-3);
		border-top: 1px solid var(--line);
	}
	.columns .hint {
		overflow: hidden;
		font-weight: 400;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.group {
		display: grid;
		gap: var(--s-2);
		min-width: 0;
		margin: 0;
		padding: var(--s-3);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
	}
	legend {
		padding: 0 var(--s-1);
		font-size: var(--fs-14);
		font-weight: 600;
	}
	.group .check span {
		display: grid;
		min-width: 0;
	}
	.group ul {
		display: grid;
		gap: var(--s-1);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.good {
		display: flex;
		align-items: center;
		gap: var(--s-2);
	}
	.good :global(svg) {
		color: var(--success);
	}
</style>
