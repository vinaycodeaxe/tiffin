<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';
	import { beforeNavigate } from '$app/navigation';
	import { baseName, formatBytes, uiLabel, type TFile, type UiMessage } from '@tiffin/core';
	import type { FileParts } from '@tiffin/tools/lib/file-parts';
	import type { Differences } from '@tiffin/tools/lib/hex-compare';
	import type { Randomness as Measured } from '@tiffin/tools/lib/hex-randomness';
	import type { Found } from '@tiffin/tools/lib/hex-search';
	import type { Strings as Texts } from '@tiffin/tools/lib/hex-strings';
	import { writeBytes, type ByteFormat } from '@tiffin/tools/lib/hex-text';
	import { loadAhead } from '#lib/ahead.js';
	import { focusFile } from '#lib/focus.js';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { toasts } from '#lib/stores/toasts.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Menu from '#lib/ui/Menu.svelte';
	import { studioDownloads } from '../downloads';
	import PrivateFile from '../PrivateFile.svelte';
	import Change from './Change.svelte';
	import Compare from './Compare.svelte';
	import { HexEditor, Scan, type Search, type Second } from './editor.svelte.js';
	import Find from './Find.svelte';
	import HexView from './HexView.svelte';
	import { readOffset, showOffset } from './offsets';
	import Parts from './Parts.svelte';
	import Randomness from './Randomness.svelte';
	import Strings from './Strings.svelte';
	import Values from './Values.svelte';
	import { hexWorker } from './worker';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();

	const TABS = [
		{ id: 'values', label: uiLabel('Values'), icon: 'binary' },
		{ id: 'change', label: uiLabel('Edit'), icon: 'pencil' },
		{ id: 'find', label: uiLabel('Find'), icon: 'search' },
		{ id: 'strings', label: uiLabel('Strings'), icon: 'letter-text' },
		{ id: 'parts', label: uiLabel('Files inside'), icon: 'package-open' },
		{ id: 'randomness', label: uiLabel('Randomness'), icon: 'chart-column' },
		{ id: 'compare', label: uiLabel('Compare'), icon: 'git-compare' }
	] as const;
	type Tab = (typeof TABS)[number]['id'];
	/** More text than this makes the clipboard slow. */
	const COPY_MOST = 1024 * 1024;

	const downloads = studioDownloads();
	const scans = {
		find: new Scan<Found>(),
		strings: new Scan<Texts & { blob: Blob }>(),
		parts: new Scan<FileParts>(),
		randomness: new Scan<Measured>(),
		compare: new Scan<Differences>()
	};
	let editor = $state.raw<HexEditor>();
	let refused = $state<UiMessage>('');
	let tab = $state<Tab>('values');
	let wanted = $state<'auto' | '8' | '16' | '32'>('auto');
	let decimal = $state(false);
	let extending = $state(false);
	let format = $state<ByteFormat>('hex');
	let search = $state<Search>({ kind: 'text', text: '', matchCase: false });
	let least = $state(4);
	let filter = $state('');
	let second = $state.raw<Second>();
	let to = $state('');
	let lost = $state(false);
	let width = $state(0);
	let fresh = $state(0);
	let tabs = $state<HTMLDivElement>();
	let goField = $state<HTMLInputElement>();
	let findField = $state<HTMLInputElement>();
	let finder = $state<{ step: (by: -1 | 1) => void }>();
	/** What was copied last. Its text can't tell a zero from a full stop, so pasting the same text takes the bytes. */
	let copied: { text: string; bytes: Uint8Array } | undefined;

	const columns = $derived(wanted === 'auto' ? (width < 540 ? 8 : 16) : Number(wanted));
	const marked = $derived(
		tab === 'find' && editor && scans.find.version === editor.version
			? scans.find.result
			: undefined
	);

	function reset() {
		for (const scan of Object.values(scans)) scan.clear();
		downloads.reset();
		second = undefined;
		refused = filter = to = '';
		search = { ...search, text: '' };
		lost = false;
	}
	onDestroy(reset);
	const mayGo = () =>
		!editor?.unsaved || confirm(tr('Your changes aren’t saved. Leave and lose them?'));

	function open(file: TFile) {
		if (!mayGo()) return;
		reset();
		tab = 'values';
		editor = new HexEditor(file.name, file.blob);
		void tick().then(() => document.getElementById('hex-name')?.focus({ preventScroll: true }));
	}
	async function sample() {
		const { hexSample } = await import('@tiffin/tools/lib/hex-sample');
		const type = 'application/octet-stream';
		open({ name: 'example.bin', type, blob: new Blob([hexSample()], { type }) });
	}
	function close() {
		if (!mayGo()) return;
		reset();
		editor = undefined;
		void focusFile();
	}
	beforeNavigate((navigation) => {
		// Closing or reloading the page gets the browser's own question instead.
		if (editor?.unsaved && (navigation.type === 'leave' || !mayGo())) navigation.cancel();
	});

	const nameWith = (addition: string, ext?: string) => {
		const { name } = editor!;
		const base = baseName(name);
		return `${base}${addition}${ext === undefined ? name.slice(base.length) : `.${ext}`}`;
	};
	const type = 'application/octet-stream';
	function saveCopy() {
		if (!editor) return;
		downloads.save({
			name: nameWith(editor.canUndo ? '-edited' : ''),
			type,
			blob: editor.doc.blob()
		});
		editor.saved();
	}
	const savePart = (at: number, length: number, ext = 'bin') =>
		downloads.save({
			name: nameWith(`-${showOffset(at, false)}`, ext),
			type,
			blob: editor!.doc.blob().slice(at, at + length)
		});
	const saveText = (text: BlobPart[]) =>
		downloads.save({
			name: nameWith('-strings', 'txt'),
			type: 'text/plain',
			blob: new Blob(text, { type: 'text/plain' })
		});

	/** True once the bytes are on the clipboard. */
	async function copy(as: ByteFormat): Promise<boolean> {
		if (!editor?.count) return false;
		const { start, count, doc } = editor;
		if (count > COPY_MOST) {
			toasts.show({
				kind: 'error',
				title: tr('This is too much to copy.'),
				body: tr('Save this part as a file instead.')
			});
			return false;
		}
		const write = (bytes: Uint8Array) => {
			copied = { text: writeBytes(bytes, as, start), bytes };
			return copied.text;
		};
		try {
			const bytes = doc.peek(start, count);
			if (bytes) await navigator.clipboard.writeText(write(bytes));
			else {
				const text = doc
					.read(start, count)
					.then((read) => new Blob([write(read)], { type: 'text/plain' }));
				await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text })]);
			}
			toasts.show({ kind: 'success', title: 'Copied to clipboard' });
			return true;
		} catch {
			toasts.show({
				kind: 'error',
				title: "Couldn't copy",
				body: 'Your browser blocked clipboard access — select the text and copy it manually.'
			});
			return false;
		}
	}
	/** Windows gives line breaks back as two signs. */
	const lines = (text?: string) => text?.replaceAll('\r\n', '\n');

	function go() {
		if (!editor || !to.trim()) return;
		const place = readOffset(to, { decimal, cursor: editor.cursor, size: editor.size });
		lost = !place;
		if (place) editor.choose(place.at, place.length);
	}
	async function find(step: -1 | 0 | 1) {
		tab = 'find';
		await tick();
		if (step && search.text) finder?.step(step);
		else findField?.focus();
	}

	/** Arrow keys go from one tab to the next. */
	async function onTabKey(event: KeyboardEvent) {
		const at = TABS.findIndex(({ id }) => id === tab);
		const forth = document.dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
		const back = document.dir === 'rtl' ? 'ArrowRight' : 'ArrowLeft';
		const next = { [forth]: at + 1, [back]: at - 1 + TABS.length, Home: 0, End: TABS.length - 1 }[
			event.key
		];
		if (next === undefined) return;
		event.preventDefault();
		tab = TABS[next % TABS.length]!.id;
		await tick();
		tabs?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
	}

	// The values need the bytes at the cursor, which can be far from the ones on screen.
	$effect(() => {
		const now = editor;
		if (!now) return;
		const { start, version } = now;
		if (!now.doc.peek(start, 16))
			void now.doc.load(start, 16).then(
				() => version === now.version && fresh++,
				() => {}
			);
	});
	onMount(() => {
		// The code that looks through files, for when the connection is gone later.
		return loadAhead(async () => {
			const worker = hexWorker();
			try {
				await worker.run('randomness', { blob: new Blob([]) });
			} finally {
				worker.close();
			}
			await import('@tiffin/tools/lib/hex-sample');
		});
	});
</script>

{#if !editor}
	<PrivateFile
		{takeFiles}
		variant="hero"
		title={tr('Open a file')}
		hint={tr('Any kind and any size. It’s read in pieces on your device, and never changed.')}
		onfile={open}
		onreject={(message: string) => (refused = message)}
		onsample={sample}
	>
		{#snippet alternate()}
			<Button
				size="lg"
				icon="file"
				onclick={() => open({ name: 'new.bin', type, blob: new Blob([]) })}
			>
				{tr('Start empty')}
			</Button>
		{/snippet}
	</PrivateFile>
	{#if refused}<p role="alert">{tr(refused)}</p>{/if}
{:else}
	<div class="desk" class:single={columns > 16}>
		<div class="card bar">
			<DropZone
				multiple={false}
				paste
				title={tr('Open another file')}
				onfiles={([blob]: File[]) => blob && open({ name: blob.name, type: blob.type, blob })}
				onreject={(message: string) => (refused = message)}
			>
				{#snippet children(choose: () => void)}
					<div class="in">
						<h2 id="hex-name" tabindex="-1">
							<bdi>{editor!.name}</bdi>
							<small class="muted"><bdi>{formatBytes(editor!.size)}</bdi></small>
							{#if editor!.unsaved}<small class="changed">
									<Icon name="pencil" size={14} />
									{tr('Changed')}
								</small>{/if}
						</h2>
						<div class="close">
							<Button
								variant="ghost"
								icon="x"
								title={tr('Close')}
								aria-label={tr('Close')}
								onclick={close}
							/>
						</div>
						<div class="actions">
							<Button variant="primary" icon="download" onclick={saveCopy}>
								{tr('Save a copy')}
							</Button>
							<Button icon="folder-open" onclick={choose}>{tr('Open another file')}</Button>
						</div>
					</div>
				{/snippet}
			</DropZone>
			{#if refused}<p role="alert">{tr(refused)}</p>{/if}
		</div>

		<section class="card pane grid" aria-label={tr('Bytes')}>
			<div class="tools">
				<Button
					icon="undo-2"
					title={tr('Undo')}
					aria-label={tr('Undo')}
					disabled={!editor.canUndo}
					onclick={() => editor!.undo()}
				/>
				<Button
					icon="redo-2"
					title={tr('Redo')}
					aria-label={tr('Redo')}
					disabled={!editor.canRedo}
					onclick={() => editor!.redo()}
				/>
				<form
					onsubmit={(event) => {
						event.preventDefault();
						go();
					}}
				>
					<input
						class="input mono"
						autocomplete="off"
						autocapitalize="off"
						spellcheck="false"
						aria-label={tr('Go to offset')}
						placeholder={tr('Go to offset')}
						aria-invalid={lost}
						bind:value={to}
						bind:this={goField}
						oninput={() => (lost = false)}
					/>
					<Button type="submit">{tr('Jump')}</Button>
				</form>
				<div class="touch">
					<Button
						icon="expand"
						aria-pressed={extending}
						variant={extending ? 'primary' : 'secondary'}
						onclick={() => (extending = !extending)}
					>
						{tr('Choose up to…')}
					</Button>
				</div>
				<Menu label={tr('Options')}>
					<label class="option">
						{tr('Bytes in a row')}
						<select class="input" bind:value={wanted}>
							<option value="auto">{tr('Automatic')}</option>
							{#each ['8', '16', '32'] as number (number)}<option value={number}>
									{number}
								</option>{/each}
						</select>
					</label>
					<label class="check option">
						<input type="checkbox" bind:checked={decimal} />
						{tr('Offsets as decimal numbers')}
					</label>
				</Menu>
			</div>
			{#if lost}<p role="alert">{tr('This isn’t a place in the file.')}</p>{/if}
			<div bind:clientWidth={width}>
				{#key editor}
					<HexView
						{editor}
						label={tr('Bytes of {name}', { name: editor.name })}
						{columns}
						{decimal}
						found={marked}
						other={tab === 'compare' ? second : undefined}
						bind:extending
						oncopy={() =>
							copy(editor!.side === 'text' ? 'text' : format === 'text' ? 'hex' : format)}
						copied={(text: string) =>
							lines(text) === lines(copied?.text) ? copied?.bytes : undefined}
						onfind={(step: -1 | 0 | 1) => void find(step)}
						ongoto={() => goField?.select()}
					/>
				{/key}
			</div>
			<p class="state muted">
				<span>
					<code>0x{editor.start.toString(16).toUpperCase()}</code> =
					<code>{editor.start.toLocaleString(language.intl)}</code>
				</span>
				{#if editor.count > 1}
					<span>
						{tr('Chosen: {count} bytes', { count: editor.count.toLocaleString(language.intl) })}
					</span>
				{/if}
				<span class="end">
					{tr('{count} bytes', { count: editor.size.toLocaleString(language.intl) })}
				</span>
			</p>
		</section>

		<section class="card pane side" aria-label={tr('Tools')}>
			<div
				class="tabs"
				role="tablist"
				aria-label={tr('Tools')}
				tabindex="-1"
				onkeydown={onTabKey}
				bind:this={tabs}
			>
				{#each TABS as { id, label, icon } (id)}
					<button
						type="button"
						role="tab"
						id="hex-tab-{id}"
						aria-selected={tab === id}
						aria-controls="hex-panel"
						tabindex={tab === id ? 0 : -1}
						onclick={() => (tab = id)}
					>
						<Icon name={icon} size={18} />
						<span>{tr(label)}</span>
					</button>
				{/each}
			</div>
			{#key editor}
				<div id="hex-panel" class="panel" role="tabpanel" aria-labelledby="hex-tab-{tab}">
					{#if tab === 'values'}
						<Values
							{editor}
							{decimal}
							{fresh}
							bind:format
							oncopy={() => void copy(format)}
							onsave={() => savePart(editor!.start, editor!.count)}
						/>
					{:else if tab === 'change'}
						<Change {editor} />
					{:else if tab === 'find'}
						<Find
							{editor}
							{decimal}
							scan={scans.find}
							bind:search
							bind:field={findField}
							bind:this={finder}
						/>
					{:else if tab === 'strings'}
						<Strings
							{editor}
							{decimal}
							scan={scans.strings}
							bind:least
							bind:filter
							onsave={saveText}
						/>
					{:else if tab === 'parts'}
						<Parts {editor} {decimal} scan={scans.parts} onsave={savePart} />
					{:else if tab === 'randomness'}
						<Randomness {editor} {decimal} scan={scans.randomness} />
					{:else}
						<Compare {editor} {decimal} scan={scans.compare} bind:second />
					{/if}
				</div>
			{/key}
		</section>
	</div>
{/if}

<style>
	.desk {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-4);
		align-items: start;
	}
	@media (min-width: 960px) {
		.desk:not(.single) {
			grid-template-columns: minmax(0, 1fr) 24rem;
		}
		.desk:not(.single) .bar {
			grid-column: 1 / -1;
		}
	}
	@media (max-width: 959.98px) {
		.desk {
			--tall: 46dvh;
		}
	}
	.pane {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-3);
		padding: clamp(var(--s-2), 2vw, var(--s-4));
	}
	.bar {
		padding: 0;
		overflow: clip;
	}
	/* The whole bar takes files that are dropped on it, without looking like a box for them. */
	.bar :global(.drop:not(.over)) {
		border-color: transparent;
		background: none;
	}
	.bar [role='alert'] {
		padding: 0 var(--s-4) var(--s-3);
	}
	.in {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: center;
		gap: var(--s-1) var(--s-2);
		padding: var(--s-2) var(--s-3);
	}
	.in .actions {
		grid-column: 1 / -1;
	}
	@media (min-width: 700px) {
		.in {
			grid-template-columns: minmax(0, 1fr) auto auto;
		}
		.in .actions {
			grid-column: 2;
			grid-row: 1;
		}
	}
	h2 {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 2px var(--s-3);
		min-width: 0;
		font-size: var(--fs-16);
		overflow-wrap: anywhere;
	}
	h2:focus {
		outline: none;
	}
	small {
		font-size: var(--fs-14);
		font-weight: 400;
		letter-spacing: 0;
	}
	.changed {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		color: var(--success);
	}
	.tools {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-2);
	}
	.tools form {
		display: flex;
		flex: 1 1 11rem;
		gap: var(--s-2);
	}
	.tools form .input {
		flex: 1;
		min-width: 0;
		max-width: 14rem;
	}
	.tools :global(details) {
		margin-inline-start: auto;
	}
	.touch {
		display: none;
	}
	@media (pointer: coarse) {
		.touch {
			display: block;
		}
	}
	.option {
		padding: var(--s-2);
	}
	.state {
		display: flex;
		flex-wrap: wrap;
		gap: 2px var(--s-4);
		font-size: var(--fs-14);
		font-variant-numeric: tabular-nums;
	}
	.end {
		margin-inline-start: auto;
	}
	.tabs {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(78px, 1fr));
		gap: 4px;
	}
	.tabs button {
		display: grid;
		justify-items: center;
		align-content: center;
		gap: 4px;
		min-height: 54px;
		padding: 4px 2px;
		border: 1px solid transparent;
		border-radius: var(--r-input);
		background: var(--tile);
		color: var(--muted);
		font-size: var(--fs-12);
		font-weight: 550;
		line-height: var(--lines, 1.2);
		text-align: center;
		overflow-wrap: break-word;
		hyphens: auto;
		cursor: pointer;
	}
	.tabs button:hover {
		color: var(--text);
	}
	.tabs button[aria-selected='true'] {
		border-color: var(--accent);
		background: var(--primary-soft);
		color: var(--text);
	}
	@media (forced-colors: active) {
		.tabs button[aria-selected='true'] {
			outline: 2px solid CanvasText;
		}
	}
	.panel {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-3);
	}
	.desk :global {
		label {
			display: grid;
			gap: var(--s-1);
			min-width: 0;
			font-weight: 600;
			font-size: var(--fs-14);
		}
		.input {
			min-width: 0;
			font-size: var(--fs-16);
			font-weight: 400;
		}
		.fields {
			display: grid;
			grid-template-columns: repeat(2, minmax(0, 1fr));
			gap: var(--s-2);
		}
		.check {
			display: flex;
			align-items: center;
			gap: var(--s-2);
			min-height: 40px;
			font-weight: 400;
			cursor: pointer;
		}
		.check input {
			flex: none;
			width: 24px;
			height: 24px;
			margin: 0;
			accent-color: var(--accent);
		}
		.actions {
			display: flex;
			flex-wrap: wrap;
			align-items: center;
			gap: var(--s-2);
		}
		.hint,
		[role='alert'],
		[role='status'] {
			font-size: var(--fs-14);
		}
		[role='alert'] {
			color: var(--danger);
		}
		.facts {
			margin: 0;
		}
		.facts div {
			display: flex;
			justify-content: space-between;
			gap: var(--s-2);
			padding: var(--s-1) 0;
			border-bottom: 1px solid var(--line);
		}
		dt {
			min-width: 0;
			font-size: var(--fs-14);
			color: var(--muted);
			overflow-wrap: anywhere;
		}
		dd {
			margin: 0;
			font-weight: 600;
			white-space: nowrap;
		}
	}
</style>
