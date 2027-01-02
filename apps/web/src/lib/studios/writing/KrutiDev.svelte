<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { page } from '$app/state';
	import { onDestroy, onMount, tick } from 'svelte';
	import {
		accepts,
		baseName,
		extOf,
		messageDescription,
		phrase,
		ToolError,
		uiLabel,
		type TFile,
		type ToolMeta,
		type UiMessage
	} from '@tiffin/core';
	import {
		findAddresses,
		findEnglish,
		HINDI,
		HINDI_FONTS,
		KRUTI_DEV,
		textOf,
		toKrutiDev,
		toUnicode,
		type Direction
	} from '@tiffin/tools/lib/krutidev';
	import type { WordReport } from '@tiffin/tools/lib/krutidev-word';
	import { decodeText } from '@tiffin/tools/lib/office-csv';
	import { makeFile } from '@tiffin/tools/lib/util';
	import { catalogue } from '#lib/catalogue.js';
	import { StudioWorker } from '#lib/engine/studio-worker.js';
	import { keepFocus } from '#lib/focus.js';
	import { loadError } from '#lib/offline.js';
	import { toTFile } from '#lib/stores/shelf.svelte.js';
	import { ui } from '#lib/stores/ui.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { Task } from '../data/task.svelte.js';
	import TaskStatus from '../data/TaskStatus.svelte';
	import { studioDownloads } from '../downloads';
	import PrivateDownload from '../PrivateDownload.svelte';
	import Workspace from '../publishing/Workspace.svelte';
	import { takeBack } from './take-back';

	let { tool, takeFiles, accept }: { tool: ToolMeta; takeFiles: () => TFile[]; accept: string[] } =
		$props();

	const LIMIT = 300_000;
	/** Longer text waits for a pause in the typing. */
	const LIVE = 20_000;
	/** Phrases to show. More of them are only counted. */
	const MOST = 40;
	const SAMPLE = `कार्यालय प्रधानाचार्य, राजकीय विद्यालय, जयपुर
क्रमांक: 245/2026
दिनांक: 26.12.2026

विषय: वार्षिक समारोह के संबंध में।

सभी विद्यार्थियों को सूचित किया जाता है कि विद्यालय का वार्षिक समारोह 15 जनवरी को होगा। इच्छुक विद्यार्थी अपना नाम WhatsApp समूह में या school@example.com पर भेजें।`;

	let direction = $state<Direction>('unicode');
	const forward = $derived(direction === 'unicode');
	let error = $state<UiMessage>('');

	const list = (items: string[]) =>
		new Intl.ListFormat(language.current, { type: 'conjunction' }).format(items);
	const needsFont = phrase(
		'It only looks right where the {font} font is installed. It isn’t included.',
		{ font: KRUTI_DEV }
	);
	function doubts(unknown: string[], guesses: string[]): UiMessage[] {
		const all: UiMessage[] = [];
		if (unknown.length)
			all.push(phrase('No equivalent, so left as it is: {list}', { list: unknown.join(' ') }));
		if (guesses.length)
			all.push(
				phrase('Curly quotes can stand for श or ष. Check these words: {list}', {
					list: list(guesses)
				})
			);
		return all;
	}

	// ── Text ──
	let text = $state('');
	let source = $state('');
	let name = $state('hindi');
	/** Parts that stay as they are, besides addresses, and the addresses that don't. */
	let chosen = $state.raw<string[]>([]);
	let freed = $state.raw<string[]>([]);
	let box = $state<HTMLTextAreaElement>();
	let parts = $state<HTMLElement>();
	let selection = $state('');
	let timer: ReturnType<typeof setTimeout> | undefined;
	const downloads = studioDownloads();

	const keep = $derived(
		forward
			? [...new Set([...findAddresses(source).filter((part) => !freed.includes(part)), ...chosen])]
			: []
	);
	const converted = $derived(forward ? toUnicode(source, keep) : toKrutiDev(source));
	const output = $derived(textOf(converted));
	const english = $derived(forward ? findEnglish(source, keep) : []);
	const notes = $derived.by(() => {
		const all = doubts([...converted.unknown.keys()], converted.guesses);
		if (!forward && output.trim()) {
			if (/[a-z]/i.test(source))
				all.push(uiLabel('English stays as it is. Give it another font in your document.'));
			all.push(needsFont);
		}
		return all;
	});

	const tooLong = () =>
		phrase('Use up to {count} characters at a time.', {
			count: LIMIT.toLocaleString(language.intl)
		});
	function setText(value: string, whole = false) {
		// What comes first tells which way it goes: only one of the two is in Hindi letters.
		if (!text.trim() && value.trim())
			if (HINDI.test(value)) direction = 'krutidev';
			else if (whole) direction = 'unicode';
		text = value;
		error = '';
		clearTimeout(timer);
		if (value.length <= LIVE) source = value;
		else timer = setTimeout(() => (source = value), 300);
	}
	function type(e: Event & { currentTarget: HTMLTextAreaElement }) {
		const { value } = e.currentTarget;
		// Making it shorter is always fine.
		if (value.length > Math.max(LIMIT, text.length)) {
			takeBack(e.currentTarget, text);
			error = tooLong();
		} else setText(value, e instanceof InputEvent && e.inputType === 'insertFromPaste');
	}

	/** What is selected, with the rest of its first and last word. */
	function select() {
		let { selectionStart: from = 0, selectionEnd: to = 0 } = box ?? {};
		if (from < to) {
			while (from && /\w\w/.test(text.slice(from - 1, from + 1))) from--;
			while (/\w\w/.test(text.slice(to - 1, to + 1))) to++;
		}
		selection = text.slice(from, to).trim();
	}
	const nextPart = () => parts?.querySelector('button') ?? box;
	function keepParts(more: string[]) {
		chosen = [...new Set([...chosen, ...more])];
		freed = freed.filter((part) => !more.includes(part));
		selection = '';
		void keepFocus(nextPart);
	}
	function free(part: string) {
		freed = [...freed, part];
		chosen = chosen.filter((other) => other !== part);
		void keepFocus(nextPart);
	}
	function save() {
		try {
			downloads.save(makeFile(`${name}-${direction}.txt`, 'text/plain', output));
		} catch {
			error = uiLabel('Could not start the download. Check the browser’s download settings.');
		}
	}

	// ── Word files ──
	const worker = new StudioWorker('krutidev');
	const task = new Task();
	let file = $state.raw<TFile>();
	let font = $state<string>(HINDI_FONTS[0]);
	let resize = $state(true);
	let result = $state.raw<{ file: TFile; report: WordReport }>();

	const fileNotes = $derived.by(() => {
		if (!result) return [];
		const { left, unchecked, unknown, guesses, words, drawings } = result.report;
		const all: UiMessage[] = [];
		if (left.length)
			all.push(
				phrase('Words left in their own font: {list}', {
					list: list(left.map(([font, words]) => `${font} (${words})`))
				})
			);
		if (unchecked.length)
			all.push(
				phrase('Not converted, because its letters may be laid out differently: {list}', {
					list: list(unchecked)
				})
			);
		all.push(
			...doubts(
				unknown.map(([c]) => c),
				guesses
			)
		);
		if (drawings) all.push(uiLabel('Text in charts and diagrams isn’t converted.'));
		if (!forward && words) all.push(needsFont);
		return all;
	});

	/** Without a direction, the file goes the way it has more text for. */
	async function convert(wanted?: Direction, again = false) {
		const input = file;
		if (!input) return;
		// Only what was asked last counts.
		if (task.busy) worker.cancel();
		// With other settings, the page stays as it is until the new file is there, and the keyboard where it was.
		if (!again) result = undefined;
		const done = await task.run(phrase('Converting {name}…', { name: input.name }), async () => {
			const made = await worker.run('word', { file: input, font, resize, direction: wanted });
			const { report } = made;
			if (!report.words && !report.unchecked.length)
				throw new ToolError(
					phrase('There is nothing to convert in “{name}”.', { name: input.name }),
					wanted === 'krutidev'
						? 'It has no Hindi in Unicode.'
						: 'It has no Hindi in Kruti Dev 010 or a font like it.'
				);
			direction = made.direction;
			result = {
				file: makeFile(
					`${baseName(input.name)}-${made.direction}.${extOf(input.name) || 'docx'}`,
					input.type,
					made.data as Uint8Array<ArrayBuffer>
				),
				report
			};
		});
		if (!done && !task.busy) result = undefined;
	}

	/** Old DOC files need another tool first. Its results lead back here. */
	async function update() {
		const cat = await catalogue().catch((e: unknown) => void (error = loadError(e)));
		const next = cat?.registry.get('office.doc-to-docx');
		if (cat && next && file)
			void ui.openWithFiles(cat.toolHref(next, page.params.lang), [file], next, tool);
	}

	// ── Both ──
	let opening = 0;
	async function open(files: (File | TFile)[]) {
		// Of two files, the one chosen last, however long either takes to read.
		const turn = ++opening;
		error = '';
		try {
			const [first] = files;
			if (!first || files.length > 1) throw new ToolError('Choose just one file at a time.');
			const input = 'blob' in first ? first : await toTFile(first);
			if (turn !== opening) return;
			if (input.type === 'text/plain') {
				if (input.blob.size > LIMIT * 4) throw new ToolError(tooLong());
				const value = decodeText(new Uint8Array(await input.blob.arrayBuffer()))
					.text.replace(/^\ufeff/, '')
					.replace(/\r\n?/g, '\n');
				if (turn !== opening) return;
				if (value.length > LIMIT) throw new ToolError(tooLong());
				if (!value.trim()) throw new ToolError('This file has no text to use.');
				clear();
				setText(value, true);
				name = baseName(input.name);
			} else {
				// An old DOC file gets as far as the converter, which says what to do about it.
				if (!accepts(accept, input.type) && extOf(input.name) !== 'doc')
					throw new ToolError('Choose a Word (.docx) or text file.');
				if (input.blob.size > 50_000_000)
					throw new ToolError(phrase('“{name}” is larger than 50 MB.', { name: input.name }));
				clear();
				file = input;
				await convert();
			}
		} catch (e) {
			if (turn === opening) error = messageDescription(e);
		}
	}
	function filesFrom(e: ClipboardEvent | DragEvent) {
		const pasted = 'clipboardData' in e;
		const data = pasted ? e.clipboardData : e.dataTransfer;
		const files = [...(data?.files ?? [])];
		// Cells copied from a spreadsheet bring a picture of themselves along. The text is what counts.
		const picture = files.every((f) => f.type.startsWith('image/'));
		if (!files.length || (pasted && picture && data?.getData('text/plain'))) return;
		e.preventDefault();
		void open(files);
	}
	function clear() {
		opening++;
		clearTimeout(timer);
		downloads.reset();
		if (task.busy) worker.cancel();
		task.clear();
		file = result = undefined;
		text = source = selection = '';
		name = 'hindi';
		chosen = freed = [];
		error = '';
	}

	onMount(() => {
		const files = takeFiles();
		if (files.length) void open(files);
		// Word files should work offline too, after one visit.
		void worker.run('ready', undefined).catch(() => undefined);
	});
	onDestroy(() => {
		clearTimeout(timer);
		worker.close();
	});
</script>

{#snippet remarks(all: UiMessage[])}
	{#if all.length}
		<ul class="notes">
			{#each all as note, i (i)}<li>{tr(note)}</li>{/each}
		</ul>
	{/if}
{/snippet}

{#snippet others(count: number)}
	{#if count > MOST}
		<span class="muted"><bdi dir="ltr">+{(count - MOST).toLocaleString(language.intl)}</bdi></span>
	{/if}
{/snippet}

<Workspace>
	<section class="card panel" aria-label={tr('Kruti Dev and Unicode converter')}>
		<div class="row between">
			<Segmented
				label={tr('Direction')}
				options={[
					{ value: 'unicode', label: uiLabel('To Unicode') },
					{ value: 'krutidev', label: uiLabel('To Kruti Dev') }
				]}
				bind:value={
					() => direction,
					(value) => {
						direction = value;
						if (file) void convert(value);
					}
				}
			/>
			{#if file || text}
				<Button
					size="sm"
					variant="ghost"
					icon="trash"
					onclick={async () => {
						clear();
						await tick();
						box?.focus();
					}}
				>
					{tr('Clear')}
				</Button>
			{:else}
				<Button
					size="sm"
					icon="play"
					onclick={() => {
						setText(forward ? textOf(toKrutiDev(SAMPLE)) : SAMPLE);
						void keepFocus(() => box);
					}}
				>
					{tr('Try a sample')}
				</Button>
			{/if}
		</div>

		{#if file}
			<div class="tile fields">
				<h2><Icon name="file-text" size={20} /> <bdi>{file.name}</bdi></h2>
				<TaskStatus {task} oncancel={() => worker.cancel()} />
				{#if task.error && extOf(file.name) === 'doc'}
					<div class="row">
						<Button icon="file-clock" onclick={update}>{tr('DOC to DOCX')}</Button>
					</div>
				{/if}
				{#if result}
					{#if result.report.words}
						<p role="status">
							<strong>
								{tr('{count} words converted', {
									count: result.report.words.toLocaleString(language.intl)
								})}
							</strong>
						</p>
						<!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard scrolling) -->
						<div
							class="sample"
							role="group"
							aria-label={tr('Preview')}
							tabindex="0"
							lang="hi"
							translate="no"
						>
							{result.report.sample}
						</div>
					{/if}
					{@render remarks(fileNotes)}
					{#if result.report.words}
						<div class="row options">
							{#if forward}
								<label>
									{tr('Font')}
									<select
										class="input"
										bind:value={font}
										onchange={() => void convert(direction, true)}
									>
										{#each HINDI_FONTS as option (option)}<option>{option}</option>{/each}
									</select>
								</label>
							{/if}
							<label class="check">
								<input
									type="checkbox"
									bind:checked={resize}
									onchange={() => void convert(direction, true)}
								/>
								<span>
									{tr('Match the letter size')}
									<small class="hint">
										{tr('14 points in Kruti Dev look like 12 in other fonts.')}
									</small>
								</span>
							</label>
						</div>
						<PrivateDownload
							file={result.file}
							label={tr('Download {name}', { name: result.file.name })}
							disabled={task.busy}
						/>
					{/if}
				{/if}
			</div>
		{:else}
			<div class="pair">
				<div class="fields">
					<label>
						{forward ? tr('Text in Kruti Dev') : tr('Hindi in Unicode')}
						<textarea
							bind:this={box}
							class="input"
							rows="10"
							dir="ltr"
							autocomplete="off"
							autocapitalize="off"
							spellcheck="false"
							translate="no"
							placeholder={tr('Type or paste text…')}
							value={text}
							oninput={type}
							onselect={select}
							onkeyup={select}
							onpointerup={() => setTimeout(select)}
							ondragover={(e) => {
								if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
							}}
							ondrop={filesFrom}
							onpaste={filesFrom}></textarea>
					</label>
					{#if forward && source.trim()}
						<div class="fields" bind:this={parts}>
							{#if english.length}
								<div class="parts" role="group" aria-label={tr('This may be English')}>
									<span>{tr('This may be English')}</span>
									{#each english.slice(0, MOST) as part (part)}
										<Button
											size="sm"
											icon="plus"
											aria-label={tr('Keep “{text}” as it is', { text: part })}
											onclick={() => keepParts([part])}
										>
											<bdi class="part">{part}</bdi>
										</Button>
									{/each}
									{@render others(english.length)}
									{#if english.length > 1}
										<Button size="sm" variant="ghost" onclick={() => keepParts(english)}>
											{tr('Keep all')}
										</Button>
									{/if}
								</div>
							{/if}
							{#if converted.kept.length}
								<div class="parts" role="group" aria-label={tr('Kept as it is')}>
									<span>{tr('Kept as it is')}</span>
									{#each converted.kept.slice(0, MOST) as part (part)}
										<Button
											size="sm"
											variant="ghost"
											iconRight="x"
											aria-label={tr('Convert “{text}”', { text: part })}
											onclick={() => free(part)}
										>
											<bdi class="part">{part}</bdi>
										</Button>
									{/each}
									{@render others(converted.kept.length)}
								</div>
							{/if}
						</div>
						<div class="row">
							<Button
								size="sm"
								icon="lock"
								disabled={!selection}
								onclick={() => keepParts([selection])}
							>
								{tr('Keep the selected text')}
							</Button>
						</div>
					{/if}
				</div>
				<div class="fields">
					<label>
						{forward ? tr('Hindi in Unicode') : tr('Text in Kruti Dev')}
						<textarea
							class="input"
							rows="10"
							dir="ltr"
							lang={forward ? 'hi' : undefined}
							autocomplete="off"
							spellcheck="false"
							translate="no"
							readonly
							value={output}></textarea>
					</label>
					{#if output.trim()}
						<div class="row">
							{#key output}
								<CopyButton text={output} label={tr('Copy result')} size="md" variant="primary" />
							{/key}
							<Button icon="download" onclick={save}>{tr('Download TXT')}</Button>
						</div>
					{/if}
					{@render remarks(notes)}
				</div>
			</div>
		{/if}
		{#if error}<p role="alert">{tr(error)}</p>{/if}
		<DropZone
			{accept}
			paste
			multiple={false}
			title={file ? tr('Open another file') : tr('Open a Word or text file')}
			hint={tr('In a Word file, only the parts in the old font change.')}
			onfiles={(files: File[]) => void open(files)}
			onreject={(message: string) => (error = message)}
		/>
	</section>
</Workspace>

<style>
	h2 {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		overflow-wrap: anywhere;
	}
	textarea {
		font-family: var(--font-ui);
	}
	.sample {
		padding: var(--s-3);
		border-inline-start: 3px solid var(--line-strong);
		max-height: 12rem;
		overflow: auto;
		white-space: pre-line;
		overflow-wrap: anywhere;
	}
	.notes {
		display: grid;
		gap: var(--s-1);
		margin: 0;
		padding-inline-start: 1.2em;
		font-size: var(--fs-14);
		color: var(--muted);
		overflow-wrap: anywhere;
	}
	.options {
		align-items: end;
		gap: var(--s-3) var(--s-5);
	}
	.check small {
		display: block;
		font-weight: 400;
	}
	.parts {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-2);
		font-size: var(--fs-14);
	}
	.part {
		max-width: 14rem;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
</style>
