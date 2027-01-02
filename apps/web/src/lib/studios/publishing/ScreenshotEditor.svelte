<script lang="ts">
	import { type UiMessage } from '@tiffin/core';
	import { ltr, tr } from '#lib/i18n/messages.svelte.js';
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
	let renderError = $state<UiMessage>('');
	let scan = $state.raw<AbortController>();
	let message = $state<UiMessage>('');
	let pending = $state.raw<Suggestion[]>([]);
	let framed = $state(false);
	let preparing = $state(false);
	let result = $state.raw<Awaited<ReturnType<typeof flatten>>>();
	let url = $state('');
	let error = $state<UiMessage>('');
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
	const position = (b: Box) => ltr(`${b.left}, ${b.top} · ${b.width} × ${b.height} px`);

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
	<section class="card panel" aria-label={tr('Reopened PNG')}>
		<div class="row between">
			<h2 tabindex="-1" bind:this={heading}>{tr('Review the flattened PNG')}</h2>
			<Button onclick={edit}>{tr('Back to editing')}</Button>
		</div>
		<p>
			{tr(
				"Reopened from the exact file you'll download · {width} × {height} px · metadata removed. {value} Check every detail, including edges and notifications.",
				{
					width: result.width,
					height: result.height,
					value: covers
						? tr('{covers} opaque {value}.', {
								covers,
								value: covers === 1 ? tr('cover') : tr('covers')
							})
						: tr('No opaque covers applied.')
				}
			)}
		</p>
		<label class="check">
			<input type="checkbox" bind:checked={originalSize} />
			{tr('Actual size')}
		</label>
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div
			class="inspection"
			class:actual={originalSize}
			tabindex="0"
			role="region"
			aria-label={tr('Inspect PNG pixels')}
		>
			<img
				src={url}
				alt={tr('Reopened flattened screenshot')}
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
				<input type="checkbox" bind:checked />
				{tr('I checked the reopened PNG for private details')}
			</label>
			{#if checked}<PrivateDownload file={result.file} label={tr('Download reviewed PNG')} />{/if}
		{/if}
	</section>
{:else}
	<div class="split">
		<section class="card panel" aria-label={tr('Screenshot markup')}>
			<div class="row between">
				<h2 tabindex="-1" bind:this={heading}>{tr('Mark private areas')}</h2>
				<span class="hint" role="status">
					{tr('{covers} opaque covers · {value} annotations', {
						covers,
						value: marks.length - covers
					})}
				</span>
			</div>
			<div class="stage" role="img" aria-label={tr('Screenshot with applied marks')}>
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
			{#if renderError}<p role="alert">{tr(renderError)}</p>{/if}
			<p class="hint">
				{tr(
					'Drag a box or enter pixel coordinates, then add it. Dashed guides are not saved. Only a solid black cover hides details.'
				)}
			</p>
			<h2>{tr('Optional text recognition')}</h2>
			<p class="hint">
				{tr(
					'Uses only a saved English OCR pack on this device. Suggestions can be wrong or miss details. Nothing is covered automatically.'
				)}
			</p>
			{#if pending[0]}
				<p role="status">
					{tr('Possible {value} at {value2} · orange guide · {count} left', {
						value: tr(pending[0].kind),
						value2: position(pending[0].box),
						count: pending.length
					})}
				</p>
				<div class="row">
					<Button onclick={() => decide(true)}>{tr('Approve cover')}</Button>
					<Button onclick={() => decide(false)}>{tr('Dismiss')}</Button>
				</div>
			{:else}
				<div class="row">
					<Button
						icon="text-search"
						disabled={!!scan || preparing || !!renderError}
						busy={!!scan}
						onclick={suggest}
					>
						{tr('Suggest details with OCR')}
					</Button>
					{#if scan}
						<Button
							onclick={() => {
								scan?.abort();
								scan = undefined;
								message = 'OCR cancelled. You can still add covers manually.';
							}}
						>
							{tr('Cancel OCR')}
						</Button>
					{/if}
				</div>
				<p role="status">{tr(message)}</p>
			{/if}
		</section>
		<fieldset class="card panel" disabled={preparing || !!scan} aria-label={tr('Manual marks')}>
			<label>
				{tr('Mark type')}
				<select class="input" bind:value={kind}>
					<option value="cover">{tr('Solid black cover')}</option>
					<option value="outline">{tr('Outline annotation')}</option>
					<option value="label">{tr('Text annotation')}</option>
				</select>
			</label>
			{#if kind === 'label'}
				<label>
					{tr('Annotation text')}<input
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
						{tr('{title} (px)', { title: tr(title) })}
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
			{#if !valid}<p role="alert">
					{tr('Use whole pixels and keep the box inside the screenshot.')}
				</p>{/if}
			<div class="row">
				<Button disabled={!valid || (kind === 'label' && !label.trim())} icon="plus" onclick={add}>
					{tr('Add {kind}', { kind: tr(kind) })}
				</Button>
				{#if draft}
					<Button
						onclick={() => {
							draft = false;
							label = '';
						}}
					>
						{tr('Discard selection')}
					</Button>
				{/if}
			</div>
			{#if marks.length}
				<ol aria-label={tr('Applied marks')}>
					{#each marks as mark, i (mark)}
						<li class="row between tile">
							<span>{i + 1}. {tr(mark.kind)} · {position(mark.box)}</span>
							<Button
								size="sm"
								aria-label={tr('Remove {kind} {index}', { kind: tr(mark.kind), index: i + 1 })}
								onclick={() => (marks = marks.filter((m) => m !== mark))}
							>
								{tr('Remove')}
							</Button>
						</li>
					{/each}
				</ol>
			{/if}
			{#if design}
				<label class="check">
					<input type="checkbox" bind:checked={framed} />
					{tr('Include frame and background')}
				</label>
				{#if framed}{@render design()}{/if}
				{#if frameError}<p role="alert">{tr(frameError)}</p>{/if}
			{/if}
			{#if draft || pending.length}
				<p class="hint">
					{tr('Finish your selection and review each suggestion before preparing the PNG.')}
				</p>
			{/if}
			<Button variant="primary" disabled={!canPrepare} busy={preparing} onclick={prepare}>
				{tr('Review PNG')}
			</Button>
		</fieldset>
	</div>
{/if}
{#if error}<p role="alert">{tr(error)}</p>{/if}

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
