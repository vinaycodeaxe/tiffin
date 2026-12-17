<script lang="ts">
	import { onDestroy, tick, untrack, type Snippet } from 'svelte';
	import {
		paintScreenshot,
		pixelBox,
		validBox,
		type Box,
		type Mark,
		type Suggestion
	} from '@tiffin/tools/lib/screenshot';
	import Button from '#lib/ui/Button.svelte';
	import PrivateDownload from '../PrivateDownload.svelte';
	import { flatten, scanVisible, type Framing } from './screenshot';
	import { context, problem } from './stills.svelte';

	let { image, design, framing }: { image: ImageBitmap; design?: Snippet; framing?: Framing } =
		$props();
	const coordinates = [
		['left', 'Left'],
		['top', 'Top'],
		['width', 'Width'],
		['height', 'Height']
	] as const;
	let box = $state<Box>(untrack(() => pixelBox(image, 0, 0, image.width / 3, image.height / 6)));
	let kind = $state<Mark['kind']>('cover');
	let label = $state('');
	let draft = $state(false);
	let origin: { id: number; x: number; y: number } | undefined;
	let marks = $state.raw<Mark[]>([]);
	let canvas = $state<HTMLCanvasElement>();
	let renderError = $state('');
	let scan = $state.raw<AbortController>();
	let message = $state('');
	let pending = $state.raw<Suggestion[]>([]);
	let framed = $state(false);
	let preparing = $state(false);
	let result = $state.raw<Awaited<ReturnType<typeof flatten>>>();
	let url = $state('');
	let error = $state('');
	let decoded = $state(false);
	let checked = $state(false);
	let originalSize = $state(false);
	let heading = $state<HTMLElement>();
	let disposed = false;

	const covers = $derived(marks.filter((m) => m.kind === 'cover').length);
	const valid = $derived(validBox(box, image));
	const frameError = $derived(framed && framing?.error);
	const canPrepare = $derived(
		!renderError && !frameError && !scan && !pending.length && !draft && !preparing
	);
	const position = (b: Box) => `${b.left}, ${b.top} · ${b.width} × ${b.height} px`;

	$effect(() => {
		const target = canvas;
		if (!target) return;
		try {
			paintScreenshot(context(target, image.width, image.height), image, marks);
			renderError = '';
		} catch (e) {
			renderError = problem(e, 'Could not draw this screenshot. Try a smaller image.');
		}
		return () => {
			target.width = target.height = 0;
		};
	});

	function discardResult() {
		if (url) URL.revokeObjectURL(url);
		url = error = '';
		result = undefined;
		decoded = checked = originalSize = false;
	}

	async function edit() {
		discardResult();
		await tick();
		heading?.focus();
	}

	onDestroy(() => {
		disposed = true;
		scan?.abort();
		discardResult();
	});

	function point(e: PointerEvent) {
		const bounds = canvas!.getBoundingClientRect();
		return {
			x: ((e.clientX - bounds.left) * image.width) / bounds.width,
			y: ((e.clientY - bounds.top) * image.height) / bounds.height
		};
	}

	function start(e: PointerEvent) {
		if (!canvas || !e.isPrimary || e.button !== 0 || scan || preparing) return;
		canvas.setPointerCapture(e.pointerId);
		origin = { id: e.pointerId, ...point(e) };
	}

	function move(e: PointerEvent) {
		if (!origin || e.pointerId !== origin.id) return;
		const { x, y } = point(e);
		box = pixelBox(image, origin.x, origin.y, x, y);
		draft = true;
	}

	function add() {
		if (!valid) return;
		const area = { ...box };
		const mark: Mark =
			kind === 'label' ? { kind, box: area, text: label.trim() } : { kind, box: area };
		marks = [...marks, mark];
		draft = false;
		label = '';
	}

	async function suggest() {
		if (!canvas || scan) return;
		const { signal } = (scan = new AbortController());
		message = 'Checking the saved pack and reading visible text on this device…';
		try {
			const found = await scanVisible(canvas, signal);
			if (signal.aborted) return;
			pending = found;
			message = found.length ? '' : 'No suggestions. Check every part of the screenshot manually.';
		} catch (e) {
			if (!signal.aborted)
				message = problem(
					e,
					'OCR is unavailable. Cover details manually or try again with a smaller image.'
				);
		} finally {
			if (!signal.aborted) scan = undefined;
		}
	}

	function decide(cover: boolean) {
		const current = pending[0];
		if (!current) return;
		if (cover) marks = [...marks, { kind: 'cover', box: current.box }];
		pending = pending.slice(1);
		if (!pending.length)
			message = 'Suggestions reviewed. Check the rest of the screenshot manually.';
	}

	async function prepare() {
		if (!canvas || !canPrepare) return;
		preparing = true;
		error = '';
		try {
			const copy = await flatten(canvas, framed ? framing : undefined);
			if (disposed) return;
			url = URL.createObjectURL(copy.file.blob);
			result = copy;
			await tick();
			heading?.focus();
		} catch (e) {
			error = problem(e, 'Could not prepare the PNG. Try a smaller screenshot.');
		} finally {
			preparing = false;
		}
	}
</script>

{#snippet guide(area: Box, suggestion: boolean)}
	<span
		class="guide"
		class:suggestion
		style:left="{(100 * area.left) / image.width}%"
		style:top="{(100 * area.top) / image.height}%"
		style:width="{(100 * area.width) / image.width}%"
		style:height="{(100 * area.height) / image.height}%"
	></span>
{/snippet}

{#if result}
	<section class="card panel" aria-label="Reopened PNG">
		<div class="row between">
			<h2 tabindex="-1" bind:this={heading}>Review the flattened PNG</h2>
			<Button onclick={edit}>Back to editing</Button>
		</div>
		<p>
			Reopened from the exact file you'll download · {result.width} × {result.height} px · metadata removed.
			{covers
				? `${covers} opaque ${covers === 1 ? 'cover' : 'covers'}.`
				: 'No opaque covers applied.'}
			Check every detail, including edges and notifications.
		</p>
		<label class="check"><input type="checkbox" bind:checked={originalSize} /> Actual size</label>
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div
			class="inspection"
			class:actual={originalSize}
			tabindex="0"
			role="region"
			aria-label="Inspect PNG pixels"
		>
			<img
				src={url}
				alt="Reopened flattened screenshot"
				onload={(e) => {
					const img = e.currentTarget;
					if (!result || !(img instanceof HTMLImageElement) || img.src !== url) return;
					decoded = result.width === img.naturalWidth && result.height === img.naturalHeight;
					if (!decoded)
						error = 'The reopened PNG has the wrong size. Return to editing and try again.';
				}}
				onerror={() => {
					decoded = false;
					error = 'Could not reopen the PNG. Return to editing and try again.';
				}}
			/>
		</div>
		{#if decoded}
			<label class="check">
				<input type="checkbox" bind:checked /> I checked the reopened PNG for private details
			</label>
			{#if checked}<PrivateDownload file={result.file} label="Download reviewed PNG" />{/if}
		{/if}
	</section>
{:else}
	<div class="split">
		<section class="card panel" aria-label="Screenshot markup">
			<div class="row between">
				<h2 tabindex="-1" bind:this={heading}>Mark private areas</h2>
				<span class="hint" role="status">
					{covers} opaque covers · {marks.length - covers} annotations
				</span>
			</div>
			<div class="stage" role="img" aria-label="Screenshot with applied marks">
				<div class="sheet" style:--ratio={image.width / image.height}>
					<canvas
						bind:this={canvas}
						aria-hidden="true"
						onpointerdown={start}
						onpointermove={move}
						onpointerup={(e) => {
							move(e);
							origin = undefined;
						}}
						onpointercancel={() => (origin = undefined)}
					></canvas>
					{#if pending[0]}{@render guide(pending[0].box, true)}{/if}
					{#if draft && valid}{@render guide(box, false)}{/if}
				</div>
			</div>
			{#if renderError}<p role="alert">{renderError}</p>{/if}
			<p class="hint">
				Drag a box or enter pixel coordinates, then add it. Dashed guides are not saved. Only a
				solid black cover hides details.
			</p>
			<h2>Optional text recognition</h2>
			<p class="hint">
				Uses only a saved English OCR pack on this device. Suggestions can be wrong or miss details.
				Nothing is covered automatically.
			</p>
			{#if pending[0]}
				<p role="status">
					Possible {pending[0].kind} at {position(pending[0].box)} · orange guide · {pending.length} left
				</p>
				<div class="row">
					<Button onclick={() => decide(true)}>Approve cover</Button>
					<Button onclick={() => decide(false)}>Dismiss</Button>
				</div>
			{:else}
				<div class="row">
					<Button
						icon="text-search"
						disabled={!!scan || preparing || !!renderError}
						busy={!!scan}
						onclick={suggest}
					>
						Suggest details with OCR
					</Button>
					{#if scan}
						<Button
							onclick={() => {
								scan?.abort();
								scan = undefined;
								message = 'OCR cancelled. You can still add covers manually.';
							}}
						>
							Cancel OCR
						</Button>
					{/if}
				</div>
				<p role="status">{message}</p>
			{/if}
		</section>
		<fieldset class="card panel" disabled={preparing || !!scan} aria-label="Manual marks">
			<label>
				Mark type
				<select class="input" bind:value={kind}>
					<option value="cover">Solid black cover</option>
					<option value="outline">Outline annotation</option>
					<option value="label">Text annotation</option>
				</select>
			</label>
			{#if kind === 'label'}
				<label>
					Annotation text<input
						class="input"
						autocomplete="off"
						spellcheck="false"
						maxlength="48"
						bind:value={label}
						oninput={() => (draft = true)}
					/>
				</label>
			{/if}
			<div class="coords">
				{#each coordinates as [key, title] (key)}
					<label>
						{title} (px)
						<input
							class="input"
							type="number"
							min={key === 'left' || key === 'top' ? 0 : 1}
							max={key === 'left' || key === 'width' ? image.width : image.height}
							bind:value={box[key]}
							oninput={() => (draft = true)}
						/>
					</label>
				{/each}
			</div>
			{#if !valid}<p role="alert">Use whole pixels and keep the box inside the screenshot.</p>{/if}
			<div class="row">
				<Button disabled={!valid || (kind === 'label' && !label.trim())} icon="plus" onclick={add}>
					Add {kind}
				</Button>
				{#if draft}
					<Button
						onclick={() => {
							draft = false;
							label = '';
						}}
					>
						Discard selection
					</Button>
				{/if}
			</div>
			{#if marks.length}
				<ol aria-label="Applied marks">
					{#each marks as mark, i (mark)}
						<li class="row between tile">
							<span>{i + 1}. {mark.kind} · {position(mark.box)}</span>
							<Button
								size="sm"
								aria-label="Remove {mark.kind} {i + 1}"
								onclick={() => (marks = marks.filter((m) => m !== mark))}
							>
								Remove
							</Button>
						</li>
					{/each}
				</ol>
			{/if}
			{#if design}
				<label class="check">
					<input type="checkbox" bind:checked={framed} /> Include frame and background
				</label>
				{#if framed}{@render design()}{/if}
				{#if frameError}<p role="alert">{frameError}</p>{/if}
			{/if}
			{#if draft || pending.length}
				<p class="hint">
					Finish your selection and review each suggestion before preparing the PNG.
				</p>
			{/if}
			<Button variant="primary" disabled={!canPrepare} busy={preparing} onclick={prepare}>
				Review PNG
			</Button>
		</fieldset>
	</div>
{/if}
{#if error}<p role="alert">{error}</p>{/if}

<style>
	fieldset,
	ol {
		min-width: 0;
		margin: 0;
	}
	.coords {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: var(--s-2);
	}
	ol {
		display: grid;
		gap: 6px;
		padding: 4px;
		max-height: 14rem;
		overflow: auto;
		font-size: var(--fs-14);
	}
	.sheet {
		position: relative;
		width: min(100%, calc(min(54vh, 520px) * var(--ratio)));
	}
	.stage {
		grid-template-columns: minmax(0, 1fr);
	}
	canvas {
		width: 100%;
		display: block;
		cursor: crosshair;
		touch-action: none;
	}
	.guide {
		position: absolute;
		border: 2px dashed white;
		outline: 2px solid #162a67;
		pointer-events: none;
	}
	.suggestion {
		border-color: #ffa100;
		outline-color: #1c0c00;
	}
	.inspection {
		overflow: auto;
		max-height: 62vh;
		background: var(--tile);
	}
	img {
		display: block;
		max-width: 100%;
		margin: auto;
	}
	.actual img {
		max-width: none;
	}
	.panel :global(.btn) {
		white-space: normal;
	}
</style>
