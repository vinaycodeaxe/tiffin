<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, onMount, tick } from 'svelte';
	import { messageDescription, uiLabel, type TFile, type UiMessage } from '@tiffin/core';
	import {
		commandFor,
		PASTE_LIMIT,
		readHeaders,
		type Reading
	} from '@tiffin/tools/security/headers/read';
	import { SAMPLE, SAMPLE_ADDRESS } from '@tiffin/tools/security/headers/sample';
	import { loadAhead } from '#lib/ahead.js';
	import { StudioWorker } from '#lib/engine/studio-worker.js';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import LoadFailed from '#lib/ui/LoadFailed.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { Task } from '../data/task.svelte.js';
	import TaskStatus from '../data/TaskStatus.svelte';
	import Workspace from '../publishing/Workspace.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();

	const EXAMPLE =
		'HTTP/2 200\ncontent-type: text/html\nstrict-transport-security: max-age=31536000';
	const loadReport = () => import('./HeadersReport.svelte');
	const focus = (el: HTMLElement) => el.focus();
	const worker = new StudioWorker('headers');
	const opening = new Task();
	let site = $state('');
	let system = $state<'unix' | 'windows'>('unix');
	let text = $state('');
	let error = $state<UiMessage>('');
	let reading = $state.raw<Reading | null>(null);
	/** Settings without an answer to start from. */
	let fresh = $state(false);
	let box = $state<HTMLTextAreaElement>();
	let picker = $state<HTMLInputElement>();

	const made = $derived(commandFor(site, system === 'windows'));
	const command = $derived(made ?? commandFor('example.com', system === 'windows')!);

	onMount(() => {
		if (/win/i.test(navigator.platform)) system = 'windows';
		const [file] = takeFiles();
		if (file) void open(file);
		return loadAhead(loadReport);
	});
	onDestroy(() => worker.close());

	function show(next: Reading | null) {
		reading = next;
		fresh = !next;
	}
	function check() {
		error = '';
		try {
			show(readHeaders(text, made?.url));
		} catch (e) {
			error = messageDescription(e);
		}
	}
	function sample() {
		site = SAMPLE_ADDRESS;
		text = SAMPLE;
		check();
	}
	async function open(file: TFile) {
		error = text = '';
		worker.cancel();
		let found: Reading | undefined;
		await opening.run(uiLabel('Reading the recording…'), async () => {
			found = await worker.run('read', { file });
		});
		if (found) show(found);
	}
	async function change() {
		reading = null;
		fresh = false;
		// The next answer comes from another site, and takes the place of this one.
		if (site === SAMPLE_ADDRESS) site = '';
		await tick();
		box?.select();
	}
	function clear() {
		worker.close();
		opening.clear();
		site = text = error = '';
		void change();
	}
</script>

<Workspace>
	{#if reading || fresh}
		{#await loadReport()}
			<div class="card panel" aria-busy="true"></div>
		{:then { default: HeadersReport }}
			<div tabindex="-1" class="report" {@attach focus}>
				<HeadersReport {reading} address={made?.url} onchange={change} onclear={clear} />
			</div>
		{:catch problem}
			<LoadFailed error={String(problem)} onretry={() => location.reload()} />
		{/await}
	{:else}
		<section class="card panel" aria-labelledby="ask-h">
			<h2 id="ask-h">{tr('1. Ask your site')}</h2>
			<div class="ask">
				<label>
					{tr('Address of your site')}
					<input
						class="input"
						dir="ltr"
						inputmode="url"
						autocomplete="off"
						autocapitalize="off"
						spellcheck="false"
						maxlength="2000"
						placeholder="example.com"
						bind:value={site}
					/>
				</label>
				<Segmented
					label={tr('Your computer')}
					bind:value={system}
					options={[
						{ value: 'unix', label: 'Mac or Linux' },
						{ value: 'windows', label: 'Windows' }
					]}
				/>
			</div>
			<div class="command tile">
				<code dir="ltr">{command.command}</code>
				<CopyButton text={command.command} label={tr('Copy')} />
			</div>
			<p class="hint">
				{tr(
					'Run this in a terminal. It asks for the page, as a browser does, and shows what the server says before it.'
				)}
			</p>
		</section>

		<section class="card panel" aria-labelledby="paste-h">
			<h2 id="paste-h">{tr('2. Paste the answer')}</h2>
			<label>
				<span class="visually-hidden">{tr('What the server sent')}</span>
				<textarea
					class="input mono"
					dir="ltr"
					rows="6"
					maxlength={PASTE_LIMIT}
					autocomplete="off"
					autocapitalize="off"
					spellcheck="false"
					placeholder={EXAMPLE}
					bind:this={box}
					bind:value={text}
					onpaste={() => setTimeout(() => text.trim() && check())}></textarea>
			</label>
			{#if error}<p role="alert">{tr(error)}</p>{/if}
			<TaskStatus task={opening} oncancel={() => worker.cancel()} />
			<div class="row">
				<Button
					variant="primary"
					icon="shield-check"
					disabled={!text.trim() || opening.busy}
					onclick={check}
				>
					{tr('Check the headers')}
				</Button>
				<Button icon="play" disabled={opening.busy} onclick={sample}>{tr('Try a sample')}</Button>
				<Button variant="ghost" icon="folder-open" onclick={() => picker?.click()}>
					{tr('Open a HAR recording')}
				</Button>
				<Button variant="ghost" icon="wrench" onclick={() => show(null)}>
					{tr('Only make the settings')}
				</Button>
			</div>
			<input
				bind:this={picker}
				class="visually-hidden"
				type="file"
				accept=".har,.json,.txt,application/har+json"
				tabindex="-1"
				aria-hidden="true"
				onchange={(e) => {
					const file = e.currentTarget.files?.[0];
					e.currentTarget.value = '';
					if (file) void open({ name: file.name, type: file.type, blob: file });
				}}
			/>
			<p class="hint">
				{tr(
					'You can also paste what your browser’s developer tools show under Network, or only a Content-Security-Policy.'
				)}
			</p>
		</section>
	{/if}
</Workspace>

<style>
	.ask {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		gap: var(--s-3);
	}
	.ask label {
		flex: 1 1 260px;
	}
	.command {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-2) var(--s-3);
	}
	.command code {
		flex: 1 1 300px;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.report {
		min-width: 0;
		outline: none;
	}
</style>
