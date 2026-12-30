<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { ToolPath } from '#lib/i18n/tool-pages.js';
	import { onMount, untrack, type Component } from 'svelte';
	import { goto, type BeforeNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import {
		accepts,
		applySettings,
		combines,
		encodeRecipe,
		formatBytes,
		paramActive,
		readSettings,
		resolveParams,
		startParams,
		ToolRegistry,
		uiLabel,
		writeSettings,
		type Params,
		type TFile,
		type ToolMeta,
		type UiMessage
	} from '@tiffin/core';
	import { sizeTarget, type SizeTarget } from '@tiffin/tools/lib/byte-limits';
	import { focusFile, holdFocus, keepFocus } from '#lib/focus.js';
	import { loadError } from '#lib/offline.js';
	import { link } from '#lib/paths.js';
	import { loadEngine, RunState } from '#lib/engine/run.svelte.js';
	import { holdFiles } from '#lib/storage/held-files.js';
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

	interface Props {
		tool: ToolMeta;
		/** Settings of the page itself, such as the size it is for. */
		start?: Params;
		path: ToolPath;
		/** Of tools with the Office engine: how much it is. */
		office?: { download: number; disk: number };
	}
	let { tool, start: preset, path, office }: Props = $props();
	/** Running and saving a recipe need only this tool, not the whole catalogue. */
	const registry = $derived(new ToolRegistry([tool]));

	let files = $state<TFile[]>([]);
	let target = $state<SizeTarget>();
	let sample = $state(false);
	/** The sample was made here or in the tool before: neither it nor its result goes on the shelf or into the stats. */
	let example = $state(false);
	let preparing = $state(false);
	let sampleError = $state<UiMessage | null>(null);
	let sampling: AbortController | undefined;
	/** The settings a sample replaced, to put back when it is cleared. */
	let usual: Params | undefined;
	let reviewing = $state(false);
	let initials = $state(false);
	const privateMode = $derived(reviewing || initials);
	/** From the start, so the page is built with the same options that it then shows. */
	let params = $state<Params>(untrack(() => ({ ...startParams(tool.params), ...preset })));
	let run = $state.raw(new RunState());
	let revision = 0;
	let rejected = $state<string[]>([]);
	let pasted = $state('');
	const assist = untrack(() => (tool.ui ? assists[tool.ui] : undefined));
	/** Its controls bring a PDF engine along, so they come with the first file, or ahead of it where there's room. */
	const heavy = untrack(() => tool.ui === 'pdf-print-colours');
	let Assist = $state<Component<AssistProps> | null>(null);
	/** Office tools: the engine card (download, readiness, or why it can't run here). */
	let OfficeEngine = $state<typeof import('#lib/studios/OfficeEngine.svelte').default | null>(null);
	/** Why the tool's own controls (Assist or OfficeEngine) couldn't load. */
	let controlsError = $state<UiMessage | null>(null);
	let officeRunLabel = $state<string | null>(null);
	let officeBusy = $state(false);
	let officeLook = $state.raw(unchecked);
	let runs = $state(0);
	let ran = $state.raw<{ files: TFile[]; params: string }>();
	/** “More options” is open. */
	let more = $state(false);
	/** How many files there are. The keyboard goes there when the button that added them makes way for them. */
	let count = $state<HTMLElement>();
	/** What shows a run comes with the first file. RecipeRunner has it from the start, and so the offline shell too. */
	let screen = $state.raw<typeof import('#lib/run/screen.js')>();
	const loadScreen = async () => (screen ??= await import('#lib/run/screen.js'));

	const reduce = $derived(combines(tool, params));
	const zipSelection = $derived(tool.ui === 'zip-contents' && !!params.only);
	const privateChoices = $derived(
		zipSelection ||
			(tool.id === 'pdf.stamp' && !!(params.header || params.footer || params.date)) ||
			(tool.ui === 'pdf-region' && params.mode === 'area')
	);
	/** Typed or pasted text is the input until files are added. */
	const pastedFile = $derived.by((): TFile | null => {
		if (!tool.textInput || files.length || !pasted.trim()) return null;
		return {
			name: tool.textInput.name,
			type: 'text/plain',
			blob: new Blob([pasted], { type: 'text/plain' })
		};
	});
	const inputs = $derived(pastedFile ? [pastedFile] : files);
	const canRun = $derived(inputs.length >= (tool.minFiles ?? 1) && !run.running && !officeBusy);
	/** The result on screen is up to date, so Download is the main action until something changes. */
	const unchanged = $derived(ran?.files === inputs && ran.params === JSON.stringify(params));
	const settled = $derived(run.status === 'done' && run.results.length > 0 && unchanged);
	/** Long enough to show. */
	const working = $derived(run.running && run.shown && !!screen);
	/** It failed or was stopped. On phones, what to do now comes before the options, not after them. */
	const ended = $derived(run.status === 'error' || run.status === 'cancelled');
	/** The rest of it still fits what is set now. */
	const canGoOn = $derived(!run.running && !!run.kept && unchanged);
	const runLabel = $derived(
		inputs.length > 1 && !reduce
			? tr('{title} · {count} files', { title: tr(tool.title), count: inputs.length })
			: tr(tool.title)
	);

	$effect(() => holdFiles([...files, ...run.holds]));

	// Editing the text makes earlier results stale.
	$effect(() => {
		void pasted;
		untrack(() => {
			if (run.status !== 'idle' && !run.running) run.reset();
		});
	});

	let noCodecs = $state(false);

	// Discard stale previews and downloads on any change to the reviewed selection. What is kept of a run that didn't
	// finish isn't stale: it can still be saved, and goes only when it's cleared.
	$effect(() => {
		if (!tool.privateWorkspace) return;
		void params;
		void files;
		untrack(() => {
			if (run.status === 'idle' || (run.kept && !run.running)) return;
			run.reset();
			run = new RunState();
		});
	});

	/** Another language version of this page keeps the run. */
	const stays = ({ to }: BeforeNavigate) =>
		to?.route.id === page.route.id && to?.params?.slug === page.params.slug;

	onMount(() => {
		noCodecs = !!tool.needs?.includes('webcodecs') && typeof VideoDecoder === 'undefined';
		const transfer = ui.takeTemporary(tool.id);
		if (transfer.length) {
			sample = example = transfer[0]?.from === 'sample';
			addTFiles(transfer);
		} else if (!tool.privateWorkspace && ui.handoff.length) {
			const picked = shelf.get(ui.handoff);
			sample = picked.length === 1 && picked[0]?.from === 'sample';
			addTFiles(picked);
			ui.handoff = [];
		}
		if (!heavy) void loadControls();
		else void import('#lib/ahead.js').then(({ loadAhead }) => loadAhead(assist!)).catch(() => {});
		return () => {
			revision++;
			sampling?.abort();
			run.reset();
		};
	});

	const started = $derived(inputs.length > 0);
	$effect(() => {
		if (!started) return;
		if (heavy) void loadControls();
		void Promise.all([loadScreen(), loadEngine()]).catch(() => {});
	});

	// A link can bring settings, also while the tool is open. What was typed or marked by then stays.
	$effect(() => {
		const given = readSettings(tool, page.url.hash);
		if (!Object.keys(given).length) return;
		untrack(() => {
			params = applySettings(tool, params, given);
			more ||= tool.params.some((spec) => spec.advanced && spec.id in given);
		});
	});

	// From the page for one size to another's, the files stay and the size changes.
	let applied = untrack(() => preset);
	$effect(() => {
		if (preset === applied) return;
		applied = preset;
		if (preset) params = { ...untrack(() => params), ...preset };
	});

	/** For a link that opens the tool the way it is set now. */
	export function settings(): string {
		return writeSettings(tool, params);
	}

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
		if (run.running) return;
		sampling?.abort();
		const ok = list.filter((f) => accepts(tool.accepts, f.type));
		// The visitor's own files replace a sample. Next to it, they would count as part of it.
		if (sample && files.length && ok.length) empty();
		rejected = list.filter((f) => !accepts(tool.accepts, f.type)).map((f) => f.name);
		const max = tool.maxFiles ?? Infinity;
		files = [...files, ...ok].slice(0, max);
		sampleError = null;
		if (run.status !== 'idle') run.reset();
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
			sample = example = true;
			if (typeof tool.sample === 'object') {
				usual = params;
				params = { ...params, ...tool.sample };
			}
			addTFiles(made);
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
		files = next;
	}

	async function start() {
		target = sizeTarget(tool.id, resolveParams(tool.params, params));
		ran = { files: inputs, params: JSON.stringify(params) };
		void loadScreen().catch(() => {});
		await follow(run.start(steps(), inputs, options()));
	}

	/** The rest of a run that failed or was stopped. */
	async function goOn() {
		if (canGoOn) await follow(run.resume(steps(), inputs, options()));
	}

	const steps = () => [{ tool: tool.id, params }];
	/**
	 * A follow-up step (tool.then, e.g. "Combine into one PDF") runs another tool: let the run load the catalogue for it,
	 * on demand.
	 */
	const options = () => ({ ...(tool.then ? {} : { registry }), sample: example });

	async function follow(job: Promise<boolean>) {
		const ok = await job;
		if (run.running) return;
		runs++;
		if (!tool.privateWorkspace && !example && ok && run.results.length)
			shelf.add(run.results, tool.id);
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
			registry
		);
		void goto(link(`/recipes/new#${code}`));
	}

	function clearAll() {
		// Files that are still being read go too.
		revision++;
		empty();
		void focusFile();
	}

	function empty() {
		sampling?.abort();
		files = [];
		sample = example = false;
		if (usual) params = usual;
		usual = undefined;
		rejected = [];
		run.reset();
		if (tool.privateWorkspace) {
			params = startParams(tool.params);
			run = new RunState();
		}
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
	{#if screen}
		<screen.RunView
			{run}
			{inputs}
			steps={[tool.title]}
			ongoon={canGoOn ? goOn : undefined}
			onagain={start}
		/>
	{:else if run.error}
		<p role="alert">{tr(run.error)}</p>
	{/if}
{/snippet}

{#if screen}
	<screen.RunGuard {run} title={tr(tool.title)} {stays} />
{/if}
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
						disabled={run.running}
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
		{:else if screen && (working || run.kept)}
			<screen.FileLine
				files={inputs}
				precious={run.precious}
				onclear={run.running ? undefined : clearAll}
			/>
		{:else if !files.length}
			<div class="start" {@attach holdFocus(() => count)}>
				{#if tool.textInput}
					<PasteText
						bind:value={pasted}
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
						{sample
							? tr('Sample')
							: tr(files.length === 1 ? '{count} file' : '{count} files', { count: files.length })} ·
						{formatBytes(files.reduce((n, f) => n + f.blob.size, 0))}
					</strong>
					<div class="row-actions">
						<Button size="sm" variant="ghost" icon="trash" onclick={clearAll}>
							{sample ? tr('Clear sample') : tr('Clear')}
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
					onremove={sample
						? undefined
						: (i) => {
								if (run.running) return;
								if (tool.privateWorkspace && files.length === 1) clearAll();
								else files = files.filter((_, j) => j !== i);
								// Not the next file's button: people would remove that one, too, without noticing.
								void (files.length ? keepFocus(() => count, { preventScroll: true }) : focusFile());
							}}
					onmove={move}
				/>
				{#if zipSelection}
					<p class="hint">{tr('Select all entries before adding another ZIP.')}</p>
				{:else if !sample && files.length < (tool.maxFiles ?? Infinity)}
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
						label={sample ? undefined : tr('Take another photo')}
					/>
				{/if}
			</section>
		{/if}

		{#if rejected.length}
			<p class="warn" role="status">
				<Icon name="info" size={16} />
				{tr("{title} can't use {value}{value2}.", {
					title: tr(tool.title),
					value: rejected.slice(0, 3).join(', '),
					value2:
						rejected.length > 3 ? ' ' + tr('and {value} more', { value: rejected.length - 3 }) : ''
				})}
			</p>
		{/if}

		{#if ended}{@render work()}{/if}

		{#if !privateMode && !sample && !zipSelection && shelfCandidates.length && !working && !run.kept}
			<details class="shelf-pick" {@attach holdFocus(() => count)}>
				<summary>
					<Icon name="layers" size={16} />
					{tr('Use files from your shelf ({count})', { count: shelfCandidates.length })}
				</summary>
				<ul>
					{#each shelfCandidates.slice(-12).reverse() as f (f.id)}
						<li>
							<button type="button" onclick={() => addTFiles([f])}>
								+ {f.name} <span class="mono muted">{formatBytes(f.blob.size)}</span>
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
					onparams={(p) => (params = p)}
					{tool}
					text={pastedFile ? pasted : undefined}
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
					bind:values={params}
					bind:more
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
								recheck={runs}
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
				{#if screen && working}
					<screen.StopButton {run} />
				{:else}
					<Button
						variant={settled || canGoOn ? 'secondary' : 'primary'}
						size="lg"
						full
						icon="play"
						busy={run.running}
						disabled={!canRun || !free}
						onclick={start}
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

	{#if run.status !== 'idle' && !ended}
		<div class="col output">
			{#if run.status === 'done' && run.results.length}
				<!-- RecipeRunner imports this directly, so the offline shell already has it. -->
				{#await import('#lib/ui/Results.svelte') then { default: Results }}
					<Results
						step={3}
						outdated={!settled}
						{sample}
						{example}
						{target}
						results={run.results}
						{inputs}
						inputBytes={run.inputBytes}
						outputBytes={run.outputBytes}
						milestone={run.milestone}
						publicPath={run.canRecommend && !rejected.length ? path : undefined}
						{tool}
						zipName={`${tool.id.split('.')[1]}-results.zip`}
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
		{run.said.map((text) => tr(text)).join('. ')}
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
