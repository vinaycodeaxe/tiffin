<script lang="ts">
	import { onMount, untrack, type Component } from 'svelte';
	import { goto } from '$app/navigation';
	import {
		accepts,
		encodeRecipe,
		formatBytes,
		paramActive,
		resolveParams,
		ToolRegistry,
		type Params,
		type TFile,
		type ToolMeta
	} from '@tiffin/core';
	import { sizeTarget, type SizeTarget } from '@tiffin/tools/lib/byte-limits';
	import { link } from '#lib/paths.js';
	import { RunState } from '#lib/engine/run.svelte.js';
	import { shelf, toTFile } from '#lib/stores/shelf.svelte.js';
	import { ui } from '#lib/stores/ui.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import FileList from '#lib/ui/FileList.svelte';
	import ParamsForm from '#lib/ui/ParamsForm.svelte';
	import WorkFeed from '#lib/ui/WorkFeed.svelte';
	import BatchQueue from '#lib/ui/BatchQueue.svelte';
	import Results from '#lib/ui/Results.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import TiffinBot from '#lib/ui/TiffinBot.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import InstallPrompt from '#lib/ui/InstallPrompt.svelte';
	import CameraButton from '#lib/ui/CameraButton.svelte';
	import PasteText from './PasteText.svelte';
	import type { AssistProps } from './assist';

	/** packBytes: size of the AI model packs the tool downloads on first use. */
	let { tool, packBytes = 0 }: { tool: ToolMeta; packBytes?: number } = $props();
	/** Running and saving a recipe need only this tool, not the whole catalogue. */
	const registry = $derived(new ToolRegistry([tool]));

	let files = $state<TFile[]>([]);
	let target = $state<SizeTarget>();
	let sample = $state(false);
	let reviewing = $state(false);
	let initials = $state(false);
	const privateMode = $derived(reviewing || initials);
	let params = $state<Params>({});
	let run = $state.raw(new RunState());
	let revision = 0;
	let rejected = $state<string[]>([]);
	let pasted = $state('');
	let Assist = $state<Component<AssistProps> | null>(null);
	/** Office tools: the engine card (download, readiness, or why it can't run here). */
	let OfficeCard = $state<typeof import('#lib/studios/OfficeEngine.svelte').default | null>(null);
	let officeRunLabel = $state<string | null>(null);
	let officeBusy = $state(false);
	let runs = $state(0);

	const reduce = $derived(tool.batch === 'reduce');
	const zipSelection = $derived(tool.ui === 'zip-contents' && !!params.only);
	const privateChoices = $derived(
		zipSelection ||
			(tool.id === 'pdf.stamp' && !!(params.header || params.footer || params.date)) ||
			(tool.ui === 'pdf-region' && params.mode === 'area')
	);
	const packSize = $derived(packBytes);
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
	const runLabel = $derived(
		inputs.length > 1 && !reduce ? `${tool.title} · ${inputs.length} files` : tool.title
	);

	// Editing the text makes earlier results stale.
	$effect(() => {
		void pasted;
		untrack(() => {
			if (run.status !== 'idle' && !run.running) run.reset();
		});
	});

	let noCodecs = $state(false);

	// Discard stale previews and downloads on any change to the reviewed selection.
	$effect(() => {
		if (!tool.privateWorkspace) return;
		void params;
		void files;
		untrack(() => {
			if (run.status !== 'idle') {
				run.reset();
				run = new RunState();
			}
		});
	});

	onMount(() => {
		noCodecs = !!tool.needs?.includes('webcodecs') && typeof VideoDecoder === 'undefined';
		params = resolveParams(tool.params, {});
		if (tool.privateWorkspace) {
			const transfer = ui.takeTemporary(tool.id);
			if (transfer.length) addTFiles(transfer);
		} else if (ui.handoff.length) {
			const picked = shelf.get(ui.handoff);
			sample = picked.length === 1 && picked[0]?.from === 'sample';
			addTFiles(picked);
			ui.handoff = [];
		}
		void loadAssist();
		if (tool.packs?.includes('office'))
			void import('#lib/studios/OfficeEngine.svelte').then((m) => (OfficeCard = m.default));
		return () => {
			revision++;
			if (tool.privateWorkspace) run.reset();
		};
	});

	async function loadAssist() {
		const map: Record<string, () => Promise<{ default: Component<AssistProps> }>> = {
			'pdf-pages': () => import('./PdfPagesAssist.svelte'),
			'pdf-redact': () => import('./PdfRedactAssist.svelte'),
			'image-exif': () => import('./ExifAssist.svelte'),
			text: () => import('./TextAssist.svelte'),
			barcode: () => import('./BarcodeAssist.svelte'),
			scrub: () => import('./ScrubAssist.svelte'),
			'pdf-crop': () => import('./PdfCropAssist.svelte'),
			'pdf-region': () => import('./PdfCropAssist.svelte'),
			'pdf-scan': () => import('./PdfScanAssist.svelte'),
			watermark: () => import('./WatermarkAssist.svelte'),
			'media-range': () => import('./MediaRangeAssist.svelte'),
			'image-crop': () => import('./CropAssist.svelte'),
			'image-areas': () => import('./AreasAssist.svelte'),
			'image-palette': () => import('./PaletteAssist.svelte'),
			'zip-contents': () => import('./ZipAssist.svelte'),
			'archive-tree': () => import('./ArchiveAssist.svelte')
		};
		const load = tool.ui ? map[tool.ui] : undefined;
		if (load) Assist = (await load()).default;
	}

	function addTFiles(list: TFile[]) {
		const ok = list.filter((f) => accepts(tool.accepts, f.type));
		rejected = list.filter((f) => !accepts(tool.accepts, f.type)).map((f) => f.name);
		const max = tool.maxFiles ?? Infinity;
		files = [...files, ...ok].slice(0, max);
		if (run.status !== 'idle' && !run.running) run.reset();
	}

	async function onfiles(list: File[]) {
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
		// A follow-up step (tool.then, e.g. "Combine into one PDF") runs another tool: let the run load the
		// catalogue for it, on demand.
		const ok = await run.start([{ tool: tool.id, params }], inputs, tool.then ? {} : { registry });
		runs++;
		if (!tool.privateWorkspace && ok && run.results.length) shelf.add(run.results, tool.id);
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
		revision++;
		files = [];
		sample = false;
		rejected = [];
		run.reset();
		if (tool.privateWorkspace) {
			params = resolveParams(tool.params, {});
			run = new RunState();
		}
	}

	const shelfCandidates = $derived(
		shelf.items.filter((f) => accepts(tool.accepts, f.type) && !files.includes(f))
	);
</script>

{#snippet runButton()}
	<Button
		variant="primary"
		size="lg"
		full
		icon={run.running ? undefined : 'play'}
		busy={run.running}
		disabled={!canRun}
		onclick={start}
	>
		{run.running ? 'Working…' : (officeRunLabel ?? runLabel)}
	</Button>
{/snippet}

<div class="workspace" class:reviewing={privateMode}>
	<div class="col main">
		{#if noCodecs}
			<p class="codecs" role="note">
				<Icon name="triangle-exclamation-point" size={16} /> This browser can’t process video on the device.
				Use a recent Chrome, Edge or Safari (17 or later).
			</p>
		{/if}
		{#if tool.ui === 'image-areas' && !files.length}
			<div class="card inputs">
				{#if reviewing}
					<Button icon="trash" onclick={() => (reviewing = false)}>
						Clear & return to batch tools
					</Button>
				{:else}
					<p>
						For a single screenshot, start here before adding files. The batch tool below uses your
						shelf.
					</p>
					<Button
						icon="shield"
						disabled={run.running}
						onclick={() => {
							clearAll();
							reviewing = true;
						}}
					>
						Private screenshot review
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
					{initials ? 'Clear & return to logos' : 'Use initials or emoji'}
				</Button>
			</div>
		{/if}
		{#if initials}
			{#await import('./FaviconAssist.svelte')}
				<p role="status">Opening icon editor…</p>
			{:then { default: Editor }}
				<Editor specs={tool.params} {params} />
			{:catch}
				<p role="alert">Could not open the editor. Open it once while online to use it offline.</p>
			{/await}
		{:else if reviewing}
			{#await import('#lib/studios/publishing/ScreenshotReview.svelte')}
				<p role="status">Opening private review…</p>
			{:then { default: Review }}
				<Review />
			{:catch}
				<p role="alert">
					Could not open review. Open it once while online to save it for offline use.
				</p>
			{/await}
		{:else if !files.length && tool.textInput}
			<PasteText
				bind:value={pasted}
				placeholder={tool.textInput.placeholder}
				accept={tool.accepts}
				{onfiles}
			/>
		{:else if !files.length}
			<DropZone
				variant="hero"
				accept={tool.accepts}
				multiple={tool.maxFiles !== 1}
				paste
				{onfiles}
				title={reduce ? 'Drop the files to combine' : 'Drop your files'}
				hint={tool.privateWorkspace
					? 'Temporary · no automatic shelf saves'
					: 'They stay on this device · paste with ⌘V'}
			/>
			{#if tool.camera}<CameraButton facing={tool.camera} {onfiles} />{/if}
		{:else}
			<section class="card inputs" aria-label="Input files">
				<header>
					<strong>
						{sample ? 'Sample' : `${files.length} file${files.length === 1 ? '' : 's'}`} · {formatBytes(
							files.reduce((n, f) => n + f.blob.size, 0)
						)}
					</strong>
					<div class="row-actions">
						<Button size="sm" variant="ghost" icon="trash" onclick={clearAll}>
							{sample ? 'Clear sample' : 'Clear'}
						</Button>
					</div>
				</header>
				{#if reduce && files.length > 1}<p class="hint">
						<Icon name="grip-vertical" size={14} /> Drag to set the order
					</p>{/if}
				<FileList
					{files}
					orderable={reduce}
					onremove={sample
						? undefined
						: (i) => {
								if (tool.privateWorkspace && files.length === 1) clearAll();
								else files = files.filter((_, j) => j !== i);
							}}
					onmove={move}
				/>
				{#if sample && !runs}
					{@render runButton()}
				{:else if zipSelection}
					<p class="hint">Select all entries before adding another ZIP.</p>
				{:else if !sample}
					<DropZone {onfiles} accept={tool.accepts} title="Add more" hint="Drop or choose" />
				{/if}
				{#if tool.camera}
					<CameraButton facing={tool.camera} {onfiles} label="Take another photo" />
				{/if}
			</section>
		{/if}

		{#if rejected.length}
			<p class="warn" role="status">
				<Icon name="info" size={16} />
				{tool.title} can't use {rejected.slice(0, 3).join(', ')}{rejected.length > 3
					? ` and ${rejected.length - 3} more`
					: ''}.
			</p>
		{/if}

		{#if !privateMode && !sample && !zipSelection && shelfCandidates.length && !run.running}
			<details class="shelf-pick">
				<summary>
					<Icon name="layers" size={16} /> Use files from your shelf ({shelfCandidates.length})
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
			<Assist
				files={inputs}
				{params}
				onparams={(p) => (params = p)}
				{tool}
				text={pastedFile ? pasted : undefined}
				{onfiles}
			/>
		{/if}

		{#if run.status !== 'idle'}
			<WorkFeed {run} />
			{#if run.items.length > 1 && !reduce}
				<BatchQueue items={run.items} steps={[tool.title]} />
			{/if}
		{/if}

		{#if run.status === 'error'}
			<section class="card oops" role="alert">
				<TiffinBot mood="oops" size={72} />
				<div>
					<strong>That didn't work</strong>
					<p>{run.error}</p>
					<Button size="sm" icon="refresh-cw" onclick={start}>Try again</Button>
				</div>
			</section>
		{/if}

		{#if run.status === 'done' && run.results.length}
			<InstallPrompt />
			<Results
				{sample}
				{target}
				results={run.results}
				{inputs}
				inputBytes={run.inputBytes}
				outputBytes={run.outputBytes}
				complete={!run.errors.length && !rejected.length && run.metSizeTargets}
				{tool}
				zipName={`${tool.id.split('.')[1]}-results.zip`}
				onsaverecipe={privateChoices ? undefined : saveAsRecipe}
			/>
			{#if run.errors.length}
				<p class="warn">
					<Icon name="info" size={16} />
					{run.errors.length} file(s) failed — see the batch list above.
				</p>
			{/if}
		{/if}
	</div>

	{#if !privateMode}
		<aside class="col side">
			<section class="card options" aria-label="Options">
				<h2 class="eyebrow">Options</h2>
				<ParamsForm
					specs={tool.params}
					live={tool.privateWorkspace}
					bind:values={params}
					idPrefix={tool.id.replace('.', '-')}
				/>
				{#if OfficeCard}
					<OfficeCard
						{tool}
						{params}
						recheck={runs}
						bind:runLabel={officeRunLabel}
						bind:busy={officeBusy}
					/>
				{:else if tool.packs?.length && !tool.packs.includes('office')}
					<p class="pack">
						<Icon name="cpu" size={16} /> Runs an AI model on your device. {packSize
							? `First use downloads ${formatBytes(packSize)} once — then it works offline.`
							: ''}
					</p>
				{/if}
				{#if !sample || runs}{@render runButton()}{/if}
				{#if !inputs.length}<p class="hint center">
						{tool.textInput
							? 'Type some text or add a file to start'
							: `Add ${tool.minFiles && tool.minFiles > 1 ? `${tool.minFiles}+ files` : 'a file'} to start`}
					</p>{/if}
				<div class="assure">
					<Chip tone="local" icon="shield">No upload</Chip>
					{#if tool.offlineReady}<Chip icon="wifi-off">Works offline</Chip>{/if}
					<Chip icon="zap">No limits</Chip>
				</div>
			</section>
		</aside>
	{/if}
</div>

<style>
	.workspace:not(.reviewing) {
		display: grid;
		gap: var(--s-5);
		align-items: start;
	}
	@media (min-width: 960px) {
		.workspace {
			grid-template-columns: minmax(0, 1fr) 360px;
		}
		.side {
			position: sticky;
			top: calc(var(--header-h) + 16px);
		}
	}
	.col {
		display: grid;
		gap: var(--s-4);
		min-width: 0;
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
	.pack {
		display: flex;
		gap: 8px;
		align-items: flex-start;
		font-size: var(--fs-12);
		color: var(--local);
		padding: 10px 12px;
		border-radius: 12px;
		background: var(--local-soft);
	}
	.pack :global(svg) {
		flex: none;
		margin-top: 1px;
	}
	.assure {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		justify-content: center;
	}
	.oops {
		display: flex;
		gap: var(--s-4);
		align-items: center;
		padding: var(--s-4);
		border-color: color-mix(in srgb, var(--danger) 35%, var(--line));
	}
	.oops p {
		color: var(--muted);
		font-size: var(--fs-14);
		margin: 4px 0 10px;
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
