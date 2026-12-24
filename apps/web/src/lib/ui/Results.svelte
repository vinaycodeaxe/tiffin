<script lang="ts">
	import { page } from '$app/state';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onMount, untrack, type Snippet } from 'svelte';
	import {
		extOf,
		formatBytes,
		formatDelta,
		uiLabel,
		type TFile,
		type ToolMeta
	} from '@tiffin/core';

	import { checkKB, kbReview, type SizeTarget } from '@tiffin/tools/lib/byte-limits';
	import {
		canSaveToFolder,
		canShare,
		download,
		downloadAll,
		isPreviewableImage,
		releaseMedia,
		saveToFolder,
		share
	} from '#lib/files.js';
	import { catalogue, type Catalogue } from '#lib/catalogue.js';
	import { SITE, type PublicTaskPath } from '#lib/site.js';
	import { prefs } from '#lib/stores/prefs.svelte.js';
	import { ui } from '#lib/stores/ui.svelte.js';
	import { toasts } from '#lib/stores/toasts.svelte.js';
	import Button from './Button.svelte';
	import CompareSlider from './CompareSlider.svelte';
	import FileThumb from './FileThumb.svelte';
	import Icon from './Icon.svelte';
	import InstallPrompt from './InstallPrompt.svelte';
	import MoreStudios from './MoreStudios.svelte';
	import PublicLink from './PublicLink.svelte';
	import SupportLink from './SupportLink.svelte';

	interface Props {
		results: TFile[];
		inputs: TFile[];
		inputBytes: number;
		outputBytes: number;
		publicPath?: PublicTaskPath;
		sample?: boolean;
		review?: Snippet;
		replaceSample?: Snippet;
		tool?: ToolMeta;
		target?: SizeTarget;
		zipName?: string;
		onsaverecipe?: () => void;
	}
	let {
		results,
		inputs,
		inputBytes,
		outputBytes,
		publicPath,
		sample = false,
		review,
		replaceSample,
		tool,
		target,
		zipName = 'tiffin-results.zip',
		onsaverecipe
	}: Props = $props();

	let panel: HTMLElement;
	const recipeSample = $derived(sample && !tool);
	const lifetime = untrack(() =>
		tool?.privateWorkspace || recipeSample ? new AbortController() : undefined
	);
	onMount(() => {
		if (sample) {
			panel.focus({ preventScroll: true });
			panel.scrollIntoView({ block: 'start', behavior: 'instant' });
		}
		return () => lifetime?.abort();
	});

	const verdicts = $derived(
		target && results.map((f) => checkKB(f.blob.size, target.min, target.max))
	);
	const warning = $derived(
		verdicts?.includes('fail')
			? uiLabel('Size target missed')
			: verdicts?.includes('review')
				? uiLabel('Review size manually')
				: ''
	);
	const shrink = $derived(!warning && outputBytes < inputBytes && results.length > 0);
	const compare = $derived(
		results.length === 1 &&
			inputs.length === 1 &&
			isPreviewableImage(results[0]!.type) &&
			isPreviewableImage(inputs[0]!.type)
			? { before: inputs[0]!, after: results[0]! }
			: null
	);
	const textPreview = $derived(
		results.length === 1 &&
			/^(text\/|application\/(json|yaml|x-subrip))/.test(results[0]!.type) &&
			results[0]!.blob.size < 400_000
			? results[0]!
			: null
	);
	const mediaPreview = $derived(
		results.length === 1 && /^(video|audio)\//.test(results[0]!.type) ? results[0]! : null
	);
	/** One picture made from several: nothing to compare it with, but it still needs a look. */
	const combined = $derived(
		results.length === 1 && inputs.length > 1 && isPreviewableImage(results[0]!.type)
			? results[0]!
			: null
	);
	let mediaUrl = $state<string | null>(null);
	let mediaEl: HTMLMediaElement | undefined = $state();
	$effect(() => {
		const f = mediaPreview ?? combined;
		if (!f) return;
		const u = URL.createObjectURL(f.blob);
		mediaUrl = u;
		return () => {
			releaseMedia(mediaEl, u);
			mediaUrl = null;
		};
	});
	let text = $state('');
	$effect(() => {
		const f = textPreview;
		if (!f) return;
		void f.blob.text().then((t) => (text = t));
	});

	// Next-step suggestions need the whole catalogue: loaded once there are results, not with the page.
	let cat = $state.raw<Catalogue | null>(null);
	$effect(() => {
		// A recipe demo must not become a normal, shelf-backed handoff.
		if (results.length && !cat && !recipeSample)
			void catalogue()
				.then((c) => (cat = c))
				.catch(() => {});
	});

	const nextTools = $derived(cat?.resultSuggestions(results, tool) ?? []);

	function continueWith(next: ToolMeta) {
		if (!cat) return;
		void ui.openWithFiles(cat.toolHref(next, page.params.lang), results, next, tool?.id);
	}

	async function copyText() {
		await navigator.clipboard.writeText(text);
		toasts.show({ kind: 'success', title: 'Copied to clipboard' });
	}

	function downloadZip() {
		downloadAll(results, zipName, lifetime?.signal).catch(() => {
			if (lifetime?.signal.aborted) return;
			toasts.show({
				kind: 'error',
				title: "Couldn't put the files in a ZIP",
				body: 'Try again, or download them one by one.',
				action: { label: 'Try again', run: downloadZip }
			});
		});
	}
</script>

{#if !recipeSample}<InstallPrompt />{/if}
<section
	class="results card"
	class:sample
	aria-label={tr('Results')}
	bind:this={panel}
	tabindex="-1"
>
	<header>
		<div>
			<p class="eyebrow">{tr('Result')}</p>
			<h2 class:miss={!!warning}>
				{#if warning}{tr(warning)}{:else}{tr(
						results.length === 1 ? '{count} file ready' : '{count} files ready',
						{ count: results.length }
					)}{/if}
			</h2>
		</div>
		<div class="sizes mono">
			<span>{formatBytes(inputBytes)}</span>
			<Icon name="arrow-right" size={14} />
			<span class:good={shrink}>{formatBytes(outputBytes)}</span>
			{#if shrink}<span class="delta">{formatDelta(inputBytes, outputBytes)}</span>{/if}
		</div>
	</header>

	{@render review?.()}

	{#if compare}
		<CompareSlider before={compare.before} after={compare.after} />
	{/if}

	{#if combined && mediaUrl}
		<img class="combined" src={mediaUrl} alt={tr('Result')} />
	{/if}

	{#if mediaPreview && mediaUrl}
		{#if mediaPreview.type.startsWith('video/')}
			<video
				bind:this={mediaEl}
				class="media-preview"
				src={mediaUrl}
				controls
				playsinline
				preload="metadata"
			>
				<track kind="captions" />
			</video>
		{:else}
			<audio bind:this={mediaEl} class="media-preview" src={mediaUrl} controls preload="metadata"
			></audio>
		{/if}
	{/if}

	{#if textPreview}
		<div class="text-preview">
			<pre>{text}</pre>
			<Button size="sm" icon="copy" onclick={copyText}>{tr('Copy text')}</Button>
		</div>
	{/if}

	<ul class="files">
		{#each results as f, i (i)}
			<li>
				<FileThumb file={f} size={40} />
				<span class="meta">
					<span class="name" title={f.name}>{f.name}</span>
					<span class="sub mono">{extOf(f.name).toUpperCase()} · {formatBytes(f.blob.size)}</span>
					{#if target && verdicts}
						{@const verdict = verdicts[i]}
						<span class="limit" class:miss={verdict !== 'pass'}>
							{tr('{size} bytes · {value}{max} KB — {value2}', {
								size: f.blob.size.toLocaleString(language.current),
								value: target.min ? `${target.min}–` : tr('Max') + ' ',
								max: target.max,
								value2:
									verdict === 'pass'
										? tr('Meets size limit')
										: verdict === 'review'
											? tr(kbReview)
											: f.blob.size < target.min * 1000
												? tr('Below minimum. Try a higher-resolution scan.')
												: tr('Still too large. Try a smaller source.')
							})}
						</span>
					{/if}
				</span>
				{#if !sample}
					<Button
						size="sm"
						icon="download"
						onclick={() => download(f, lifetime?.signal)}
						aria-label={tr('Download {name}', { name: f.name })}
					>
						{tr('Download')}
					</Button>
				{/if}
			</li>
		{/each}
	</ul>

	<div class="actions">
		{#if results.length > 1}
			<Button variant="primary" icon="download" onclick={downloadZip}>
				{tr('Download all (.zip)')}
			</Button>
		{:else if results.length === 1}
			<Button
				variant="primary"
				icon="download"
				onclick={() => download(results[0]!, lifetime?.signal)}
			>
				{tr('Download')}
			</Button>
		{/if}
		{@render replaceSample?.()}
		{#if canShare(results)}
			<Button icon="share-2" onclick={() => share(results)}>
				{results.length === 1 ? tr('Share file') : tr('Share files')}
			</Button>
		{/if}
		{#if results.length > 1 && canSaveToFolder()}
			<Button icon="folder-down" onclick={() => saveToFolder(results)}>
				{tr('Save to folder')}
			</Button>
		{/if}
		{#if onsaverecipe}
			<Button variant="ghost" icon="layers" onclick={onsaverecipe}>{tr('Save as recipe')}</Button>
		{/if}
	</div>

	{#if publicPath && results.length && !warning && !tool?.privateWorkspace && !prefs.calm}
		<div class="extras no-print">
			<div>
				<PublicLink path={publicPath} afterResult />
				<p>{tr('No files or settings included.')}</p>
			</div>
			{#if SITE.coffee}
				<div>
					<SupportLink afterResult />
					<p>{tr('An optional tip helps me fix bugs and keep Tiffin free.')}</p>
				</div>
			{/if}
		</div>
	{/if}

	{#if nextTools.length}
		<div class="next">
			<p class="eyebrow">{tr('Next step — no re-upload')}</p>
			<div class="chips">
				{#each nextTools as t (t.id)}
					<button type="button" class="next-chip" onclick={() => continueWith(t)}>
						<Icon name={t.icon} size={16} />
						{tr(t.title)}
					</button>
				{/each}
			</div>
		</div>
	{/if}
	{#if cat && results.length}
		<MoreStudios
			{cat}
			files={results}
			tools={cat.compatibleTools(results).filter((t) => !nextTools.includes(t))}
		/>
	{/if}
</section>

<style>
	.results {
		padding: var(--s-5);
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-4);
		animation: reveal 420ms var(--ease-spring) both;
	}
	.results.sample {
		animation: none;
	}
	@keyframes reveal {
		from {
			opacity: 0;
			transform: translateY(8px) scale(0.99);
		}
	}
	header {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: end;
		gap: 12px;
	}
	h2 {
		font-size: var(--fs-24);
	}
	.sizes {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: var(--fs-14);
		color: var(--muted);
	}
	.good {
		color: var(--text);
		font-weight: 600;
	}
	.delta {
		padding: 2px 8px;
		border-radius: 999px;
		background: var(--primary-soft);
		color: var(--accent);
		font-weight: 700;
	}
	.files {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 6px;
		max-height: 320px;
		overflow: auto;
	}
	.files li {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 8px 10px;
		border-radius: 12px;
		background: var(--tile);
		border: 1px solid var(--line);
	}
	.meta {
		flex: 1;
		min-width: 0;
		display: grid;
	}
	.name {
		font-weight: 550;
		font-size: var(--fs-14);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.sub {
		font-size: var(--fs-12);
		color: var(--muted);
	}
	.limit {
		font-size: var(--fs-14);
	}
	.miss {
		color: var(--warning);
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
	.extras {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr));
		gap: var(--s-3);
		padding-top: var(--s-3);
		border-top: 1px solid var(--line);
		color: var(--muted);
		font-size: var(--fs-14);
		overflow-wrap: anywhere;
	}
	.extras p {
		margin-top: var(--s-1);
		text-wrap: pretty;
	}
	.combined {
		justify-self: center;
		max-width: 100%;
		max-height: min(60vh, 520px);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
	}
	.text-preview {
		display: grid;
		gap: 8px;
		justify-items: start;
	}
	pre {
		width: 100%;
		max-height: 280px;
		overflow: auto;
		margin: 0;
		padding: 12px;
		border-radius: 12px;
		background: var(--tile);
		border: 1px solid var(--line);
		font-size: var(--fs-12);
		white-space: pre-wrap;
		word-break: break-word;
	}
	.next {
		display: grid;
		gap: 8px;
		padding-top: var(--s-3);
		border-top: 1px solid var(--line);
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.next-chip {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-height: 36px;
		padding: 0 12px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--tile);
		color: var(--text);
		font-size: var(--fs-14);
		font-weight: 550;
		cursor: pointer;
		transition:
			border-color var(--t-micro) var(--ease),
			transform var(--t-press) var(--ease);
	}
	.next-chip:hover {
		border-color: var(--accent);
	}
	.next-chip:active {
		transform: scale(0.97);
	}
	@media (pointer: coarse) {
		.next-chip {
			min-height: 44px;
		}
	}
	.media-preview {
		width: 100%;
		max-height: 50vh;
		border-radius: var(--r-tile);
	}
	video.media-preview {
		background: #000;
	}
</style>
