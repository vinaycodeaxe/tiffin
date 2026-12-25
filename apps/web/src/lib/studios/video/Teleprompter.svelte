<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { phrase, type TFile, type UiMessage } from '@tiffin/core';
	import { formatTime } from '@tiffin/tools/lib/media-time';
	import {
		MAX_SCRIPT,
		PROMPTER_SIZE,
		PROMPTER_SPEED,
		scriptTime,
		stepped
	} from '@tiffin/tools/lib/prompter';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import { studioDownloads } from '../downloads';
	import { picked } from '../file-selection';
	import Workspace from '../publishing/Workspace.svelte';
	import Prompter from './Prompter.svelte';

	let { takeFiles, accept }: { takeFiles: () => TFile[]; accept: string[] } = $props();

	const calm = new MediaQuery('prefers-reduced-motion: reduce');
	const downloads = studioDownloads();
	let script = $state('');
	let speed = $state(PROMPTER_SPEED.start);
	// Smaller on a phone, where the usual size would fit only a word or two on a line.
	let size = $state(
		stepped(4 * Math.round(Math.min(PROMPTER_SIZE.start, innerWidth / 11) / 4), 0, PROMPTER_SIZE)
	);
	let mirror = $state(false);
	/** Undefined follows the device's motion setting. */
	let steps = $state<boolean>();
	let open = $state(false);
	let error = $state<UiMessage>('');
	let launch = $state<HTMLElement>();

	const length = $derived(scriptTime(script, speed));
	const byLine = $derived(steps ?? calm.current);
	const awake = $derived(typeof navigator !== 'undefined' && 'wakeLock' in navigator);

	async function read(files: TFile[]) {
		error = '';
		const [file] = files;
		if (!file) return;
		// Four bytes is the longest a character gets in UTF-8.
		const text =
			file.blob.size > MAX_SCRIPT * 4
				? null
				: (await file.blob.text()).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
		if (text === null || text.length > MAX_SCRIPT)
			error = phrase('Use a script of up to {count} characters.', { count: MAX_SCRIPT });
		else if (text.includes('\0'))
			error = 'This isn’t a plain text file. Copy the text and paste it.';
		else script = text;
	}

	const example = $derived(
		[
			tr('Hello, and welcome. This is a short script to show how the prompter works.'),
			tr(
				'Keep your eyes on the marked line. The words come to you, so you can look straight at the camera.'
			),
			tr(
				'If the text moves too fast, press the down arrow. If you lose your place, press the left arrow to go back a paragraph.'
			),
			tr('When you are ready, replace this text with your own. Take a breath, smile, and begin.')
		].join('\n\n')
	);

	const keys = $derived([
		[tr('Start or pause'), tr('Space, Enter or Page Down')],
		[tr('Back a paragraph'), tr('Page Up or left arrow')],
		[tr('Faster or slower'), tr('Up or down arrow')],
		[tr('Larger or smaller text'), tr('Plus or minus')],
		[tr('Mirror'), 'M'],
		[tr('Start over'), tr('Home key')],
		[tr('Close'), tr('Escape')]
	]);

	function save() {
		error = '';
		try {
			downloads.save({
				name: 'script.txt',
				type: 'text/plain',
				blob: new Blob([script], { type: 'text/plain' })
			});
		} catch {
			error = 'Could not start the download. Check the browser’s download settings.';
		}
	}

	function close() {
		open = false;
		launch?.querySelector('button')?.focus();
	}

	onMount(() => void read(takeFiles()));
</script>

<Workspace>
	<div class="split">
		<section class="card panel" aria-label={tr('Script')}>
			<div class="row between">
				<h2>{tr('Script')}</h2>
				<span class="hint" role="status">
					{tr('Words: {words} · about {time}', {
						words: length.words,
						time: formatTime(Math.round(length.seconds))
					})}
				</span>
			</div>
			<label class="script">
				<span class="visually-hidden">{tr('Script to read')}</span>
				<textarea
					class="input"
					rows="14"
					maxlength={MAX_SCRIPT}
					dir="auto"
					placeholder={tr('Paste or type what you want to say…')}
					bind:value={script}></textarea>
			</label>
			<DropZone
				{accept}
				multiple={false}
				title={tr('Script file')}
				onfiles={(files: File[]) => void read(files.map(picked))}
				onreject={(message: string) => (error = message)}
			>
				{#snippet children(choose)}
					<div class="row files">
						<Button icon="folder-open" onclick={choose}>{tr('Open text file')}</Button>
						{#if script.trim() && script !== example}
							<Button icon="download" onclick={save}>{tr('Download script')}</Button>
						{:else if script === example}
							<Button variant="ghost" icon="x" onclick={() => (script = '')}>
								{tr('Clear example')}
							</Button>
						{:else}
							<Button
								icon="book-open"
								onclick={() => {
									error = '';
									script = example;
								}}
							>
								{tr('Try an example')}
							</Button>
						{/if}
					</div>
				{/snippet}
			</DropZone>
			{#if error}<p role="alert">{tr(error)}</p>{/if}
			<p class="hint">
				{tr('Your script stays in this tab and is not saved. Download it to keep your changes.')}
			</p>
		</section>
		<section class="card panel" aria-label={tr('Prompter settings')}>
			<h2>{tr('Prompter settings')}</h2>
			<label>
				{tr('Speed: {speed} words a minute', { speed })}
				<input
					type="range"
					min={PROMPTER_SPEED.min}
					max={PROMPTER_SPEED.max}
					step={PROMPTER_SPEED.step}
					bind:value={speed}
					aria-valuetext={tr('{speed} words a minute', { speed })}
				/>
			</label>
			<label>
				{tr('Text size: {size}', { size })}
				<input
					type="range"
					min={PROMPTER_SIZE.min}
					max={PROMPTER_SIZE.max}
					step={PROMPTER_SIZE.step}
					bind:value={size}
				/>
			</label>
			<div class="sample" aria-hidden="true">
				<span dir="auto" class:mirror style:font-size="{size}px">
					{script.trim().split(/\s+/).slice(0, 4).join(' ') || tr('Your words')}
				</span>
			</div>
			<label class="check">
				<input type="checkbox" bind:checked={mirror} />
				<span>{tr('Mirror the text for prompter glass')}</span>
			</label>
			<label class="check">
				<input type="checkbox" bind:checked={() => byLine, (value) => (steps = value)} />
				<span>{tr('Move a line at a time instead of scrolling')}</span>
			</label>
			<div bind:this={launch}>
				<Button
					variant="primary"
					size="lg"
					full
					icon="presentation"
					disabled={!script.trim()}
					onclick={() => (open = true)}
				>
					{tr('Open prompter')}
				</Button>
			</div>
			{#if !awake}
				<p class="hint">
					{tr(
						'This browser can’t keep the screen awake. Lengthen your device’s screen timeout before you start.'
					)}
				</p>
			{/if}
			<details>
				<summary>{tr('Keys and remotes')}</summary>
				<dl>
					{#each keys as [what, which] (what)}
						<div>
							<dt>{what}</dt>
							<dd>{which}</dd>
						</div>
					{/each}
				</dl>
				<p class="hint">
					{tr(
						'On a presentation remote, next starts and pauses, and previous goes back a paragraph.'
					)}
				</p>
			</details>
		</section>
	</div>
</Workspace>

{#if open}
	<Prompter {script} {byLine} bind:speed bind:size bind:mirror onclose={close} />
{/if}

<style>
	/* The words wrap beside the box, not under it. */
	.check span {
		flex: 1 1 10rem;
		min-width: 0;
	}
	.script {
		display: block;
	}
	.script textarea {
		width: 100%;
		font-family: var(--font-ui);
		line-height: 1.6;
	}
	.files {
		padding: var(--s-3);
	}
	.sample {
		display: grid;
		place-items: center;
		height: 160px;
		overflow: hidden;
		border-radius: var(--r-input);
		background: #000;
		color: #fff;
		font-weight: 600;
		line-height: 1.2;
		text-align: center;
	}
	.mirror {
		transform: scaleX(-1);
	}
	summary {
		padding-block: 10px;
		cursor: pointer;
		font-weight: 550;
	}
	dl {
		display: grid;
		gap: var(--s-1);
		margin: 0 0 var(--s-2);
	}
	dl div {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 0 var(--s-3);
	}
	dd {
		margin: 0;
		font-size: var(--fs-14);
		color: var(--muted);
	}
</style>
