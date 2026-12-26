<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import {
		formatBytes,
		phrase,
		renameFile,
		ToolError,
		uiLabel,
		type TFile,
		type ToolMeta,
		type UiMessage
	} from '@tiffin/core';

	import {
		fitsBugReport,
		outputSize,
		videoLimits,
		type ClipInfo,
		type VideoEdit
	} from '@tiffin/tools/lib/video-edit';
	import { getDevice } from '#lib/engine/executor.js';
	import { runWatched } from '#lib/engine/watched.js';
	import { fileError, releaseMedia } from '#lib/files.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import { studioDownloads } from './downloads';
	import { picked } from './file-selection';
	import Workspace from './publishing/Workspace.svelte';
	import VideoEditor from './VideoEditor.svelte';

	let {
		tool,
		mode,
		takeFiles
	}: {
		tool: ToolMeta;
		mode: VideoEdit['mode'];
		takeFiles: () => TFile[];
	} = $props();
	const limits = videoLimits(getDevice());
	const downloads = studioDownloads();
	type Work =
		| { action: 'demo' }
		| { action: 'inspect'; file: TFile }
		| { action: 'export' | 'compress'; file: TFile; edit: VideoEdit };
	let source = $state.raw<{ file: TFile; info: ClipInfo; demo: boolean }>();
	let report = $state(false);
	let job = $state.raw<AbortController>();
	let progress = $state(0);
	let status = $state<UiMessage>('');
	let error = $state<UiMessage>('');
	let result = $state.raw<{
		file: TFile;
		url: string;
		width: number;
		height: number;
		duration: number;
		edit: VideoEdit;
		compressed: boolean;
	}>();
	let review = $state<HTMLVideoElement>();
	let ready = $state(false);
	let watching = false;
	let watched = $state(false);
	let reviewed = $state(false);
	const canConfirm = $derived(ready && (!report || watched));
	const confirmed = $derived(canConfirm && (mode !== 'redact' || reviewed));
	const needsCompression = $derived(report && !!result && !fitsBugReport(result.file.blob.size));
	let timeout: ReturnType<typeof setTimeout> | undefined;

	onMount(() => {
		const files = takeFiles();
		if (files.length) void open(files);
		return clear;
	});

	// The editor collapses on export. Bring the controls into view even on browsers
	// which wait for the user to press Play before decoding the first frame.
	$effect(() => {
		if (!review) return;
		review.focus({ preventScroll: true });
		review.scrollIntoView({ block: 'start', behavior: 'instant' });
	});

	function discard() {
		clearTimeout(timeout);
		downloads.reset();
		releaseMedia(review, result?.url);
		result = undefined;
		reviewed = watched = watching = ready = false;
		status = error = '';
	}

	function cancel() {
		job?.abort();
		job = undefined;
		status = 'Cancelled. Nothing was saved.';
	}

	function resetClip() {
		cancel();
		discard();
		source = undefined;
	}

	function clear() {
		resetClip();
		report = false;
	}

	function reject(message: UiMessage) {
		resetClip();
		error = message;
	}

	function reviewFailed() {
		discard();
		error = 'This browser couldn’t reopen the new clip for review. No download is available.';
	}

	// An acknowledgement applies to one file only. Pausing is fine; skipping ahead
	// or silencing the player requires another pass from the start in guided mode.
	function trackReview(event: Event) {
		if (!report || !result || !review || event.currentTarget !== review || watched) return;
		if (!ready && (event.type === 'play' || event.type === 'pause')) {
			clearTimeout(timeout);
			if (event.type === 'play') timeout = setTimeout(reviewFailed, 30_000);
		}
		if (source?.info.audio && (review.muted || review.volume === 0)) watching = false;
		else if (event.type === 'seeking') watching = review.currentTime === 0;
		else if (event.type === 'play' && review.currentTime < 0.05) watching = true;
		else if (event.type === 'ended' && watching && review.ended) watched = true;
	}

	function compress() {
		if (!result || !confirmed || !needsCompression || result.compressed) return;
		void run({ action: 'compress', file: result.file, edit: result.edit });
	}

	function save() {
		if (!result || !confirmed || needsCompression) return;
		try {
			downloads.save(result.file);
			error = '';
		} catch {
			error = 'Could not start the download. Check your browser’s download settings.';
		}
	}

	function loaded(player: HTMLVideoElement) {
		if (!result || player !== review || player.readyState < HTMLMediaElement.HAVE_CURRENT_DATA)
			return;
		if (
			player.videoWidth !== result.width ||
			player.videoHeight !== result.height ||
			!(Math.abs(player.duration - result.duration) <= 0.1)
		) {
			reviewFailed();
			return;
		}
		clearTimeout(timeout);
		ready = true;
	}

	async function clipInfo(file?: TFile) {
		if (file?.type !== 'application/json') throw new ToolError('Could not check this clip.');
		return JSON.parse(await file.blob.text()) as ClipInfo;
	}

	async function run(work: Work) {
		if (job) return;
		discard();
		const controller = new AbortController();
		job = controller;
		const { signal } = controller;
		function update(fraction: number, message?: UiMessage) {
			if (signal.aborted) return;
			progress = fraction;
			if (message) status = message;
		}
		/** Another tool can still be at work. Until it's done, the status says so. */
		function waiting(message: UiMessage) {
			update(0, uiLabel('Waiting for another task to finish…'));
			return { signal, onProgress: update, onStart: () => update(0, message) };
		}
		try {
			let file: TFile;
			if (work.action === 'demo') {
				const demo = await runWatched(
					tool,
					[],
					{ action: 'demo' },
					waiting(uiLabel('Creating the demo recording…'))
				);
				if (signal.aborted) return;
				if (demo.length !== 1 || !demo[0]?.blob.size || !tool.produces.includes(demo[0].type))
					throw new ToolError('No usable result was returned.');
				file = demo[0];
			} else file = work.file;

			const compressed = work.action === 'compress';
			const files = await runWatched(
				tool,
				[file],
				'edit' in work ? { action: work.action, edit: work.edit } : { action: 'inspect' },
				waiting(
					compressed
						? uiLabel('Compressing the reviewed copy…')
						: 'edit' in work
							? uiLabel('Starting export…')
							: uiLabel('Checking the video and sound…')
				)
			);
			if (signal.aborted) return;
			const out = files[0];
			if (files.length !== (compressed ? 2 : 1) || !out?.blob.size)
				throw new ToolError('No usable result was returned.');
			if (!('edit' in work)) {
				const info = await clipInfo(out);
				if (signal.aborted) return;
				source = { file, info, demo: work.action === 'demo' };
			} else {
				const { edit } = work;
				const info = compressed ? await clipInfo(files[1]) : undefined;
				if (signal.aborted) return;
				if (!source || !tool.produces.includes(out.type) || out.blob.type !== out.type)
					throw new ToolError('No verified video was returned.');
				if (compressed && !fitsBugReport(out.blob.size))
					throw new ToolError(
						phrase('Still too large ({size} bytes). Trim the recording and try again.', {
							size: out.blob.size
						})
					);
				const size = info ?? outputSize(source.info, edit);
				result = {
					file: source.demo ? { ...out, name: renameFile(out.name, { suffix: 'demo' }) } : out,
					url: URL.createObjectURL(out.blob),
					edit,
					compressed,
					width: size.width,
					height: size.height,
					duration: source.info.duration / (edit.mode === 'speed' ? edit.rate : 1)
				};
			}
		} catch (e) {
			if (!signal.aborted) error = fileError(e);
		} finally {
			if (job === controller) {
				job = undefined;
				status = '';
				// Guided review starts its first-frame deadline on Play, not while waiting for input.
				if (result && !report) timeout = setTimeout(reviewFailed, 30_000);
			}
		}
	}

	async function open(files: TFile[]) {
		resetClip();
		if (files.length !== 1) return reject('Choose one video at a time.');
		await run({ action: 'inspect', file: files[0]! });
	}
</script>

{#snippet row(choose: () => void)}
	<div class="row pick">
		<Button icon="folder-open" disabled={!!job} onclick={choose}>
			{source ? tr('Replace video') : tr('Choose video')}
		</Button>
		{#if source}
			<span class="hint">
				{#if source.demo}
					<strong>{tr('Fictional demo · notification and chime')}</strong>
				{:else if mode === 'redact' && (result || job)}
					{tr('Local video')}
				{:else}
					{tr('Original: {name} · {width} × {height} px · {value} s · {value2}', {
						name: source.file.name,
						width: source.info.width,
						height: source.info.height,
						value: source.info.duration,
						value2: source.info.audio ? tr('With sound') : tr('No sound')
					})}
				{/if}
			</span>
			<Button icon="x" variant="ghost" onclick={clear}>{tr('Clear video')}</Button>
		{/if}
	</div>
{/snippet}

{#snippet demo()}
	<Button size="lg" icon="video" onclick={() => void run({ action: 'demo' })}>
		{tr('Try a demo recording')}
	</Button>
{/snippet}

<svelte:window onpagehide={clear} />

<Workspace>
	<DropZone
		accept={tool.accepts}
		multiple={false}
		paste
		variant={source || job ? 'compact' : 'hero'}
		title={source || job ? tr('Local video') : tr('Add a video')}
		hint={tr('MP4, MOV or WebM · up to {mb} MB and {seconds} seconds', {
			mb: limits.mb,
			seconds: limits.seconds
		})}
		action={tr('Choose video')}
		children={source || job ? row : undefined}
		alternate={mode === 'redact' ? demo : undefined}
		onchoose={() => {
			if (result) discard();
		}}
		onfiles={(files: File[]) => void open(files.map(picked))}
		onreject={reject}
	/>
	{#if source}
		<p class="hint">
			{tr(
				'Up to {mb} MB, {seconds} seconds and {value} megapixels here. One video track and at most one mono or stereo soundtrack. Clearing, replacing or leaving discards your work. Your original stays unchanged.',
				{ mb: limits.mb, seconds: limits.seconds, value: (limits.pixels / 1e6).toFixed(2) }
			)}
		</p>
	{/if}
	{#if mode === 'redact' && source && !job && !result}
		<div class="tile">
			<label class="check">
				<input type="checkbox" bind:checked={report} />
				<span>{tr('GitHub bug report · under 10 MB')}</span>
			</label>
			{#if report}
				<p class="hint">
					{tr(
						'Cover and mute private details, then review. If needed, compress the edited copy for GitHub Free (9 MB target). Nothing is uploaded.'
					)}
				</p>
			{/if}
		</div>
	{/if}
	{#if status}<p role="status">{tr(status)}</p>{/if}
	{#if error}<p role="alert">{tr(error)}</p>{/if}
	{#if source}
		{#key source}
			<VideoEditor
				{mode}
				demo={source.demo}
				file={source.file}
				clip={source.info}
				editing={!job && !result}
				onerror={reject}
				onexport={(edit: VideoEdit) =>
					source && void run({ action: 'export', file: source.file, edit: $state.snapshot(edit) })}
			/>
		{/key}
	{/if}
	{#if job}
		<div class="row">
			<progress max="1" value={progress} aria-label={tr('Video progress')}></progress>
			<Button icon="x" onclick={cancel}>{source ? tr('Cancel export') : tr('Cancel')}</Button>
		</div>
	{:else if result}
		<section class="card panel" aria-label={tr('Review output')}>
			<h2>
				{result.compressed
					? tr('Review the compressed video again')
					: tr('Review the exported video')}
			</h2>
			<p class="hint">
				{tr(
					'New file: {name} · {size} · {width} × {height} px · {duration} s. This player uses the new file, not the original or an overlay.',
					{
						name: result.file.name,
						size: report
							? tr('{size} bytes', { size: result.file.blob.size.toLocaleString(language.current) })
							: formatBytes(result.file.blob.size),
						width: result.width,
						height: result.height,
						duration: result.duration.toFixed(3)
					}
				)}
			</p>
			<!-- Avoid WebKitGTK's auto-preload ring buffer for large guided exports (WebKit 328164). -->
			<video
				bind:this={review}
				aria-label={tr('Exported video')}
				preload={report ? 'metadata' : 'auto'}
				src={result.url}
				controls
				controlslist="nodownload"
				disableremoteplayback={mode === 'redact'}
				oncontextmenu={(e) => {
					if (mode === 'redact' && (!confirmed || needsCompression)) e.preventDefault();
				}}
				playsinline
				onloadeddata={(e) => loaded(e.currentTarget)}
				onplaying={(e) => loaded(e.currentTarget)}
				onerror={(e) => e.currentTarget === review && reviewFailed()}
				onplay={trackReview}
				onpause={trackReview}
				onseeking={trackReview}
				onvolumechange={trackReview}
				onended={trackReview}
			>
				<track kind="captions" />
			</video>
			{#if report}
				<p class="tile" role="status">
					{needsCompression
						? tr('10 MB or more. Review this copy before compressing it.')
						: tr('Under 10 MB for GitHub Free.')}
					{#if !watched}
						{tr('Play from start to finish without skipping to enable confirmation.')}
					{/if}
				</p>
			{:else if !ready}
				<p role="status">{tr('Opening the new file…')}</p>
			{/if}
			{#if mode === 'redact'}
				<p>
					{tr(
						'Watch the whole clip{value}. Check the edges and times of each cover. Anything you didn’t mark, including moving details and other sounds, may still be present.',
						{ value: source?.info.audio ? ' ' + tr('with sound on') : '' }
					)}
				</p>
				<label class="check">
					<input type="checkbox" disabled={!canConfirm} bind:checked={reviewed} />
					<span>
						{tr('I reviewed the exported video{value}', {
							value: source?.info.audio ? ' ' + tr('and its sound') : ''
						})}
					</span>
				</label>
			{/if}
			<div class="row">
				{#if needsCompression}
					<Button variant="primary" disabled={!confirmed} onclick={compress}>
						{tr('Compress reviewed copy')}
					</Button>
				{:else}
					<Button icon="download" variant="primary" disabled={!confirmed} onclick={save}>
						{tr('Download video')}
					</Button>
				{/if}
				<Button icon="pencil" onclick={discard}>{tr('Edit again')}</Button>
			</div>
		</section>
	{/if}
</Workspace>

<style>
	.pick {
		padding: var(--s-3);
	}
	.pick span,
	.check span,
	progress {
		flex: 1 1 10rem;
		min-width: 0;
	}
	video {
		width: 100%;
		max-height: 58vh;
		background: #000;
		border-radius: var(--r-input);
	}
</style>
