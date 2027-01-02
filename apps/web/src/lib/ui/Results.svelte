<script lang="ts">
	import { page } from '$app/state';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onMount, type Snippet } from 'svelte';
	import {
		extOf,
		formatBytes,
		formatDelta,
		isPreviewableImage,
		kindOf,
		uiLabel,
		type TFile,
		type ToolMeta,
		type UiMessage
	} from '@tiffin/core';

	import { checkSize, kbReview, type SizeTarget } from '@tiffin/tools/lib/byte-limits';
	import {
		canSaveToFolder,
		canShare,
		download,
		downloadAll,
		releaseMedia,
		saveToFolder,
		share
	} from '#lib/files.js';
	import { catalogue, type Catalogue } from '#lib/catalogue.js';
	import { cameBack } from '#lib/focus.js';
	import { SITE, type PublicTaskPath } from '#lib/site.js';
	import { prefs } from '#lib/stores/prefs.svelte.js';
	import { ui } from '#lib/stores/ui.svelte.js';
	import { toasts } from '#lib/stores/toasts.svelte.js';
	import Button from './Button.svelte';
	import { comparable } from './comparable.js';
	import CompareSlider from './CompareSlider.svelte';
	import FileThumb from './FileThumb.svelte';
	import Icon from './Icon.svelte';
	import InstallPrompt from './InstallPrompt.svelte';
	import PublicLink from './PublicLink.svelte';
	import SupportLink from './SupportLink.svelte';

	interface Props {
		results: TFile[];
		/** What the run got. The list on the page can have changed since. */
		inputs: TFile[];
		inputBytes: number;
		outputBytes: number;
		/** What nobody should miss. */
		warnings?: UiMessage[];
		/** What this was the first time for. */
		milestone?: string;
		publicPath?: PublicTaskPath;
		sample?: boolean;
		/** Made from a sample that stays off the shelf and out of the stats, so what comes of it does too. */
		example?: boolean;
		/** Its number, where downloading is one of the page's steps. */
		step?: number;
		review?: Snippet;
		replaceSample?: Snippet;
		tool?: ToolMeta;
		target?: SizeTarget;
		zipName?: string;
		/** Something changed since, so running again is the main action. */
		outdated?: boolean;
		onsaverecipe?: () => void;
		/** Links to these files are released with it. */
		until?: AbortSignal;
		/** All of them have been saved. */
		onsaved?: () => void;
	}
	let {
		results,
		inputs,
		inputBytes,
		outputBytes,
		warnings = [],
		milestone,
		publicPath,
		sample = false,
		example = false,
		step,
		review,
		replaceSample,
		tool,
		target,
		zipName = 'tiffin-results.zip',
		outdated = false,
		onsaverecipe,
		until,
		onsaved
	}: Props = $props();

	let panel: HTMLElement;
	const given = $derived(inputs.map((f) => f.type));
	/** The one file that all of this was made from, for a next step that needs it too. */
	const original = $derived.by((): TFile | undefined => {
		if (inputs.length === 1 && !sample && !example) return inputs[0];
	});
	const recipeSample = $derived(sample && !tool);
	const back = cameBack();
	onMount(() => {
		if (back) return;
		if (sample) panel.focus({ preventScroll: true });
		// The main button is always in view, so this can start far down. Nobody is taken from a field they're filling in.
		const { top } = panel.getBoundingClientRect();
		const cramped = top < 0 || innerHeight - top < 500;
		if (sample || (cramped && !document.activeElement?.matches('input, select, textarea')))
			panel.scrollIntoView({ block: 'start', behavior: 'instant' });
	});

	const verdicts = $derived(target && results.map((f) => checkSize(f.blob.size, target)));
	const warning = $derived(
		verdicts?.includes('fail')
			? uiLabel('Size target missed')
			: verdicts?.includes('review')
				? uiLabel('Review size manually')
				: ''
	);
	const sized = $derived(
		comparable(
			given,
			results.map((f) => f.type)
		)
	);
	const shrink = $derived(sized && !warning && outputBytes < inputBytes && results.length > 0);
	const compare = $derived(
		results.length === 1 &&
			inputs.length === 1 &&
			isPreviewableImage(results[0]!.type) &&
			isPreviewableImage(inputs[0]!.type)
			? { before: inputs[0]!, after: results[0]! }
			: null
	);
	const isText = (f: TFile) => /^(text\/|application\/(json|yaml|x-subrip))/.test(f.type);
	/** What people came for can be the words themselves. A transcript comes with its subtitles in a second file. */
	const textPreview = $derived.by(() => {
		const [first] = results;
		const few = results.length === 1 || (given.length === 1 && results.length <= 3);
		return first && few && results.every(isText) && first.blob.size < 400_000 ? first : null;
	});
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
	/** Its columns and brackets stay in place. Words run the way that their first letter does. */
	const isData = $derived(!!textPreview && kindOf(textPreview.type) === 'data');
	/** It's in letters that Geist Mono doesn't have, such as Urdu ones, and the system's typewriter ones are hard to read. */
	const script = $derived(
		!isData && /^\P{L}*[^\P{L}\p{sc=Latin}\p{sc=Greek}\p{sc=Cyrillic}]/u.test(text)
	);

	// Next-step suggestions need the whole catalogue: loaded once there are results, not with the page.
	let cat = $state.raw<Catalogue | null>(null);
	$effect(() => {
		// A recipe demo must not become a normal, shelf-backed handoff.
		if (results.length && !cat && !recipeSample)
			void catalogue()
				.then((c) => (cat = c))
				.catch(() => {});
	});

	const suggested = $derived.by(() => {
		const list = (cat?.resultSuggestions(results, tool, original) ?? []).filter(
			// Other studios put what they make on the shelf.
			(t) => !example || t.temporary || t.kind === 'transform'
		);
		// The one that helps with a minimum comes first.
		const small = target && results.some((f) => f.blob.size < target.min * 1024);
		const larger = small && cat?.registry.require('image.increase');
		return larger && larger.id !== tool?.id ? [...new Set([larger, ...list])] : list;
	});
	const nextTools = $derived(suggested.slice(0, 3));
	/** The rest of the tools that take these files, studios included, for whoever opens More. */
	const otherTools = $derived([
		...suggested.slice(3),
		...(cat?.compatibleTools(results) ?? []).filter((t) => t.temporary && !suggested.includes(t))
	]);
	const recommend = $derived(
		!!publicPath && results.length > 0 && !warning && !tool?.privateWorkspace && !prefs.calm
	);

	function continueWith(next: ToolMeta) {
		if (!cat) return;
		const from = example ? 'sample' : tool;
		const files = cat.handover(next, results, tool, original) ?? results;
		void ui.openWithFiles(cat.toolHref(next, page.params.lang), files, next, from);
	}

	async function copyText() {
		await navigator.clipboard.writeText(text);
		toasts.show({ kind: 'success', title: 'Copied to clipboard' });
	}

	const safe: TFile[] = [];
	function saved(...files: TFile[]) {
		safe.push(...files);
		if (results.every((file) => safe.includes(file))) onsaved?.();
	}

	function save(file: TFile) {
		download(file, until);
		saved(file);
	}

	function downloadZip() {
		downloadAll(results, zipName, until).then(
			() => saved(...results),
			() => {
				if (until?.aborted) return;
				toasts.show({
					kind: 'error',
					title: "Couldn't put the files in a ZIP",
					body: 'Try again, or download them one by one.',
					action: { label: 'Try again', run: downloadZip }
				});
			}
		);
	}

	async function pass(how: (files: TFile[]) => Promise<boolean>) {
		if (await how(results)) saved(...results);
	}
</script>

<section
	class="results card"
	class:sample
	class:back
	aria-label={tr('Results')}
	bind:this={panel}
	tabindex="-1"
	data-task
>
	<header>
		<h2 class:miss={!!warning}>
			{#if step}<span class="step-n" aria-hidden="true">{step}</span>{/if}
			{#if warning}{tr(warning)}{:else}{tr(
					results.length === 1 ? '{count} file ready' : '{count} files ready',
					{ count: results.length }
				)}{/if}
		</h2>
		<p class="sizes">
			{#if sized}
				<span><bdi>{formatBytes(inputBytes)}</bdi></span>
				<Icon name="arrow-right" size={14} />
			{/if}
			<span class:good={shrink}><bdi>{formatBytes(outputBytes)}</bdi></span>
			{#if shrink}<span class="delta" dir="ltr">{formatDelta(inputBytes, outputBytes)}</span>{/if}
		</p>
	</header>

	<!-- First after the heading for keyboards and screen readers. Phones keep it above the tab bar. -->
	<div class="get">
		{#if results.length > 1}
			<Button
				variant={outdated ? 'secondary' : 'primary'}
				size="lg"
				full
				icon="download"
				onclick={downloadZip}
			>
				{tr('Download all (.zip)')}
			</Button>
		{:else if results.length === 1}
			<Button
				variant={outdated ? 'secondary' : 'primary'}
				size="lg"
				full
				icon="download"
				onclick={() => save(results[0]!)}
			>
				{tr('Download')}
			</Button>
		{/if}
	</div>

	<!-- Phones show this before the button. -->
	{#each warnings as text, i (i)}
		<p class="warning"><Icon name="info" size={16} /> {tr(text)}</p>
	{/each}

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
		<div class="text-preview" class:several={results.length > 1}>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex (it scrolls) -->
			<pre
				class:script
				role="region"
				aria-label={textPreview.name}
				dir={isData ? 'ltr' : 'auto'}
				tabindex="0">{text}</pre>
			<Button size="sm" icon="copy" onclick={copyText}>{tr('Copy text')}</Button>
		</div>
	{/if}

	<ul class="files">
		{#each results as f, i (i)}
			<li>
				<FileThumb file={f} size={40} />
				<span class="meta">
					<span class="name" title={f.name}><bdi>{f.name}</bdi></span>
					<span class="sub">{extOf(f.name).toUpperCase()} · {formatBytes(f.blob.size)}</span>
				</span>
				{#if f.note}<span class="limit">{tr(f.note)}</span>{/if}
				{#if target && verdicts}
					{@const verdict = verdicts[i]}
					{@const values = {
						size: f.blob.size.toLocaleString(language.intl),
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
					}}
					<span class="limit" class:miss={verdict !== 'pass'}>
						{target.unit === 'MB'
							? tr('{size} bytes · {value}{max} MB — {value2}', values)
							: tr('{size} bytes · {value}{max} KB — {value2}', values)}
					</span>
				{/if}
				<!-- With one file, the main button downloads it. -->
				{#if results.length > 1 && !sample}
					<Button
						size="sm"
						icon="download"
						onclick={() => save(f)}
						aria-label={tr('Download {name}', { name: f.name })}
					>
						<span class="word">{tr('Download')}</span>
					</Button>
				{/if}
			</li>
		{/each}
	</ul>

	<!-- In here from the start: this is the moment people have waited for, so nothing lies over it or moves it. -->
	{#if milestone}
		<div class="milestone after">
			<Icon name="sparkles" size={18} />
			<p>
				{tr(milestone)}
				<span>{tr('Counted only in this browser.')}</span>
			</p>
		</div>
	{/if}

	{#if replaceSample}<div class="after">{@render replaceSample()}</div>{/if}

	{#if nextTools.length}
		<div class="next after">
			<h3>{tr('Next step')}</h3>
			<div class="chips">
				{#each nextTools as t (t.id)}
					<button
						type="button"
						class="next-chip"
						data-cat={t.category}
						onclick={() => continueWith(t)}
					>
						<Icon name={t.icon} size={16} />
						{tr(t.title)}
					</button>
				{/each}
			</div>
		</div>
	{/if}

	{#if recommend && SITE.coffee}
		<div class="tip after no-print">
			<SupportLink afterResult />
			<p>{tr('An optional tip helps me fix bugs and keep Tiffin free.')}</p>
		</div>
	{/if}

	{#if canShare(results) || (results.length > 1 && canSaveToFolder()) || onsaverecipe || recommend || otherTools.length}
		<details class="after no-print">
			<summary>{tr('More')}<Icon name="chevron-down" size={16} /></summary>
			<div class="more">
				{#if canShare(results)}
					<Button size="sm" icon="share-2" onclick={() => pass(share)}>
						{results.length === 1 ? tr('Share file') : tr('Share files')}
					</Button>
				{/if}
				{#if results.length > 1 && canSaveToFolder()}
					<Button size="sm" icon="folder-down" onclick={() => pass(saveToFolder)}>
						{tr('Save to folder')}
					</Button>
				{/if}
				{#if onsaverecipe}
					<Button size="sm" icon="layers" onclick={onsaverecipe}>{tr('Save as recipe')}</Button>
				{/if}
				{#if recommend && publicPath}
					<PublicLink path={publicPath} afterResult />
					<p>{tr('No files or settings included.')}</p>
				{/if}
			</div>
			{#if otherTools.length}
				<h3>{tr('More tools for these files')}</h3>
				<div class="more">
					{#each otherTools as t (t.id)}
						<Button size="sm" icon={t.icon} onclick={() => continueWith(t)}>{tr(t.title)}</Button>
					{/each}
				</div>
			{/if}
		</details>
	{/if}
</section>
{#if !recipeSample}<InstallPrompt />{/if}

<style>
	.results {
		padding: var(--s-5);
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		gap: var(--s-4);
		animation: reveal 420ms var(--ease-spring) both;
		/* It's brought into view while it still starts a little lower. */
		scroll-margin-block-start: 8px;
	}
	.results > :global(*) {
		grid-column: 1 / -1;
	}
	.results:is(.sample, .back) {
		animation: none;
	}
	@keyframes reveal {
		from {
			opacity: 0;
			transform: translateY(8px) scale(0.99);
		}
	}
	.results > header {
		grid-column: 1;
	}
	h2 {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		font-size: var(--fs-24);
	}
	h3 {
		font-size: var(--fs-14);
	}
	.sizes {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 2px 8px;
		margin-block-start: 6px;
		font-size: var(--fs-14);
		font-variant-numeric: tabular-nums;
		color: var(--muted);
	}
	:global([dir='rtl']) .sizes > :global(svg) {
		scale: -1 1;
	}
	.good {
		color: var(--text);
		font-weight: 600;
	}
	.delta {
		padding: 1px 9px;
		border-radius: 999px;
		background: var(--primary-soft);
		color: var(--accent);
		font-weight: 700;
	}
	.results > .get {
		grid-column: 2;
		align-self: center;
		min-inline-size: 200px;
	}
	.warning {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		color: var(--warning);
		font-size: var(--fs-14);
		line-height: var(--lines, 1.4);
	}
	.warning > :global(svg) {
		flex: none;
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
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		align-items: center;
		gap: 2px 10px;
		padding: 8px 10px;
		border-radius: 12px;
		background: var(--tile);
		border: 1px solid var(--line);
	}
	.files li > :global(.btn) {
		grid-area: 1 / 3;
	}
	.meta {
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
	/* The whole width of the row: beside Download there isn't room for it on a phone. */
	.limit {
		grid-column: 2 / -1;
		font-size: var(--fs-14);
	}
	.miss {
		color: var(--warning);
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
	pre.script {
		font-family: var(--font-ui);
		font-size: var(--fs-14);
	}
	.several pre {
		max-height: 240px;
	}
	.media-preview {
		width: 100%;
		max-height: 50vh;
		border-radius: var(--r-tile);
	}
	video.media-preview {
		background: #000;
	}
	.milestone,
	.milestone p {
		display: flex;
		column-gap: var(--s-2);
		font-size: var(--fs-14);
		line-height: var(--lines, 1.4);
	}
	.milestone p {
		flex-wrap: wrap;
	}
	.milestone span {
		color: var(--muted);
	}
	/* Beside the first line, however high that is. */
	.milestone > :global(svg) {
		flex: none;
		margin-block-start: calc((var(--lines, 1.4) * var(--fs-14) - 18px) / 2);
		color: var(--accent);
	}
	.next {
		display: grid;
		gap: var(--s-2);
		padding-block-start: var(--s-4);
		border-block-start: 1px solid var(--line);
	}
	.chips,
	.more {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-2);
	}
	.next-chip {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		min-height: 38px;
		padding: 4px 14px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--tile);
		color: var(--text);
		font-size: var(--fs-14);
		font-weight: 550;
		line-height: var(--lines, 1.25);
		text-align: start;
		cursor: pointer;
		transition:
			border-color var(--t-micro) var(--ease),
			transform var(--t-press) var(--ease);
	}
	.next-chip > :global(svg) {
		flex: none;
		color: var(--cat);
	}
	.next-chip:hover {
		border-color: var(--cat);
	}
	.next-chip:active {
		transform: scale(0.97);
	}
	.tip {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-2) var(--s-3);
		color: var(--muted);
		font-size: var(--fs-14);
	}
	summary {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-block-size: 36px;
		margin-inline-start: -10px;
		padding-inline: 10px;
		border-radius: var(--r-btn);
		color: var(--muted);
		font-size: var(--fs-14);
		font-weight: 600;
		cursor: pointer;
	}
	summary:hover {
		background: var(--tile);
		color: var(--text);
	}
	summary::-webkit-details-marker {
		display: none;
	}
	details[open] summary > :global(svg) {
		rotate: 180deg;
	}
	.more {
		margin-block-start: var(--s-2);
	}
	.more p {
		color: var(--muted);
		font-size: var(--fs-14);
	}
	.more :global(.btn) {
		white-space: normal;
		line-height: var(--lines, 1.25);
	}
	details h3 {
		margin-block-start: var(--s-4);
	}
	@media (pointer: coarse) {
		.next-chip,
		summary {
			min-height: 44px;
		}
	}
	/* The file's name needs the room more. The main button below says the word. */
	@media (width < 380px) {
		.word {
			display: none;
		}
	}
	@media (width < 600px) {
		.results {
			padding: var(--s-4);
			gap: var(--s-3);
		}
		h2 {
			font-size: var(--fs-20);
		}
		.results > header,
		.limit {
			grid-column: 1 / -1;
		}
		/* Drawn after the preview, stuck above the tab bar while any of the result is on screen. */
		.results > .get {
			position: sticky;
			z-index: 5;
			bottom: calc(57px + env(safe-area-inset-bottom));
			grid-column: 1 / -1;
			order: 1;
			margin: -4px calc(-1 * var(--s-4));
			padding: var(--s-2) var(--s-4);
			background: linear-gradient(transparent, var(--surface) 10px);
		}
		.after {
			order: 2;
		}
	}
</style>
