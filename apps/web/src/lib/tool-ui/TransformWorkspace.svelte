<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { ToolPath } from '#lib/i18n/tool-pages.js';
	import { onMount, untrack, type Component } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import {
		accepts,
		applySettings,
		encodeRecipe,
		formatBytes,
		paramActive,
		readSettings,
		uiLabel,
		type Params,
		type TFile,
		type UiMessage
	} from '@tiffin/core';
	import { focusFile, holdFocus, keepFocus } from '#lib/focus.js';
	import { loadError } from '#lib/offline.js';
	import { link } from '#lib/paths.js';
	import { tab } from '#lib/run/tab.svelte.js';
	import { loadRuntime } from '#lib/run/task.svelte.js';
	import { shelf, toTFile } from '#lib/stores/shelf.svelte.js';
	import { ui } from '#lib/stores/ui.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import FileList from '#lib/ui/FileList.svelte';
	import ParamsForm from '#lib/ui/ParamsForm.svelte';
	import RunPanel from '#lib/ui/RunPanel.svelte';
	import OfficeCard from '#lib/studios/OfficeCard.svelte';
	import { unchecked } from '#lib/studios/office-look.js';
	import Icon from '#lib/ui/Icon.svelte';
	import CameraButton from '#lib/ui/CameraButton.svelte';
	import LoadFailed from '#lib/ui/LoadFailed.svelte';
	import PasteText from './PasteText.svelte';
	import { assists, type AssistProps } from './assist';
	import type { ToolTask } from './tool-task.svelte.js';

	interface Props {
		/** What is shown here. It can be at work or over already. */
		task: ToolTask;
		/** Settings of the page itself, such as the size it is for. */
		start?: Params;
		path: ToolPath;
		/** Of tools with the Office engine: how much it is. */
		office?: { download: number; disk: number };
		/** Frees the page for another task. */
		onanother: () => void;
	}
	let { task, start: preset, path, office, onanother }: Props = $props();
	const { tool } = untrack(() => task);

	const files = $derived(task.files);
	const inputs = $derived(task.inputs);
	const params = $derived(task.params);
	const run = $derived(task.run);
	let preparing = $state(false);
	let sampleError = $state<UiMessage | null>(null);
	let sampling: AbortController | undefined;
	let reviewing = $state(false);
	let initials = $state(false);
	const privateMode = $derived(reviewing || initials);
	let revision = 0;
	const assist = tool.ui ? assists[tool.ui] : undefined;
	/** Its controls bring a PDF engine along, so they come with the first file, or ahead of it where there's room. */
	const heavy = tool.ui === 'pdf-print-colours';
	let Assist = $state<Component<AssistProps> | null>(null);
	/** Office tools: the engine card (download, readiness, or why it can't run here). */
	let OfficeEngine = $state<typeof import('#lib/studios/OfficeEngine.svelte').default | null>(null);
	/** Why the tool's own controls (Assist or OfficeEngine) couldn't load. */
	let controlsError = $state<UiMessage | null>(null);
	let officeRunLabel = $state<string | null>(null);
	let officeBusy = $state(false);
	let officeLook = $state.raw(unchecked);
	/** How many files there are. The keyboard goes there when the button that added them makes way for them. */
	let count = $state<HTMLElement>();
	/** What shows a run comes with the first file. RecipeRunner has it from the start, and so the offline shell too. */
	const { screen } = $derived(tab);

	const { reduce } = $derived(task);
	const zipSelection = $derived(tool.ui === 'zip-contents' && !!params.only);
	const privateChoices = $derived(
		zipSelection ||
			(tool.id === 'pdf.stamp' && !!(params.header || params.footer || params.date)) ||
			(tool.ui === 'pdf-region' && params.mode === 'area')
	);
	const canRun = $derived(inputs.length >= (tool.minFiles ?? 1) && !task.running && !officeBusy);
	/** The result on screen is up to date, so Download is the main action until something changes. */
	const settled = $derived(run?.status === 'done' && run.results.length > 0 && task.unchanged);
	/** Long enough to show. */
	const working = $derived(!!run?.running && run.shown && !!screen);
	/** It failed or was stopped. On phones, what to do now comes before the options, not after them. */
	const ended = $derived(run?.status === 'error' || run?.status === 'cancelled');
	const { canGoOn } = $derived(task);
	const runLabel = $derived(
		inputs.length > 1 && !reduce
			? tr('{title} · {count} files', { title: tr(tool.title), count: inputs.length })
			: tr(tool.title)
	);

	let noCodecs = $state(false);

	onMount(() => {
		noCodecs = !!tool.needs?.includes('webcodecs') && typeof VideoDecoder === 'undefined';
		const transfer = ui.takeTemporary(tool.id);
		if (transfer.length) {
			task.sample = task.example = transfer[0]?.from === 'sample';
			addTFiles(transfer);
		} else if (!tool.privateWorkspace && ui.handoff.length) {
			const picked = shelf.get(ui.handoff);
			task.sample = picked.length === 1 && picked[0]?.from === 'sample';
			addTFiles(picked);
			ui.handoff = [];
		}
		if (!heavy) void loadControls();
		else void import('#lib/ahead.js').then(({ loadAhead }) => loadAhead(assist!)).catch(() => {});
		return () => {
			revision++;
			sampling?.abort();
		};
	});

	const started = $derived(inputs.length > 0);
	$effect(() => {
		if (!started) return;
		if (heavy) void loadControls();
		void loadRuntime().catch(() => {});
	});

	// A link can bring settings, also while the tool is open. What was typed or marked by then stays.
	$effect(() => {
		const { hash } = page.url;
		if (!hash || hash === task.link) return;
		task.link = hash;
		const given = readSettings(tool, hash);
		if (!Object.keys(given).length) return;
		untrack(() => {
			task.params = applySettings(tool, task.params, given);
			task.more ||= tool.params.some((spec) => spec.advanced && spec.id in given);
		});
	});

	// From the page for one size to another's, the files stay and the size changes.
	let applied = untrack(() => preset);
	$effect(() => {
		if (preset === applied) return;
		applied = preset;
		if (preset) task.params = { ...untrack(() => task.params), ...preset };
	});

	async function loadControls() {
		try {
			await loadAssist();
			if (tool.packs?.includes('office'))
				OfficeEngine = (await import('#lib/studios/OfficeEngine.svelte')).default;
		} catch (e) {
			controlsError = loadError(e);
		}
	}

	async function loadAssist() {
		if (assist) Assist = (await assist()).default;
	}

	function addTFiles(list: TFile[]) {
		if (task.running) return;
		sampling?.abort();
		const ok = list.filter((f) => accepts(tool.accepts, f.type));
		// The visitor's own files replace a sample. Next to it, they would count as part of it.
		if (task.sample && files.length && ok.length) task.clear();
		task.rejected = list.filter((f) => !accepts(tool.accepts, f.type)).map((f) => f.name);
		task.add(ok);
		sampleError = null;
	}

	async function trySample() {
		const { signal } = (sampling = new AbortController());
		preparing = true;
		sampleError = null;
		try {
			const { sampleFiles } = await import('./samples');
			const made = await sampleFiles(tool, signal);
			// The visitor's own files take precedence over a sample still being made.
			if (signal.aborted || files.length) return;
			task.addSample(made);
		} catch (e) {
			if (!signal.aborted) sampleError = loadError(e, uiLabel("Couldn't prepare the sample"));
		} finally {
			preparing = false;
		}
	}

	async function onfiles(list: File[]) {
		sampling?.abort();
		const started = revision;
		const t = await Promise.all(list.map((f) => toTFile(f)));
		// A switch to private intake discards even a batch still being identified.
		if (privateMode || started !== revision || zipSelection) return;
		if (!tool.privateWorkspace) shelf.add(t);
		addTFiles(t);
	}

	function move(from: number, to: number) {
		if (to < 0 || to >= files.length) return;
		const next = [...files];
		const [m] = next.splice(from, 1);
		next.splice(to, 0, m!);
		task.arrange(next);
	}

	async function saveAsRecipe() {
		if (privateMode || privateChoices) return;
		const settings = { ...params };
		// Switching back to whole pages hides the previous region but keeps it in the editor.
		if (tool.ui === 'pdf-region')
			for (const spec of tool.params) if (!paramActive(spec, params)) delete settings[spec.id];
		const code = await encodeRecipe(
			{
				schema: 'recipe/1',
				name: tool.title,
				steps: [{ tool: tool.id, v: tool.version, params: settings }]
			},
			task.registry
		);
		void goto(link(`/recipes/new#${code}`));
	}

	function clearAll() {
		// Files that are still being read go too.
		revision++;
		sampling?.abort();
		task.clear();
		void focusFile();
	}

	/** Files added here are on the shelf too, as entries of their own. */
	const shelfCandidates = $derived(
		shelf.items.filter(
			(f) => accepts(tool.accepts, f.type) && !files.some(({ blob }) => blob === f.blob)
		)
	);
</script>

{#snippet sampleButton()}
	<Button size="lg" icon="play" busy={preparing} disabled={preparing} onclick={trySample}>
		{preparing ? tr('Preparing…') : tr('Try a sample')}
	</Button>
{/snippet}

{#snippet work()}
	{#if screen && run}
		<screen.RunView
			{run}
			inputs={task.given}
			steps={[tool.title]}
			ongoon={canGoOn ? task.goOn : undefined}
			onagain={task.start}
			onanother={task.sample ? undefined : onanother}
		/>
	{:else if run?.error}
		<p role="alert">{tr(run.error)}</p>
	{/if}
{/snippet}

{#if screen && run}<screen.RunTitle {run} />{/if}
<div class="workspace" class:reviewing={privateMode}>
	<div class="col">
		{#if noCodecs}
			<p class="codecs" role="note">
				<Icon name="triangle-exclamation-point" size={16} />
				{tr(
					'This browser can’t process video on the device. Use a recent Chrome, Edge or Safari (17 or later).'
				)}
			</p>
		{/if}
		{#if tool.ui === 'image-areas' && !files.length}
			<div class="card inputs" {@attach holdFocus()}>
				{#if reviewing}
					<Button icon="trash" onclick={() => (reviewing = false)}>
						{tr('Clear & return to batch tools')}
					</Button>
				{:else}
					<p>
						{tr(
							'For a single screenshot, start here before adding files. The batch tool below uses your shelf.'
						)}
					</p>
					<Button
						icon="shield"
						disabled={task.running}
						onclick={() => {
							clearAll();
							reviewing = true;
						}}
					>
						{tr('Private screenshot review')}
					</Button>
				{/if}
			</div>
		{/if}
		{#if tool.ui === 'favicon' && !files.length}
			<div class="card inputs">
				<Button
					icon={initials ? 'trash' : 'type'}
					onclick={() => {
						clearAll();
						initials = !initials;
					}}
				>
					{initials ? tr('Clear & return to logos') : tr('Use initials or emoji')}
				</Button>
			</div>
		{/if}
		{#if initials}
			{#await import('./FaviconAssist.svelte')}
				<p role="status">{tr('Opening icon editor…')}</p>
			{:then { default: Editor }}
				<Editor specs={tool.params} {params} />
			{:catch}
				<p role="alert">
					{tr('Could not open the editor. Open it once while online to use it offline.')}
				</p>
			{/await}
		{:else if reviewing}
			{#await import('#lib/studios/publishing/ScreenshotReview.svelte')}
				<p role="status">{tr('Opening private review…')}</p>
			{:then { default: Review }}
				<Review />
			{:catch}
				<p role="alert">
					{tr('Could not open review. Open it once while online to save it for offline use.')}
				</p>
			{/await}
		{:else if screen && run && (working || run.kept)}
			<screen.FileLine
				files={inputs}
				precious={run.precious}
				onclear={run.running ? undefined : clearAll}
			/>
		{:else if !files.length}
			<div class="start" {@attach holdFocus(() => count)}>
				{#if tool.textInput}
					<PasteText
						bind:value={task.pasted}
						placeholder={tr(tool.textInput.placeholder)}
						accept={tool.accepts}
						{onfiles}
					/>
				{:else}
					<DropZone
						variant="hero"
						step={1}
						accept={tool.accepts}
						multiple={tool.maxFiles !== 1}
						paste
						{onfiles}
						alternate={tool.sample ? sampleButton : undefined}
						title={reduce ? tr('Add the files to combine') : tr('Add your files')}
					/>
					<LoadFailed bind:error={sampleError} onretry={trySample} />
					{#if tool.camera}<CameraButton facing={tool.camera} {onfiles} />{/if}
				{/if}
			</div>
		{:else}
			<section class="card inputs" aria-label={tr('Input files')}>
				<header>
					<strong class="files-h" tabindex="-1" bind:this={count}>
						<span class="step-n" aria-hidden="true">1</span>
						{task.sample
							? tr('Sample')
							: tr(files.length === 1 ? '{count} file' : '{count} files', { count: files.length })} ·
						<bdi>{formatBytes(files.reduce((n, f) => n + f.blob.size, 0))}</bdi>
					</strong>
					<div class="row-actions">
						<Button size="sm" variant="ghost" icon="trash" onclick={clearAll}>
							{task.sample ? tr('Clear sample') : tr('Clear')}
						</Button>
					</div>
				</header>
				{#if reduce && files.length > 1}<p class="hint">
						<Icon name="grip-vertical" size={14} />
						{tr('Drag to set the order')}
					</p>{/if}
				<FileList
					{files}
					orderable={reduce}
					onremove={task.sample
						? undefined
						: (i) => {
								if (task.running) return;
								if (tool.privateWorkspace && files.length === 1) clearAll();
								else task.arrange(files.filter((_, j) => j !== i));
								// Not the next file's button: people would remove that one, too, without noticing.
								void (files.length ? keepFocus(() => count, { preventScroll: true }) : focusFile());
							}}
					onmove={move}
				/>
				{#if zipSelection}
					<p class="hint">{tr('Select all entries before adding another ZIP.')}</p>
				{:else if !task.sample && files.length < (tool.maxFiles ?? Infinity)}
					<DropZone
						variant="more"
						{onfiles}
						accept={tool.accepts}
						paste
						title={tr('Add more')}
						next={() => count}
					/>
				{/if}
				{#if tool.camera}
					<CameraButton
						facing={tool.camera}
						{onfiles}
						label={task.sample ? undefined : tr('Take another photo')}
					/>
				{/if}
			</section>
		{/if}

		{#if task.rejected.length}
			{@const { length } = task.rejected}
			<p class="warn" role="status">
				<Icon name="info" size={16} />
				{tr("{title} can't use {value}{value2}.", {
					title: tr(tool.title),
					value: task.rejected.slice(0, 3).join(', '),
					value2: length > 3 ? ' ' + tr('and {value} more', { value: length - 3 }) : ''
				})}
			</p>
		{/if}

		{#if ended}{@render work()}{/if}
		{#if task.problem}<p role="alert">{tr(task.problem)}</p>{/if}

		{#if !privateMode && !task.sample && !zipSelection && shelfCandidates.length && !working && !run?.kept}
			<details class="shelf-pick" {@attach holdFocus(() => count)}>
				<summary>
					<Icon name="layers" size={16} />
					{tr('Use files from your shelf ({count})', { count: shelfCandidates.length })}
				</summary>
				<ul>
					{#each shelfCandidates.slice(-12).reverse() as f (f.id)}
						<li>
							<button type="button" onclick={() => addTFiles([f])}>
								+ <bdi>{f.name}</bdi>
								<span class="mono muted"><bdi>{formatBytes(f.blob.size)}</bdi></span>
							</button>
						</li>
					{/each}
				</ul>
			</details>
		{/if}

		{#if Assist && inputs.length && (tool.ui !== 'pdf-region' || params.mode === 'area')}
			<!-- The work comes right below the file. What was marked here is still there afterwards. -->
			<div class="assist" class:away={working} inert={working}>
				<Assist
					files={inputs}
					{params}
					onparams={(p) => (task.params = p)}
					{tool}
					text={task.pastedFile ? task.pasted : undefined}
					{onfiles}
				/>
			</div>
		{/if}
	</div>

	{#if !privateMode}
		<RunPanel pinned={inputs.length > 0 && !settled && !canGoOn} {working}>
			<!-- They can't change anything about a run that has begun. -->
			<section class="card options" aria-label={tr('Options')} inert={working}>
				<h2><span class="step-n" aria-hidden="true">2</span>{tr('Options')}</h2>
				<ParamsForm
					specs={tool.params}
					quick={tool.quick}
					live={tool.privateWorkspace || tool.ui === 'split-plan'}
					bind:values={task.params}
					bind:more={task.more}
					idPrefix={tool.id.replace('.', '-')}
				/>
				{#if tool.ui !== 'pdf-region' || params.mode === 'area'}
					<LoadFailed bind:error={controlsError} onretry={loadControls} />
				{/if}
				{#if office && !controlsError}
					<OfficeCard size={office} look={officeLook}>
						{#if OfficeEngine}
							<OfficeEngine
								{tool}
								{params}
								recheck={task.runs}
								bind:look={officeLook}
								bind:runLabel={officeRunLabel}
								bind:busy={officeBusy}
							/>
						{:else}
							<p class="muted">{tr('Checking for the Office engine…')}</p>
						{/if}
					</OfficeCard>
				{/if}
			</section>
			{#snippet button(free: boolean)}
				{#if screen && run && working}
					<screen.StopButton {run} />
				{:else}
					<Button
						variant={settled || canGoOn ? 'secondary' : 'primary'}
						size="lg"
						full
						icon="play"
						busy={task.running}
						disabled={!canRun || !free}
						onclick={task.start}
					>
						{canGoOn ? tr('Start over') : (officeRunLabel ?? runLabel)}
					</Button>
				{/if}
				{#if !inputs.length}<p class="hint center">
						{tool.textInput
							? tr('Type some text or add a file to start')
							: tr('Add {value} to start', {
									value:
										tool.minFiles && tool.minFiles > 1
											? tr('{minFiles}+ files', { minFiles: tool.minFiles })
											: tr('a file')
								})}
					</p>{/if}
			{/snippet}
		</RunPanel>
	{/if}

	{#if run && !ended}
		<div class="col output">
			{#if run.status === 'done' && run.results.length}
				<!-- RecipeRunner imports this directly, so the offline shell already has it. -->
				{#await import('#lib/ui/Results.svelte') then { default: Results }}
					<Results
						step={3}
						outdated={!settled}
						sample={task.sample}
						example={task.example}
						target={task.target}
						results={run.results}
						inputs={task.given}
						inputBytes={run.inputBytes}
						outputBytes={run.outputBytes}
						warnings={Object.values(run.warnings)}
						milestone={run.milestone}
						publicPath={run.canRecommend && !task.rejected.length ? path : undefined}
						{tool}
						zipName={`${tool.id.split('.')[1]}-results.zip`}
						until={task.until}
						onsaved={() => (task.saved = true)}
						onsaverecipe={privateChoices ? undefined : saveAsRecipe}
					/>
				{:catch}
					<p role="alert">
						{tr('Could not open the results. Check your connection and run again.')}
					</p>
				{/await}
				{#if run.errors.length}
					<p class="warn">
						<Icon name="info" size={16} />
						{tr('{count} file(s) failed. The batch list below says why.', {
							count: run.errors.length
						})}
					</p>
				{/if}
			{/if}

			{@render work()}
		</div>
	{/if}
	<!-- Only what matters: every tick would drown out the rest. -->
	<p class="visually-hidden" aria-live="polite">
		{run?.said.map((text) => tr(text)).join('. ')}
	</p>
</div>

<style>
	/* Files, options, results: the same order on a phone, for a keyboard and for a screen reader. */
	.workspace:not(.reviewing) {
		display: flex;
		flex-direction: column;
		gap: var(--s-4);
	}
	@media (min-width: 960px) {
		.workspace:not(.reviewing) {
			display: grid;
			grid-template-columns: minmax(0, 1fr) 360px;
			grid-template-rows: auto 1fr;
			gap: var(--s-4) var(--s-5);
			align-items: start;
		}
		.output {
			grid-column: 1;
		}
	}
	.col {
		position: relative;
		display: grid;
		gap: var(--s-4);
		min-width: 0;
	}
	.start,
	.assist {
		display: contents;
	}
	/* Out of the way, but as wide as before, so that previews needn't be drawn again. */
	.assist.away {
		display: block;
		position: absolute;
		inset-inline: 0;
		block-size: 0;
		overflow: clip;
		visibility: hidden;
	}
	.inputs,
	.options {
		padding: var(--s-4);
		display: grid;
		gap: var(--s-3);
	}
	.inputs header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		font-size: var(--fs-14);
	}
	.options {
		gap: var(--s-4);
		transition: opacity 160ms var(--ease);
	}
	.options[inert] {
		opacity: 0.55;
	}
	.options h2,
	.files-h {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		font-size: var(--fs-16);
	}
	.hint {
		font-size: var(--fs-12);
		color: var(--muted);
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.center {
		justify-content: center;
	}
	.warn {
		display: flex;
		gap: 8px;
		align-items: center;
		font-size: var(--fs-14);
		color: var(--warning);
	}
	.shelf-pick {
		font-size: var(--fs-14);
	}
	.shelf-pick summary {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		cursor: pointer;
		color: var(--muted);
		min-height: 36px;
	}
	.shelf-pick ul {
		list-style: none;
		margin: 6px 0 0;
		padding: 0;
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.shelf-pick button {
		border: 1px solid var(--line);
		background: var(--tile);
		color: var(--text);
		border-radius: 999px;
		padding: 6px 12px;
		cursor: pointer;
		font-size: var(--fs-12);
	}
	.shelf-pick button:hover {
		border-color: var(--accent);
	}
	.codecs {
		display: flex;
		gap: var(--s-2);
		align-items: center;
		padding: var(--s-3);
		border-radius: var(--r-tile);
		background: var(--danger-soft);
		color: var(--text);
	}
</style>
