<script lang="ts">
	import { onMount } from 'svelte';
	import {
		formatBytes,
		phrase,
		ToolError,
		uiLabel,
		type TFile,
		type ToolMeta,
		type UiMessage
	} from '@tiffin/core';
	import {
		between,
		chatName,
		ownName,
		readChat,
		unmarked,
		withoutPhones,
		type Chat,
		type DateOrder,
		type MediaKind
	} from '@tiffin/tools/lib/chat-export';
	import { fileTitle } from '@tiffin/tools/lib/names';
	import { closePdfjs, openPdfjs } from '@tiffin/tools/lib/pdfjs';
	import { throwIfAborted, u8Part } from '@tiffin/tools/lib/util';
	import { openZip, type OpenZip } from '@tiffin/tools/lib/zip';
	import { loadAhead } from '#lib/ahead.js';
	import { plain } from '#lib/i18n/languages.js';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { assetUrl } from '#lib/paths.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import { fileError, pagePreview, previewUrl } from './applicants/pdf';
	import { drawEmoji, drawLines, MAX_PICTURES, pictureReader } from './chat-drawing';
	import { studioDownloads } from './downloads';
	import { picked } from './file-selection';

	let { tool, takeFiles }: { tool: ToolMeta; takeFiles: () => TFile[] } = $props();

	const MAX_MESSAGES = 40_000;
	const MAX_TEXT = 60_000_000;
	/** Only the text and the pictures are unpacked, so long chats with many videos are fine. */
	const ZIP_LIMITS = { maxEntries: 60_000, maxTotal: 64 * 1024 ** 3, maxRatio: 200 };

	const KINDS: Record<MediaKind, string> = {
		photo: uiLabel('Photo'),
		sticker: uiLabel('Sticker'),
		gif: uiLabel('GIF'),
		video: uiLabel('Video'),
		voice: uiLabel('Voice message'),
		audio: uiLabel('Audio'),
		contact: uiLabel('Contact card'),
		document: uiLabel('Document'),
		media: uiLabel('Photo, video or audio')
	};

	/** With a PDF engine of more than 200 KB. */
	const pdfWriter = () => import('@tiffin/tools/lib/chat-pdf');

	const downloads = studioDownloads();
	let source = $state.raw<{ file: string; text: string; zip?: OpenZip; sample: boolean }>();
	let opening = $state.raw<AbortController>();
	let job = $state.raw<AbortController>();
	let status = $state<UiMessage>('');
	let error = $state<UiMessage>('');
	let result = $state.raw<{ file: TFile; pages: number; previews: Blob[]; missed: number }>();

	let order = $state<DateOrder>();
	let from = $state('');
	let to = $state('');
	let own = $state('');
	let hide = $state(false);
	let pictures = $state(true);
	let style = $state<'bubbles' | 'list'>('bubbles');
	let paper = $state<'a4' | 'letter'>('a4');

	/** The visitor's own way of writing dates when the page is in their language. */
	const locale = $derived(
		navigator.language.split('-')[0] === language.current ? navigator.language : language.current
	);
	const read = $derived.by((): { chat?: Chat; problem?: UiMessage } => {
		if (!source) return {};
		try {
			const files = source.zip?.files.map((f) => unmarked(f.path.split('/').at(-1)!));
			return { chat: readChat(source.text, { order, files, locale }) };
		} catch (e) {
			return { problem: fileError(e) };
		}
	});
	const chat = $derived(read.chat);
	const chosen = $derived(chat ? between(chat.messages, from, to) : []);
	const tooMany = $derived(chosen.length > MAX_MESSAGES);
	const withPictures = $derived(
		source?.zip?.files.some((f) => /\.(jpe?g|png|webp|gif|heic)$/i.test(f.path)) ?? false
	);

	const formatter = (options: Intl.DateTimeFormatOptions) =>
		new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' });
	const day = $derived(formatter({ dateStyle: 'long' }));
	const time = $derived(formatter({ timeStyle: 'short' }));
	const iso = (at: number) => new Date(at).toISOString().slice(0, 10);
	const span = $derived.by(() => {
		const first = chat?.messages[0];
		const last = chat?.messages.at(-1);
		return first && last ? { first: first.at, last: last.at } : undefined;
	});

	onMount(() => {
		const files = takeFiles();
		if (files.length) void select(files);
		const stop = loadAhead(pdfWriter);
		return () => {
			stop();
			clear();
		};
	});

	function discard() {
		job?.abort();
		job = undefined;
		result = undefined;
		downloads.reset();
		status = error = '';
	}

	function clear() {
		opening?.abort();
		opening = undefined;
		discard();
		void source?.zip?.close();
		source = undefined;
		order = undefined;
		from = to = own = '';
		hide = false;
	}

	async function readFile(file: TFile, signal: AbortSignal) {
		const head = new Uint8Array(await file.blob.slice(0, 2).arrayBuffer());
		const tooLong = () => new ToolError('This chat’s text is larger than 60 MB.');
		if (head[0] !== 0x50 || head[1] !== 0x4b) {
			if (file.blob.size > MAX_TEXT) throw tooLong();
			return { text: await file.blob.text() };
		}
		const zip = await openZip(file, { ...ZIP_LIMITS, signal });
		try {
			// A chat can have text files sent in it too: WhatsApp's own names come first.
			const rank = (path: string) =>
				/(^|\/)_chat\.txt$/i.test(path) ? 0 : /whatsapp/i.test(path) ? 1 : 2;
			const texts = zip.files
				.filter((f) => /\.txt$/i.test(f.path))
				.sort((a, b) => rank(a.path) - rank(b.path) || b.size - a.size);
			for (const entry of texts.slice(0, 20)) {
				if (entry.size > MAX_TEXT) throw tooLong();
				const text = new TextDecoder().decode(await zip.read(entry.path, signal));
				try {
					readChat(text.slice(0, 20_000));
					return { text, zip };
				} catch {
					// Some other text file.
				}
			}
			throw new ToolError(
				'No WhatsApp chat found in this ZIP.',
				'In WhatsApp, open the chat and choose Export chat. Then add the .zip or .txt file it makes.'
			);
		} catch (e) {
			await zip.close();
			throw e;
		}
	}

	async function select(files: TFile[], sample = false) {
		clear();
		const file = files[0];
		if (!file) return;
		if (files.length > 1) return void (error = 'Choose one chat at a time.');
		opening = new AbortController();
		const { signal } = opening;
		try {
			const { text, zip } = await readFile(file, signal);
			if (signal.aborted) return void zip?.close();
			source = { file: file.name, text, zip, sample };
			if (chat) own = ownName(chat, file.name) ?? '';
		} catch (e) {
			if (!signal.aborted) error = fileError(e);
		} finally {
			if (!signal.aborted) opening = undefined;
		}
	}

	async function trySample() {
		clear();
		opening = new AbortController();
		const { signal } = opening;
		try {
			const { sampleFiles } = await import('../tool-ui/samples');
			const files = await sampleFiles(tool, signal);
			if (!signal.aborted) await select(files, true);
		} catch (e) {
			if (!signal.aborted) {
				opening = undefined;
				error = fileError(e);
			}
		}
	}

	async function make() {
		if (!chat || !source || !chosen.length) return;
		discard();
		job = new AbortController();
		const { signal } = job;
		status = 'Laying out the chat…';
		try {
			const hidden = hide
				? withoutPhones(
						chat,
						(number) => plain(tr('Person {number}', { number })),
						plain(tr('[number hidden]'))
					)
				: undefined;
			const clean = hidden?.clean ?? ((text: string) => text);
			const messages = hidden ? between(hidden.chat.messages, from, to) : chosen;
			const people = [...new Set(messages.flatMap((m) => m.sender ?? []))];
			const title = clean(chatName(source.file)) || people.slice(0, 3).join(', ') || tr('Chat');
			const [first, last] = [day.format(messages[0]!.at), day.format(messages.at(-1)!.at)];
			const reader = source.zip && pictures ? pictureReader(source.zip, signal) : undefined;
			const { chatPdf } = await pdfWriter();
			throwIfAborted(signal);
			const bytes = await chatPdf(
				messages,
				{
					title,
					about: [
						people.length > 12
							? plain(
									tr('{names} and {count} more', {
										names: people.slice(0, 12).join(', '),
										count: people.length - 12
									})
								)
							: people.join(', '),
						first === last ? first : `${first} – ${last}`
					],
					own: own ? clean(own) : undefined,
					style,
					paper
				},
				{
					day: (at) => day.format(at),
					time: (at) => time.format(at),
					// A document's name says what it is; a photo's is only a number. iPhones put one before both.
					media: (kind, name) =>
						name && /^(document|contact)$/.test(kind)
							? `${plain(tr(KINDS[kind]))}: ${clean(name.replace(/^\d{8}-/, ''))}`
							: plain(tr(KINDS[kind])),
					edited: plain(tr('edited')),
					page: (number, count) => plain(tr('Page {number} of {count}', { number, count })),
					emoji: drawEmoji,
					picture: reader?.read ?? (() => Promise.resolve(null)),
					paint: drawLines
				},
				{
					assetUrl,
					signal,
					progress: (_, message) => {
						if (message && !signal.aborted) status = message;
					}
				}
			);
			throwIfAborted(signal);
			status = 'Opening the PDF to check it…';
			const type = 'application/pdf';
			const file = {
				name: `${fileTitle(title, 'chat')}.pdf`,
				type,
				blob: new Blob([u8Part(bytes)], { type })
			};
			const doc = await openPdfjs(bytes, file.name, assetUrl, undefined, { signal });
			try {
				const previews: Blob[] = [];
				for (let n = 1; n <= Math.min(2, doc.numPages); n++)
					previews.push(await pagePreview(doc, n, 1100, { signal }));
				throwIfAborted(signal);
				result = { file, pages: doc.numPages, previews, missed: reader?.seen.missed ?? 0 };
				status = phrase(doc.numPages === 1 ? '{count} page · {size}' : '{count} pages · {size}', {
					count: doc.numPages,
					size: formatBytes(file.blob.size)
				});
			} finally {
				await closePdfjs(doc);
			}
		} catch (e) {
			if (!signal.aborted) {
				error = fileError(e);
				status = '';
			}
		} finally {
			if (!signal.aborted) job = undefined;
		}
	}
</script>

{#snippet row(choose: () => void)}
	<div class="row picker">
		{#if opening}
			<span role="status">{tr('Reading the chat…')}</span>
			<Button onclick={clear}>{tr('Cancel')}</Button>
		{:else}
			<h2 class="prompt">{source?.file}</h2>
			<Button icon="folder-open" onclick={choose}>{tr('Choose another')}</Button>
			<Button icon="x" variant="ghost" onclick={clear}>{tr('Clear')}</Button>
		{/if}
	</div>
{/snippet}

<section class="card studio" aria-label={tr('Chat workspace')}>
	<DropZone
		variant={source || opening ? 'compact' : 'hero'}
		title={tr('Select an exported chat')}
		hint={tr('A .txt or .zip file from Export chat in WhatsApp, on iPhone or Android')}
		accept={['.txt', '.zip', 'text/plain', 'application/zip']}
		multiple={false}
		paste
		children={source || opening ? row : undefined}
		onfiles={(files: File[]) => void select(files.map(picked))}
		ontransfer={(data: DataTransfer) => void select([...data.files].map(picked))}
		onsample={trySample}
	/>
	<p class="muted small">
		{tr('Your chat stays on this device and isn’t saved. Tiffin isn’t connected with WhatsApp.')}
	</p>

	{#if chat && span}
		<div class="facts" class:doubt={chat.unsure}>
			<p>
				{tr('{count} messages from {people} people, {first} to {last}', {
					count: chat.messages.length.toLocaleString(locale),
					people: chat.senders.length,
					first: day.format(span.first),
					last: day.format(span.last)
				})}
			</p>
			{#if chat.unsure}
				<p class="note">
					{tr(
						'These dates can be read in more than one way. If they look wrong, change the order.'
					)}
				</p>
			{/if}
		</div>
	{/if}
	{#if chat || order}
		<div class="fields">
			<!-- Stays when no date fits the chosen order, to choose another one. -->
			<label>
				{tr('Dates are written')}
				<select
					class="input"
					value={order ?? chat?.order}
					onchange={(e) => {
						discard();
						from = to = '';
						order = e.currentTarget.value as DateOrder;
					}}
				>
					<option value="dmy">{tr('Day, month, year')}</option>
					<option value="mdy">{tr('Month, day, year')}</option>
					<option value="ymd">{tr('Year, month, day')}</option>
				</select>
			</label>
			{#if chat && span}
				<label>
					{tr('Start date')}
					<input
						class="input"
						type="date"
						min={iso(span.first)}
						max={iso(span.last)}
						bind:value={from}
						onchange={discard}
					/>
				</label>
				<label>
					{tr('End date')}
					<input
						class="input"
						type="date"
						min={iso(span.first)}
						max={iso(span.last)}
						bind:value={to}
						onchange={discard}
					/>
				</label>
				<label>
					{tr('Your messages')}
					<select class="input" bind:value={own} onchange={discard}>
						<option value="">{tr('Not set')}</option>
						{#each chat.senders as sender (sender.name)}
							<option value={sender.name}>{sender.name}</option>
						{/each}
					</select>
				</label>
				<label>
					{tr('Look')}
					<select class="input" bind:value={style} onchange={discard}>
						<option value="bubbles">{tr('Chat bubbles')}</option>
						<option value="list">{tr('Compact list')}</option>
					</select>
				</label>
				<label>
					{tr('Paper size')}
					<select class="input" bind:value={paper} onchange={discard}>
						<option value="a4">{tr('A4')}</option>
						<option value="letter">{tr('US Letter')}</option>
					</select>
				</label>
			{/if}
		</div>
	{/if}
	{#if chat && span}
		<div class="checks">
			<label>
				<input type="checkbox" bind:checked={hide} onchange={discard} />
				{tr('Hide phone numbers')}
			</label>
			{#if withPictures}
				<label>
					<input type="checkbox" bind:checked={pictures} onchange={discard} />
					{tr('Include pictures')}
				</label>
			{/if}
		</div>

		<div class="row">
			<Button
				variant={result ? 'secondary' : 'primary'}
				busy={!!job}
				disabled={!!job || !chosen.length || tooMany}
				onclick={make}
			>
				{tr('Make the PDF')}
			</Button>
			{#if job}<Button onclick={discard}>{tr('Cancel')}</Button>{/if}
			<p role="status">
				{#if status}
					{tr(status)}
				{:else if !chosen.length}
					{tr('No messages on these days.')}
				{:else if tooMany}
					{tr('That’s {count} messages. Choose fewer days: up to {max} fit in one PDF.', {
						count: chosen.length.toLocaleString(locale),
						max: MAX_MESSAGES.toLocaleString(locale)
					})}
				{:else}
					{tr('{count} messages selected', { count: chosen.length.toLocaleString(locale) })}
				{/if}
			</p>
		</div>
	{/if}
	{#if error || read.problem}<p role="alert">{tr(error || read.problem)}</p>{/if}

	{#if result}
		{@const ready = result}
		{#if ready.missed}
			<p class="note">
				{tr(
					'{count} picture(s) aren’t shown: they’re missing, can’t be read, or are beyond the first {max}.',
					{ count: ready.missed, max: MAX_PICTURES.toLocaleString(locale) }
				)}
			</p>
		{/if}
		<div class="row">
			<Button variant="primary" icon="download" onclick={() => downloads.save(ready.file)}>
				{tr('Download PDF')}
			</Button>
		</div>
		<div class="sheets">
			{#each ready.previews as preview, index (index)}
				<img {@attach previewUrl(preview)} alt={tr('Page {index}', { index: index + 1 })} />
			{/each}
		</div>
	{/if}
</section>

<style>
	.studio {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-4);
		padding: var(--s-4);
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-3);
	}
	.picker {
		padding: var(--s-4);
	}
	.prompt {
		flex: 1 1 260px;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.small {
		font-size: var(--fs-14);
	}
	.facts {
		display: grid;
		gap: var(--s-1);
		padding: var(--s-3);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		background: var(--tile);
	}
	.doubt {
		border-color: var(--warning);
	}
	.note {
		color: var(--warning);
		font-size: var(--fs-14);
	}
	.fields {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr));
		gap: var(--s-3);
	}
	.fields label {
		display: grid;
		gap: var(--s-1);
		min-width: 0;
	}
	.input {
		min-width: 0;
	}
	.checks {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-2) var(--s-4);
	}
	.checks label {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		min-height: 32px;
	}
	.sheets {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr));
		gap: var(--s-3);
		padding: var(--s-3);
		border-radius: var(--r-input);
		background: var(--tile);
	}
	.sheets img {
		width: 100%;
		height: auto;
		background: #fff;
		box-shadow: var(--shadow-1);
	}
</style>
