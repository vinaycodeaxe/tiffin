<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, onMount, tick } from 'svelte';
	import { uiLabel, type TFile, type UiMessage } from '@tiffin/core';
	import { isSkippedFolder } from '@tiffin/tools/security/leaks/files';
	import type { Progress, Result } from '@tiffin/tools/security/leaks/run';
	import { loadAhead } from '#lib/ahead.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import LoadFailed from '#lib/ui/LoadFailed.svelte';
	import ProgressRibbon from '#lib/ui/ProgressRibbon.svelte';
	import Workspace from '../publishing/Workspace.svelte';
	import { dropped, filesOf, type PlacedFile } from './folder-files';
	import type { SecretsRequest, SecretsResponse } from './secrets.worker';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();

	const loadReport = () => import('./SecretsReport.svelte');
	const focus = (el: HTMLElement) => el.focus();
	let worker: Worker | undefined;
	/** Set while it works. */
	let now = $state.raw<Progress | null>(null);
	let stopping = $state(false);
	let result = $state.raw<Result | null>(null);
	let error = $state<UiMessage>('');
	let text = $state('');
	/** Safari keeps hidden files to itself, and .env and .git are just those. */
	let hidden = $state(false);
	let folder = $state<HTMLInputElement>();
	let start = $state<HTMLElement>();
	let turn = 0;
	let giveUp: ReturnType<typeof setTimeout> | undefined;

	onMount(() => {
		const files = takeFiles();
		if (files.length) scan({ files: files.map(({ name, blob }) => ({ path: name, blob })) });
		return loadAhead(loadReport);
	});
	onDestroy(end);

	function end() {
		turn++;
		clearTimeout(giveUp);
		worker?.terminate();
		worker = undefined;
		now = null;
		stopping = false;
	}
	function scan({
		files = [],
		...what
	}: Omit<Extract<SecretsRequest, { type: 'scan' }>, 'type' | 'paths' | 'history'> & {
		files?: PlacedFile[];
	}) {
		end();
		error = '';
		result = null;
		now = { files: 0, found: 0 };
		hidden =
			!('showDirectoryPicker' in globalThis) &&
			files.some(({ path }) => path.includes('/')) &&
			!files.some(({ path }) => /(?:^|\/)\./.test(path));
		const mine = (worker = new Worker(new URL('./secrets.worker.ts', import.meta.url), {
			type: 'module',
			name: 'secrets'
		}));
		worker.onmessage = async ({ data }: MessageEvent<SecretsResponse>) => {
			if (data.type === 'progress') {
				now = data.now;
				return;
			}
			if (data.type === 'read') {
				const { numbers } = data;
				const list = await Promise.all(numbers.map((n) => content(files[n]!.blob)));
				mine.postMessage(
					{ type: 'data', numbers, files: list } satisfies SecretsRequest,
					list.flatMap((file) => (file instanceof Uint8Array ? [file.buffer] : []))
				);
				return;
			}
			end();
			if (data.type === 'failed') error = data.error;
			else result = data.result;
		};
		worker.onerror = (event) => {
			event.preventDefault();
			end();
			error = uiLabel('The tool stopped unexpectedly.');
		};
		worker.postMessage({
			type: 'scan',
			history: true,
			paths: files.map(({ path }) => path),
			...what
		} satisfies SecretsRequest);
	}
	/** Small files are read here, which is faster than handing them over. The worker reads large ones in parts. */
	const content = async (blob: Blob) => {
		try {
			return blob.size > 4e6 ? blob : new Uint8Array(await blob.arrayBuffer());
		} catch {
			return null;
		}
	};
	function stop() {
		stopping = true;
		// Nothing to show yet, or no answer: then it ends here.
		if (!worker) return end();
		worker.postMessage({ type: 'stop' } satisfies SecretsRequest);
		giveUp = setTimeout(end, 8000);
	}

	/** Leaves out at once what wouldn't be read, so that it isn't even handed to the worker. */
	const wanted = ({ path }: PlacedFile) =>
		!path
			.split('/')
			.slice(1, -1)
			.some((name) => isSkippedFolder(name));
	async function choose() {
		const picker = (
			globalThis as unknown as {
				showDirectoryPicker?: (o: object) => Promise<FileSystemDirectoryHandle>;
			}
		).showDirectoryPicker;
		// The other way to choose a folder asks whether to "upload" it, which would be wrong here.
		if (!picker) return folder?.click();
		try {
			scan({ folders: [await picker({ id: 'code' })] });
		} catch {
			// Nothing was chosen.
		}
	}
	async function take(data: DataTransfer) {
		const { handles, entries } = dropped(data);
		end();
		error = '';
		result = null;
		now = { files: 0, found: 0 };
		const mine = turn;
		const found = await Promise.all(handles);
		const folders = found.filter((h) => h?.kind === 'directory') as FileSystemDirectoryHandle[];
		const rest = entries.filter((_, i) => found[i]?.kind !== 'directory');
		const files = await filesOf(rest, () => mine !== turn);
		if (mine === turn) scan({ folders, files });
	}
	async function clear() {
		end();
		result = null;
		text = error = '';
		await tick();
		start?.querySelector('button')?.focus();
	}
	const count = (n: number) => n.toLocaleString('en');
	const share = $derived(
		now?.of ? (now.versions ?? 0) / now.of : now?.total ? now.files / now.total : null
	);
</script>

{#snippet folders()}
	<Button size="lg" variant="primary" icon="folder-key" onclick={choose}>
		{tr('Choose folder')}
	</Button>
{/snippet}

<Workspace>
	{#if now}
		<section class="card panel" aria-labelledby="busy-h">
			<div class="row between">
				<h2 id="busy-h">{tr('Looking for secrets…')}</h2>
				<Button icon="x" disabled={stopping} onclick={stop}>{tr('Stop')}</Button>
			</div>
			<ProgressRibbon value={share ?? 0} label={tr('Progress')} />
			<p class="hint numbers">
				<span>
					{now.total
						? tr('Files: {count} of {total}', {
								count: count(now.files),
								total: count(now.total)
							})
						: tr('Files: {count}', { count: count(now.files) })}
				</span>
				{#if now.versions !== undefined}
					<span>
						{now.of
							? tr('Old versions: {count} of {total}', {
									count: count(now.versions),
									total: count(now.of)
								})
							: tr('Reading the Git history…')}
					</span>
				{/if}
				<span>{tr('Found: {count}', { count: count(now.found) })}</span>
			</p>
		</section>
	{:else if result}
		{#await loadReport()}
			<div class="card panel" aria-busy="true"></div>
		{:then { default: SecretsReport }}
			<div tabindex="-1" class="report" {@attach focus}>
				<SecretsReport {result} {hidden} onclear={clear} />
			</div>
		{:catch problem}
			<LoadFailed error={String(problem)} onretry={() => location.reload()} />
		{/await}
	{:else}
		<div bind:this={start} class="start">
			<DropZone
				variant="hero"
				title={tr('Drop a folder, a ZIP or files here')}
				hint={tr('With the main folder of a Git project, old versions are checked too.')}
				main={false}
				paste
				lead={folders}
				onsample={() => scan({ sample: true })}
				onfiles={(files: File[]) =>
					scan({ files: files.map((file) => ({ path: file.name, blob: file })) })}
				ontransfer={take}
			/>
			<input
				bind:this={folder}
				class="visually-hidden"
				type="file"
				webkitdirectory
				multiple
				tabindex="-1"
				aria-hidden="true"
				data-testid="folder"
				onchange={(e) => {
					const files = [...(e.currentTarget.files ?? [])].map((file) => ({
						path: file.webkitRelativePath || file.name,
						blob: file
					}));
					e.currentTarget.value = '';
					if (files.length) scan({ files: files.filter(wanted) });
				}}
			/>
		</div>
		{#if error}<p role="alert">{tr(error)}</p>{/if}
		<section class="card panel" aria-labelledby="paste-h">
			<h2 id="paste-h">{tr('Or paste some code')}</h2>
			<label>
				<span class="visually-hidden">{tr('Code')}</span>
				<textarea
					class="input mono"
					dir="ltr"
					rows="6"
					maxlength="5000000"
					autocomplete="off"
					autocapitalize="off"
					spellcheck="false"
					bind:value={text}></textarea>
			</label>
			<div class="row">
				<Button icon="search" disabled={!text.trim()} onclick={() => scan({ text })}>
					{tr('Check the code')}
				</Button>
			</div>
		</section>
	{/if}
</Workspace>

<style>
	.start,
	.report {
		min-width: 0;
		outline: none;
	}
	.numbers {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-1) var(--s-4);
		font-variant-numeric: tabular-nums;
	}
</style>
