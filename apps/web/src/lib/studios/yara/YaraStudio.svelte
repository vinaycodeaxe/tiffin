<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { beforeNavigate } from '$app/navigation';
	import {
		CancelledError,
		detectDevice,
		formatBytes,
		messageDescription,
		phrase,
		ToolError,
		uiLabel,
		type TFile,
		type UiMessage
	} from '@tiffin/core';
	import {
		matchesCsv,
		matchesJson,
		yaraExamples,
		type Checked,
		type Problem
	} from '@tiffin/tools/lib/yara';
	import { focusFile, keepFocus } from '#lib/focus.js';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { isLoadFailure } from '#lib/offline.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import { Task } from '../data/task.svelte.js';
	import TaskStatus from '../data/TaskStatus.svelte';
	import { studioDownloads } from '../downloads';
	import { picked, readSelection } from '../file-selection';
	import Matches from './Matches.svelte';
	import RuleEditor from './RuleEditor.svelte';
	import { yaraWorker } from './worker';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();

	const FILES_MOST = 5000;
	const RULES_MOST = 2048 * 1024;
	/** The engine needs about twice as much memory as the file is large. */
	const SIZE_MOST = detectDevice().platform === 'desktop' ? 256 * 1024 ** 2 : 100 * 1024 ** 2;
	/** A rule can go on for ever. After this many milliseconds the worker is ended. */
	const TIME_MOST = 30_000;
	const PROBLEMS = 20;
	const folders = 'webkitdirectory' in HTMLInputElement.prototype;

	interface Item {
		/** Files that came from the same ZIP have the same one as the ZIP. */
		id: number;
		path: string;
		size: number;
		file: TFile;
		/** Its path in the ZIP. */
		inside?: string;
		/** What it's called there, if another file has the same name. */
		called?: string;
		locked?: boolean;
	}

	const worker = yaraWorker();
	const downloads = studioDownloads();
	const checking = new Task();
	const adding = new Task();
	const running = new Task();
	let source = $state('');
	/** The text that's an example, or was opened or saved. */
	let kept = $state('');
	let checked = $state.raw<{ source: string; problems: Problem[] }>();
	let refused = $state<UiMessage>('');
	let items = $state.raw<Item[]>([]);
	let skipped = $state.raw<UiMessage[]>([]);
	let password = $state('');
	/** What came of these files with these rules. */
	let done = $state.raw<{ source: string; items: Item[]; files: Checked[] }>();
	let editor = $state<{ show: (problem: Problem) => void }>();
	let rulesFile = $state<HTMLInputElement>();
	let folder = $state<HTMLInputElement>();
	let reading: AbortController | undefined;
	let last = 0;
	let stopped = false;

	/** Until the next check, they stay where they were. */
	const problems = $derived((source.trim() && checked?.problems) || []);
	const errors = $derived(problems.filter(({ severity }) => severity === 'error').length);
	const ready = $derived(!!source.trim() && !!items.length && !adding.busy);
	const unsaved = $derived(source !== kept && !!source.trim());
	const found = $derived(done?.files.filter(({ matches }) => matches.length).length ?? 0);

	/** Ends the worker when a job takes too long. What it holds is loaded again for the next one. */
	async function limited<T>(job: Promise<T>): Promise<T> {
		let late = false;
		const timer = setTimeout(() => {
			late = true;
			worker.cancel();
		}, TIME_MOST);
		try {
			return await job;
		} catch (error) {
			throw late ? new ToolError(uiLabel('Stopped: this was taking too long.')) : error;
		} finally {
			clearTimeout(timer);
		}
	}

	/** Checks the rules as they are now, and says whether they can run. */
	async function check(): Promise<boolean> {
		const next = source;
		if (checked?.source !== next)
			await checking.run(uiLabel('Checking the rules…'), async () => {
				await worker.run('load', {});
				const list = await limited(worker.run('check', { source: next }, { keep: 'rules' }));
				checked = { source: next, problems: list };
			});
		return checked?.source === next && !checked.problems.some((p) => p.severity === 'error');
	}
	$effect(() => {
		// While they run, the rules in the worker stay the same.
		if (!source.trim() || running.busy) return;
		const timer = setTimeout(() => void check(), 600);
		return () => clearTimeout(timer);
	});

	async function run() {
		if (!ready || running.busy) return;
		stopped = false;
		const list = items;
		const files: Checked[] = [];
		const rules = source;
		const show = () => (done = { source: rules, items: list, files: [...files] });
		done = undefined;
		await running.run(uiLabel('Checking the files…'), async (progress) => {
			if (!(await check())) return;
			let shown = performance.now();
			const closed = await unlock(list);
			for (const { id, path, size, file, inside, called, locked } of list) {
				if (locked && closed.has(id)) continue;
				const result: Checked = {
					path,
					size,
					matches: [],
					failed: inside ? undefined : closed.get(id)
				};
				try {
					if (size > SIZE_MOST)
						throw new ToolError(
							phrase('Files of more than {size} can’t be checked on this device.', {
								size: formatBytes(SIZE_MOST)
							})
						);
					const from = inside === undefined ? file : { id, file, password, inside };
					const { matches, failed } = await limited(
						worker.run('scan', { path: called ?? path, from })
					);
					result.matches = matches;
					result.failed ??= failed;
				} catch (error) {
					if (stopped || isLoadFailure(String(error))) throw error;
					result.failed = messageDescription(error);
				}
				files.push(result);
				progress(files.length / list.length);
				if (performance.now() - shown > 400) {
					shown = performance.now();
					show();
				}
			}
			// A large file leaves the worker with a lot of memory.
			if (list.some(({ size }) => size > SIZE_MOST / 8)) worker.cancel();
		});
		// Cleared in the meantime.
		if (!items.length) return;
		if (files.length) show();
		else if (errors) return editor?.show(problems.find(({ severity }) => severity === 'error')!);
		void keepFocus(() => document.getElementById('yara-results'));
	}
	/** Tries the password on every ZIP that needs one. Gives the ones that stay closed, and why. */
	async function unlock(list: Item[]): Promise<Map<number, UiMessage>> {
		const closed: [id: number, why: UiMessage][] = [];
		const zips = new Map(list.filter(({ locked }) => locked).map(({ id, file }) => [id, file]));
		for (const [id, file] of zips) {
			const { name } = file;
			try {
				if (!password) throw new ToolError(phrase('“{name}” is password-protected.', { name }));
				await limited(worker.run('unlock', { id, file, password }));
			} catch (error) {
				if (stopped || isLoadFailure(String(error))) throw error;
				closed.push([id, messageDescription(error)]);
			}
		}
		return new Map(closed);
	}
	function stop() {
		stopped = true;
		worker.cancel();
	}

	const isZip = ({ name, type }: TFile) =>
		/\.zip$/i.test(name) || /zip-compressed|\/zip$/.test(type);
	async function add(input: TFile[] | DataTransfer) {
		reading?.abort();
		const { signal } = (reading = new AbortController());
		await adding.run(uiLabel('Reading selection…'), async () => {
			const batch = await readSelection(input, FILES_MOST - items.length, signal, () => {});
			const next = [...items];
			const notes = [...batch.skipped];
			for (const { path, ...file } of batch.files) {
				const id = ++last;
				next.push({ id, path, size: file.blob.size, file });
				if (!isZip(file)) continue;
				try {
					for (const entry of await worker.run('list', { id, file }))
						next.push({
							id,
							path: `${path}/${entry.path}`,
							size: entry.size,
							file,
							inside: entry.path,
							called: entry.name && `${path}/${entry.name}`,
							locked: entry.encrypted
						});
				} catch (error) {
					if (error instanceof CancelledError || isLoadFailure(String(error))) throw error;
					notes.push(messageDescription(error));
				}
			}
			if (next.length > FILES_MOST)
				notes.push(
					phrase('{value} more selection(s) exceeded the file limit. Contents not counted.', {
						value: next.length - FILES_MOST
					})
				);
			items = next.slice(0, FILES_MOST);
			skipped = notes;
		});
	}
	function clear() {
		reading?.abort();
		stop();
		for (const task of [adding, running]) task.clear();
		items = [];
		skipped = [];
		done = undefined;
		password = '';
		void focusFile();
	}
	async function sample() {
		const { yaraSample } = await import('@tiffin/tools/lib/yara-sample');
		const made = await yaraSample();
		if (!unsaved) source = kept = made.source;
		await add(made.files);
		await run();
	}

	function use(example: string) {
		if (source.includes(example.trim())) return;
		if (unsaved) source = `${source.trimEnd()}\n\n${example}`;
		else source = kept = example;
	}
	const mayLose = () => !unsaved || confirm(tr('Your changes aren’t saved. Leave and lose them?'));
	async function openRules(file: Blob) {
		refused = '';
		if (file.size > RULES_MOST)
			refused = phrase('Choose a file no larger than {value} KiB.', { value: RULES_MOST / 1024 });
		else if (mayLose()) source = kept = (await file.text()).replace(/\r\n?/g, '\n');
	}
	const save = (name: string, type: string, text: string) =>
		downloads.save({ name, type, blob: new Blob([text], { type }) });
	function saveRules() {
		save('rules.yar', 'text/plain', source);
		kept = source;
	}

	beforeNavigate((navigation) => {
		// Closing or reloading the page gets the browser's own question instead.
		if (unsaved && (navigation.type === 'leave' || !mayLose())) navigation.cancel();
	});
	onMount(() => {
		const files = takeFiles();
		const rules = files.find(({ name }) => /\.yara?$/i.test(name));
		if (rules) void openRules(rules.blob);
		const others = files.filter((file) => file !== rules);
		if (others.length) void add(others);
	});
	onDestroy(() => {
		reading?.abort();
		for (const task of [checking, adding, running]) task.clear();
		worker.close();
	});
</script>

<div class="desk">
	<section class="card" aria-labelledby="yara-rules">
		<div class="head">
			<h2 id="yara-rules">{tr('YARA rules')}</h2>
			<Button size="sm" icon="folder-open" onclick={() => rulesFile?.click()}>{tr('Open')}</Button>
			<Button size="sm" icon="download" disabled={!source.trim()} onclick={saveRules}>
				{tr('Save')}
			</Button>
			<input
				bind:this={rulesFile}
				hidden
				type="file"
				accept=".yar,.yara,.txt"
				onchange={(event) => {
					const [file] = event.currentTarget.files ?? [];
					event.currentTarget.value = '';
					if (file) void openRules(file);
				}}
			/>
		</div>
		{#if refused}<p role="alert">{tr(refused)}</p>{/if}
		<RuleEditor
			bind:this={editor}
			bind:value={source}
			{problems}
			about="yara-state"
			onrun={() => void run()}
		/>
		<div class="problems">
			<TaskStatus task={checking} />
			<div id="yara-state" role="status">
				{#if checked && source.trim()}
					<p class={{ good: !errors }}>
						<Icon name={errors ? 'x' : 'circle-check'} size={16} />
						{errors
							? tr('The rules can’t run yet. Problems: {count}', { count: errors })
							: tr('The rules can run.')}
					</p>
				{/if}
			</div>
			{#if problems.length}
				<ul>
					{#each problems.slice(0, PROBLEMS) as problem, i (i)}
						<li class={problem.severity}>
							<Icon
								name={problem.severity === 'error' ? 'x' : 'triangle-exclamation-point'}
								size={16}
							/>
							<div>
								<button type="button" onclick={() => editor?.show(problem)}>
									{tr('Line {line}', { line: problem.line })}
								</button>
								<!-- The engine says it in English only. -->
								<span lang="en" dir="ltr">{problem.message}</span>
								{#if problem.note}<small lang="en" dir="ltr">{problem.note}</small>{/if}
							</div>
						</li>
					{/each}
				</ul>
				{#if problems.length > PROBLEMS}<p class="muted">… {problems.length - PROBLEMS}</p>{/if}
			{/if}
		</div>
		<div class="examples" role="group" aria-labelledby="yara-examples">
			<span id="yara-examples" class="muted">{tr('Examples')}</span>
			{#each yaraExamples as example (example.title)}
				<Button size="sm" onclick={() => use(example.source)}>{tr(example.title)}</Button>
			{/each}
		</div>
	</section>

	<section class="card" aria-labelledby="yara-files">
		<h2 id="yara-files">{tr('Files to check')}</h2>
		<DropZone
			variant={items.length ? 'more' : 'hero'}
			title={tr('Add files or a folder')}
			hint={items.length
				? undefined
				: tr('Files in a ZIP are checked as well, without unpacking them to your disk.')}
			paste
			main={!items.length}
			onfiles={(batch: File[]) => void add(batch.map(picked))}
			ontransfer={(data: DataTransfer) => void add(data)}
			onsample={items.length ? undefined : () => void sample()}
			alternate={folders && !items.length ? folderButton : undefined}
		/>
		{#if folders}
			<input
				bind:this={folder}
				hidden
				type="file"
				webkitdirectory
				multiple
				onchange={(event) => {
					const batch = [...(event.currentTarget.files ?? [])].map(picked);
					event.currentTarget.value = '';
					void add(batch);
				}}
			/>
		{/if}
		<TaskStatus task={adding} />
		{#if skipped.length}
			<div role="alert">
				<ul class="skipped">
					{#each skipped.slice(0, PROBLEMS) as note, i (i)}<li>{tr(note)}</li>{/each}
				</ul>
			</div>
		{/if}
		{#if items.length}
			<div class="head">
				<p role="status">
					{tr('Files: {count}', { count: items.length.toLocaleString(language.intl) })}
					<bdi class="muted">
						{formatBytes(items.reduce((sum, { size, inside }) => sum + (inside ? 0 : size), 0))}
					</bdi>
				</p>
				{#if folders}{@render folderButton()}{/if}
				<Button size="sm" icon="x" onclick={clear}>{tr('Clear')}</Button>
			</div>
		{/if}
		<form
			onsubmit={(event) => {
				event.preventDefault();
				void run();
			}}
		>
			{#if items.some(({ locked }) => locked)}
				<label class="field">
					<span>{tr('Password (only if the ZIP has one)')}</span>
					<input class="input mono" autocomplete="off" spellcheck="false" bind:value={password} />
				</label>
			{/if}
			<Button
				type="submit"
				variant={items.length ? 'primary' : 'secondary'}
				icon="play"
				disabled={!ready || running.busy}
			>
				{items.length > 1
					? tr('Run on {count} files', { count: items.length.toLocaleString(language.intl) })
					: tr('Run')}
			</Button>
		</form>
		<TaskStatus task={running} oncancel={stop} />
	</section>

	{#if done}
		{@const { files } = done}
		<section class="card wide" aria-labelledby="yara-results">
			<div class="head">
				<h2 id="yara-results" tabindex="-1">{tr('Results')}</h2>
				{#if found}
					<Button
						size="sm"
						icon="download"
						onclick={() => save('yara-matches.csv', 'text/csv', matchesCsv(files, tr))}
					>
						{tr('Save as CSV')}
					</Button>
					<Button
						size="sm"
						icon="download"
						onclick={() => save('yara-matches.json', 'application/json', matchesJson(files, tr))}
					>
						{tr('Save as JSON')}
					</Button>
				{/if}
			</div>
			<p role="status">
				<strong>
					{tr('Files with a match: {count} of {total}', { count: found, total: files.length })}
				</strong>
			</p>
			{#if done.source !== source || done.items !== items}
				<p class="hint">{tr('The rules or files have changed since. Run them again.')}</p>
			{/if}
			<p class="hint muted">
				{tr(
					'A match says what the rule says, and nothing else. No match doesn’t mean that a file is harmless.'
				)}
			</p>
			<Matches {files} />
		</section>
	{/if}
</div>

{#snippet folderButton()}
	<Button
		size={items.length ? 'sm' : 'lg'}
		icon="folder-open"
		disabled={adding.busy}
		onclick={() => folder?.click()}
	>
		{items.length ? tr('Add folder') : tr('Choose folder')}
	</Button>
{/snippet}

<style>
	.desk {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		align-items: start;
		gap: var(--s-4);
	}
	@media (min-width: 900px) {
		.desk {
			grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
		}
		.wide {
			grid-column: 1 / -1;
		}
	}
	section {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-3);
		padding: clamp(12px, 2.5vw, 20px);
	}
	h2 {
		font-size: var(--fs-20);
	}
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-2);
	}
	.head > :first-child {
		flex: 1 1 auto;
	}
	p,
	ul {
		margin: 0;
	}
	.problems {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-2);
		font-size: var(--fs-14);
	}
	#yara-state p {
		display: flex;
		align-items: center;
		gap: 6px;
		color: var(--danger);
	}
	#yara-state .good {
		color: var(--success);
	}
	.problems ul {
		display: grid;
		gap: var(--s-2);
		padding: 0;
		list-style: none;
	}
	.problems li {
		display: flex;
		gap: 6px;
		overflow-wrap: anywhere;
	}
	.problems li > :global(svg) {
		flex: none;
		margin-top: 4px;
	}
	.error > :global(svg) {
		color: var(--danger);
	}
	.warning > :global(svg) {
		color: var(--warning);
	}
	.problems button {
		min-height: 24px;
		padding: 0;
		border: 0;
		background: none;
		color: var(--accent);
		font: inherit;
		font-weight: 600;
		text-decoration: underline;
		cursor: pointer;
	}
	small {
		display: block;
		color: var(--muted);
	}
	.examples {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-2);
		font-size: var(--fs-14);
	}
	.skipped {
		padding-inline-start: var(--s-4);
		color: var(--warning);
		font-size: var(--fs-14);
		overflow-wrap: anywhere;
	}
	form {
		display: grid;
		justify-items: start;
		gap: var(--s-3);
	}
	.field {
		display: grid;
		width: 100%;
		gap: 6px;
		font-size: var(--fs-14);
	}
</style>
