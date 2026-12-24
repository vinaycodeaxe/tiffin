<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, onMount } from 'svelte';
	import { baseName, formatBytes, phrase, uiLabel, type TFile, type UiMessage } from '@tiffin/core';
	import type { EmailAttachment, EmailMessage, Person } from '@tiffin/tools/lib/email';
	import {
		blocksFromHtml,
		blocksFromText,
		emailText,
		personText
	} from '@tiffin/tools/lib/email-text';
	import { portableName } from '@tiffin/tools/lib/names';
	import { makeFile } from '@tiffin/tools/lib/util';
	import { StudioWorker } from '#lib/engine/studio-worker.js';
	import { prepareSafeHtml, safeEmail, type SafeEmail } from '#lib/safe-html.js';
	import Button from '#lib/ui/Button.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import DataDesk from './DataDesk.svelte';
	import { focusOn } from './data/focus';
	import { Task } from './data/task.svelte.js';
	import TaskStatus from './data/TaskStatus.svelte';
	import { studioDownloads } from './downloads';
	import { emailSample } from './email-sample';
	import PrivateFile from './PrivateFile.svelte';

	let { takeFiles, accept }: { takeFiles: () => TFile[]; accept: string[] } = $props();

	interface Open {
		file: string;
		message: EmailMessage;
		html?: SafeEmail;
	}

	const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	const worker = new StudioWorker('email');
	const downloads = studioDownloads();
	const opening = new Task();
	const saving = new Task();
	/** An attached email opens on top of the one it came with. */
	let stack = $state.raw<Open[]>([]);
	let refused = $state<UiMessage>('');
	let view = $state<'html' | 'text'>('html');
	let pictures: string[] = [];

	const open = $derived(stack.at(-1));
	const message = $derived(open?.message);
	const files = $derived(message?.attachments.filter((file) => !file.inline) ?? []);
	const people = $derived(
		message
			? ([
					[uiLabel('From'), message.from],
					[uiLabel('To'), message.to],
					['Cc', message.cc],
					['Bcc', message.bcc]
				] as [string, Person[]][])
			: []
	);
	/** Replies that go somewhere else are normal for newsletters, and a classic trick in fraud. */
	const replies = $derived(
		message?.replyTo.filter(
			({ address }) =>
				address &&
				!message.from.some((from) => from.address.toLowerCase() === address.toLowerCase())
		) ?? []
	);
	const sent = $derived.by(() => {
		const time = new Date(message?.date ?? '');
		return Number.isNaN(time.getTime())
			? (message?.date ?? '')
			: time.toLocaleString(document.documentElement.lang || undefined, {
					dateStyle: 'full',
					timeStyle: 'short'
				});
	});
	const base = $derived(
		// Cut between characters, not inside an emoji.
		portableName([...(message?.subject ?? '')].slice(0, 80).join('') || baseName(open?.file ?? ''))
	);

	onMount(() => () => worker.close());
	onDestroy(release);

	function release() {
		for (const url of pictures) URL.revokeObjectURL(url);
		pictures = [];
	}

	async function read(file: TFile, onto: Open[] = []) {
		refused = '';
		downloads.reset();
		saving.clear();
		if (!onto.length) {
			release();
			stack = [];
		}
		prepareSafeHtml();
		await opening.run(phrase('Opening {name}…', { name: file.name }), async () => {
			const next = await worker.run('read', { file });
			const byId = new Map(
				next.attachments
					.filter(({ cid, type }) => cid && type.startsWith('image/'))
					.map((picture) => [picture.cid.toLowerCase(), picture])
			);
			const show = (cid: string) => {
				const picture = byId.get(cid.toLowerCase());
				if (!picture) return;
				const url = URL.createObjectURL(picture.blob);
				pictures.push(url);
				return url;
			};
			const html = next.unsafeHtml
				? await safeEmail(next.unsafeHtml, show, (host) => tr('(goes to {host})', { host }))
				: undefined;
			stack = [...onto, { file: file.name, message: next, html }];
			view = html ? 'html' : 'text';
		});
	}

	function reset() {
		worker.close();
		downloads.reset();
		release();
		opening.clear();
		saving.clear();
		stack = [];
		refused = '';
	}

	function close() {
		reset();
		void focusOn('mail-file');
	}

	/** An email that came attached to this one. */
	async function inside(file: TFile) {
		await read(file, stack);
		await focusOn('mail-subject');
	}

	function back() {
		downloads.reset();
		saving.clear();
		stack = stack.slice(0, -1);
		view = stack.at(-1)?.html ? 'html' : 'text';
		void focusOn('mail-subject');
	}

	/** What a copy says: the cleaned HTML if there is any, as the page shows it. */
	const blocks = ({ message, html }: Open) =>
		html ? blocksFromHtml(html.html) : blocksFromText(message.text);

	async function save(kind: 'pdf' | 'txt' | 'eml' | 'zip') {
		const now = open;
		if (!now) return;
		downloads.reset();
		await saving.run(uiLabel('Making the file…'), async (progress) => {
			if (kind === 'txt') {
				const text = emailText(now.message, blocks(now), zone);
				downloads.save(makeFile(`${base}.txt`, 'text/plain', text));
			} else if (kind === 'pdf') {
				const made = await worker.run('pdf', { message: now.message, blocks: blocks(now), zone });
				downloads.save({ name: `${base}.pdf`, type: made.blob.type, blob: made.blob });
				if (made.cut)
					saving.said = uiLabel('The message is very long, so the PDF has only its first part.');
				else if (made.missing.length)
					saving.said = phrase('These characters aren’t in the PDF’s fonts: {characters}', {
						characters: made.missing.slice(0, 20).join(' ')
					});
			} else if (kind === 'eml') {
				const blob = await worker.run('eml', { message: now.message });
				downloads.save({ name: `${base}.eml`, type: blob.type, blob });
			} else {
				const list = files.map(({ name, type, blob }) => ({ name, type, blob }));
				const blob = await worker.run('zip', { files: list }, { progress });
				downloads.save({ name: `${base}-attachments.zip`, type: 'application/zip', blob });
			}
		});
	}
	const saveOne = ({ name, type, blob }: EmailAttachment) => {
		downloads.reset();
		downloads.save({ name, type, blob });
	};
</script>

<svelte:window onpagehide={reset} />

<DataDesk single>
	<section id="mail-file" class="card pane" aria-label={tr('Email file')} tabindex="-1">
		<PrivateFile
			{takeFiles}
			title={message ? tr('Open another email') : tr('Add an .eml or .msg file')}
			hint={tr('Nothing is saved or remembered')}
			accept={['.eml', '.emlx', '.msg', ...accept]}
			onfile={(file: TFile) => read(file)}
			onreject={(text: string) => (refused = text)}
		/>
		<div class="actions">
			{#if message}
				<Button variant="ghost" icon="x" onclick={close}>{tr('Close')}</Button>
			{:else}
				<Button icon="sparkles" onclick={() => read(emailSample())}>{tr('Try an example')}</Button>
			{/if}
		</div>
		{#if refused}<p role="alert">{tr(refused)}</p>{/if}
		<TaskStatus task={opening} oncancel={() => worker.cancel()} />
	</section>

	{#if open && message}
		<section class="card pane" aria-labelledby="mail-subject">
			{#if stack.length > 1}
				<div>
					<Button size="sm" icon="chevron-left" onclick={back}>
						{tr('Back to “{subject}”', {
							subject: stack.at(-2)!.message.subject || tr('No subject')
						})}
					</Button>
				</div>
			{/if}
			<h2 id="mail-subject" tabindex="-1"><bdi>{message.subject || tr('No subject')}</bdi></h2>
			<dl class="who">
				{#each people as [label, list] (label)}
					{#if list.length}
						<dt>{tr(label)}</dt>
						<dd>
							{#each list as person, i (i)}
								<bdi>{personText(person)}</bdi>{i < list.length - 1 ? ', ' : ''}
							{/each}
						</dd>
					{/if}
				{/each}
				{#if sent}
					<dt>{tr('Sent')}</dt>
					<dd>{sent}</dd>
				{/if}
			</dl>
			{#if replies.length}
				<p class="notice">
					<Icon name="triangle-exclamation-point" size={18} />
					<span>
						{tr('Replies go to a different address: {address}', {
							address: replies.map(personText).join(', ')
						})}
					</span>
				</p>
			{/if}
			{#if message.sealed === 'encrypted'}
				<p class="notice">
					<Icon name="lock" size={18} />
					<span>
						{tr(
							'This message is encrypted. Only an email app that has your key can open it. Its details above aren’t encrypted.'
						)}
					</span>
				</p>
			{:else if message.sealed === 'signed'}
				<p class="notice quiet">
					<Icon name="info" size={18} />
					<span>{tr('This message is digitally signed. The signature isn’t checked here.')}</span>
				</p>
			{:else if message.sealed === 'winmail'}
				<p class="notice">
					<Icon name="info" size={18} />
					<span>
						{tr(
							'Outlook put this email’s attachments in winmail.dat, in a format of its own. Ask the sender to send it again as HTML or plain text.'
						)}
					</span>
				</p>
			{/if}
			{#if open.html && open.html.remote}
				<p class="notice quiet">
					<Icon name="image-off" size={18} />
					<span>
						{open.html.remote === 1
							? tr('One remote picture is blocked, so the sender can’t see that you opened this.')
							: tr(
									'{count} remote pictures are blocked, so the sender can’t see that you opened this.',
									{ count: open.html.remote }
								)}
					</span>
				</p>
			{/if}

			{#if open.html && message.text}
				<Segmented
					size="sm"
					label={tr('Show the message as')}
					bind:value={view}
					options={[
						{ value: 'html', label: uiLabel('Formatted') },
						{ value: 'text', label: uiLabel('Plain text') }
					]}
				/>
			{/if}
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div class="body" role="region" aria-label={tr('Message')} tabindex="0">
				{#if view === 'html' && open.html}
					{@const { fragment } = open.html}
					{#key fragment}
						<!-- Sanitised by DOMPurify (safe-html.ts). Nothing in it is fetched from another site. -->
						<div
							class="mail"
							{@attach (node: HTMLElement) => {
								node.append(fragment.cloneNode(true));
							}}
						></div>
					{/key}
				{:else if message.text.trim()}
					<pre class="plain">{message.text}</pre>
				{:else}
					<p class="muted">{tr('There’s no text in this message.')}</p>
				{/if}
			</div>

			{#if files.length}
				<h3 id="mail-files">
					{files.length === 1
						? tr('One attachment')
						: tr('{count} attachments', { count: files.length })}
				</h3>
				<ul aria-labelledby="mail-files">
					{#each files as file (file.name)}
						<li>
							<Icon name={file.message ? 'mail-open' : 'paperclip'} />
							<span class="file">
								<strong><bdi>{file.name}</bdi></strong>
								<span class="hint muted">{formatBytes(file.blob.size)}</span>
								{#if file.runs}
									<Chip tone="warning" icon="triangle-exclamation-point">
										{tr('Can run code when opened')}
									</Chip>
								{/if}
							</span>
							<span class="actions">
								{#if file.message}
									<Button
										size="sm"
										aria-label={tr('Open {name}', { name: file.name })}
										onclick={() => inside(file)}
									>
										{tr('Open')}
									</Button>
								{/if}
								<Button
									size="sm"
									icon="download"
									aria-label={tr('Save {name}', { name: file.name })}
									onclick={() => saveOne(file)}
								>
									{tr('Save')}
								</Button>
							</span>
						</li>
					{/each}
				</ul>
				{#if files.some((file) => file.runs)}
					<p class="hint">
						{tr('Attachments aren’t scanned. Open the marked ones only if you expected them.')}
					</p>
				{/if}
			{/if}

			<h3>{tr('Save a copy')}</h3>
			<div class="actions">
				<Button
					variant="primary"
					icon="file-text"
					disabled={saving.busy}
					onclick={() => save('pdf')}
				>
					PDF
				</Button>
				<Button icon="type" disabled={saving.busy} onclick={() => save('txt')}>
					{tr('Text')}
				</Button>
				{#if message.format === 'msg'}
					<Button icon="mail-open" disabled={saving.busy} onclick={() => save('eml')}>
						{tr('Email (.eml)')}
					</Button>
				{/if}
				{#if files.length > 1}
					<Button icon="folder-down" disabled={saving.busy} onclick={() => save('zip')}>
						{tr('All attachments (ZIP)')}
					</Button>
				{/if}
			</div>
			<TaskStatus task={saving} oncancel={() => worker.cancel()} />

			{#if message.headers.length}
				<details>
					<summary>{tr('All headers ({count})', { count: message.headers.length })}</summary>
					<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
					<div class="scroll" role="region" aria-label={tr('All headers')} tabindex="0">
						<table>
							<thead>
								<tr>
									<th scope="col">{tr('Header')}</th>
									<th scope="col">{tr('Value')}</th>
								</tr>
							</thead>
							<tbody>
								{#each message.headers as header, i (i)}
									<tr>
										<th scope="row">{header.name}</th>
										<td class="mono"><bdi>{header.value}</bdi></td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				</details>
			{/if}
		</section>
	{/if}
</DataDesk>

<style>
	.who {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		gap: var(--s-1) var(--s-4);
		margin: 0;
	}
	.who dt {
		padding-top: 2px;
	}
	.who dd {
		font-weight: 400;
	}
	.notice {
		display: flex;
		gap: var(--s-2);
		padding: var(--s-3);
		border: 1px solid color-mix(in srgb, var(--warning) 35%, transparent);
		border-radius: var(--r-input);
		font-size: var(--fs-14);
	}
	.notice :global(svg) {
		flex: none;
		color: var(--warning);
	}
	.quiet {
		border-color: var(--line);
	}
	.quiet :global(svg) {
		color: var(--muted);
	}
	.body {
		max-height: 70vh;
		padding: clamp(var(--s-3), 3vw, var(--s-5));
		overflow: auto;
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		background: var(--bg);
	}
	.scroll th {
		overflow-wrap: break-word;
	}
	.plain {
		margin: 0;
		font-family: inherit;
		font-size: inherit;
		white-space: pre-wrap;
	}
	.mail {
		display: flow-root;
	}
	.mail :global {
		p,
		ul,
		ol,
		blockquote,
		pre,
		table {
			margin: 0 0 var(--s-3);
		}
		blockquote {
			padding-inline-start: var(--s-3);
			border-inline-start: 3px solid var(--line-strong);
			color: var(--muted);
		}
		table {
			border-spacing: var(--s-1);
		}
		td,
		th {
			vertical-align: top;
			text-align: start;
		}
		h1,
		h2,
		h3 {
			margin: 0 0 var(--s-2);
			font-size: var(--fs-20);
		}
		a {
			text-decoration: underline;
		}
		pre {
			white-space: pre-wrap;
		}
		hr {
			border: 0;
			border-top: 1px solid var(--line);
		}
	}
	ul {
		display: grid;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		align-items: center;
		gap: var(--s-3);
		padding: var(--s-2) 0;
		border-top: 1px solid var(--line);
	}
	li > :global(svg) {
		flex: none;
		color: var(--muted);
	}
	.file {
		display: flex;
		flex: 1;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-1) var(--s-2);
		min-width: 0;
	}
	li .actions {
		flex: none;
	}
	@media (max-width: 480px) {
		li {
			flex-wrap: wrap;
		}
	}
</style>
