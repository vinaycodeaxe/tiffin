<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { baseName, formatBytes, phrase, uiLabel, type TFile, type UiMessage } from '@tiffin/core';
	import { firstButton, keepFocus } from '#lib/focus.js';
	import { ltr, tr } from '#lib/i18n/messages.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { Task } from '../data/task.svelte.js';
	import TaskStatus from '../data/TaskStatus.svelte';
	import PrivateDownload from '../PrivateDownload.svelte';
	import PrivateFile from '../PrivateFile.svelte';
	import { stegoWorker } from './worker';

	let { takeFiles, onuse }: { takeFiles: () => TFile[]; onuse: () => void } = $props();
	const LEAST = 8;
	const worker = stegoWorker();
	const opening = new Task();
	const hiding = new Task();
	let picture = $state.raw<{ file: TFile; url: string; room: number; locked: number }>();
	let refused = $state<UiMessage>('');
	let kind = $state<'text' | 'file'>('text');
	let text = $state('');
	let file = $state.raw<TFile>();
	/** Counts the files that were chosen. A corrected one can have the same name and size. */
	let picks = $state(0);
	let encrypted = $state(false);
	let passphrase = $state('');
	let visible = $state(false);
	/** The finished picture, and what it was made from. */
	let made = $state.raw<{ file: TFile; of: string }>();
	let done = $state<HTMLDivElement>();

	const now = $derived(JSON.stringify([picture?.url, kind, text, picks, encrypted && passphrase]));
	const used = $derived(
		kind === 'text' ? new TextEncoder().encode(text).length : (file?.blob.size ?? 0)
	);
	const room = $derived(picture ? (encrypted ? picture.locked : picture.room) : 0);
	const ready = $derived(
		!!used && (!encrypted || passphrase.length >= LEAST) && !(made && made.of === now)
	);

	const forget = () => picture && URL.revokeObjectURL(picture.url);
	onDestroy(() => {
		forget();
		opening.clear();
		worker.close();
	});

	async function open(next: TFile) {
		onuse();
		refused = '';
		made = undefined;
		await opening.run(phrase('Opening {name}…', { name: next.name }), async () => {
			const fits = await worker.run('open', { file: next }, { keep: 'picture' });
			forget();
			picture = { file: next, url: URL.createObjectURL(next.blob), ...fits };
		});
	}
	async function sample() {
		await opening.run(uiLabel('Making an example…'), async () => {
			const blob = await worker.run('sample', { secrets: false });
			queueMicrotask(() => void open({ name: 'evening.png', type: 'image/png', blob }));
		});
	}
	async function hide() {
		const of = now;
		const name = `${baseName(picture!.file.name)}.png`;
		await hiding.run(uiLabel('Hiding it in the picture…'), async () => {
			const blob = await worker.run('hide', {
				...(kind === 'text' ? { text } : { file }),
				passphrase: encrypted ? passphrase : ''
			});
			made = { file: { name, type: 'image/png', blob }, of };
		});
		// The button that was pressed can't be pressed again.
		void keepFocus(() => firstButton(done));
	}
	onMount(() => {
		const [first] = takeFiles();
		if (first) void open(first);
	});
</script>

<PrivateFile
	takeFiles={() => []}
	variant={picture ? 'compact' : 'hero'}
	title={picture ? tr('Choose another picture') : tr('Add a picture')}
	hint={picture && ltr(picture.file.name)}
	accept={['image/*', '.heic', '.avif']}
	onfile={open}
	onreject={(message: string) => (refused = message)}
	onsample={picture ? undefined : sample}
/>
{#if refused}<p role="alert">{tr(refused)}</p>{/if}
<TaskStatus task={opening} />
{#if picture}
	<div class="split">
		<figure>
			<img src={picture.url} alt={tr('Your picture')} />
			<figcaption class="muted">{tr('Room for {size}', { size: formatBytes(room) })}</figcaption>
		</figure>
		<form
			class="fields"
			onsubmit={(event) => {
				event.preventDefault();
				if (ready) void hide();
			}}
		>
			<Segmented
				label={tr('What to hide')}
				bind:value={kind}
				options={[
					{ value: 'text', label: uiLabel('Text') },
					{ value: 'file', label: uiLabel('File') }
				]}
			/>
			{#if kind === 'text'}
				<label class="task-field">
					{tr('Text to hide')}
					<textarea class="input" rows="5" bind:value={text}></textarea>
				</label>
			{:else}
				<DropZone
					multiple={false}
					title={file ? file.name : tr('File to hide')}
					hint={file && ltr(formatBytes(file.blob.size))}
					onfiles={([blob]: File[]) => {
						if (!blob) return;
						file = { name: blob.name, type: blob.type, blob };
						picks++;
					}}
					onreject={(message: string) => (refused = message)}
				/>
			{/if}
			{#if used > room}
				<p class="hint">
					{tr('{used} for {room} of room. It may still fit, as it’s packed first.', {
						used: formatBytes(used),
						room: formatBytes(room)
					})}
				</p>
			{/if}
			<label class="check">
				<input type="checkbox" bind:checked={encrypted} />
				{tr('Encrypt it with a passphrase')}
			</label>
			{#if encrypted}
				<div class="task-field">
					<label for="stego-pass">{tr('Passphrase')}</label>
					<div class="secret">
						<input
							id="stego-pass"
							class="input mono"
							type={visible ? 'text' : 'password'}
							autocomplete="new-password"
							spellcheck="false"
							minlength={LEAST}
							aria-describedby="stego-pass-hint"
							bind:value={passphrase}
						/>
						<Button
							icon={visible ? 'eye-off' : 'eye'}
							aria-label={visible ? tr('Hide passphrase') : tr('Show passphrase')}
							onclick={() => (visible = !visible)}
						/>
					</div>
					<small id="stego-pass-hint" class="muted">
						{tr(
							'At least 8 characters — 4 random words is best. Share it another way (say, a phone call).'
						)}
					</small>
				</div>
			{/if}
			<div class="task-actions">
				<Button
					type="submit"
					variant={made?.of === now ? 'secondary' : 'primary'}
					icon="eye-off"
					disabled={!ready}
					busy={hiding.busy}
				>
					{tr('Hide it in the picture')}
				</Button>
			</div>
			<TaskStatus task={hiding} />
		</form>
	</div>
	{#if made && made.of === now}
		<div class="done" bind:this={done}>
			<PrivateDownload
				file={made.file}
				label={tr('Save PNG ({size})', { size: formatBytes(made.file.blob.size) })}
			/>
			<p>
				<Icon name="triangle-exclamation-point" size={18} />
				<span>
					{tr(
						'Send it as a file. WhatsApp, social networks and photo editors compress pictures, and that destroys what’s hidden.'
					)}
				</span>
			</p>
		</div>
	{/if}
{/if}

<style>
	.split {
		display: grid;
		gap: var(--s-4);
	}
	@media (min-width: 800px) {
		.split {
			grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
		}
	}
	figure {
		margin: 0;
		display: grid;
		gap: var(--s-2);
		align-content: start;
		justify-items: center;
	}
	img {
		max-height: 340px;
		border-radius: var(--r-input);
	}
	figcaption,
	.hint {
		font-size: var(--fs-14);
	}
	.fields {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		align-content: start;
		gap: var(--s-4);
	}
	textarea {
		width: 100%;
		resize: vertical;
	}
	.check {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		min-height: 40px;
		cursor: pointer;
	}
	.check input {
		flex: none;
		width: 24px;
		height: 24px;
		margin: 0;
		accent-color: var(--accent);
	}
	.secret {
		display: flex;
		gap: var(--s-2);
	}
	.secret .input {
		flex: 1;
	}
	small {
		font-size: var(--fs-14);
		font-weight: 400;
	}
	.done {
		display: grid;
		gap: var(--s-3);
		padding: var(--s-3);
		border: 1px solid var(--line-strong);
		border-radius: var(--r-input);
	}
	.done p {
		display: flex;
		gap: var(--s-2);
	}
	.done p :global(svg) {
		flex: none;
		color: var(--warning);
	}
</style>
