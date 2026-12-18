<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { phrase, ToolError, type UiMessage, type TFile } from '@tiffin/core';

	import {
		annotatePdf,
		MARK_LIMIT,
		NOTE_BASELINE,
		NOTE_SIZE,
		placeNote,
		POINT_LIMIT,
		STROKE_LIMIT,
		type Mark,
		type Point
	} from '@tiffin/tools/lib/pdf-annotations';
	import { visiblePage } from '@tiffin/tools/lib/pdf-edit';
	import { available, type ReviewPdf } from '@tiffin/tools/lib/pdf-review';
	import { assetUrl, link } from '#lib/paths.js';
	import Button from '#lib/ui/Button.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { fileError, previewUrl } from './applicants/pdf';
	import PdfIntake from './PdfIntake.svelte';
	import PdfSheet from './PdfSheet.svelte';
	import PrivateDownload from './PrivateDownload.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	let documents = $state.raw<ReviewPdf[]>([]);
	let page = $state(1);
	let mode = $state<Mark['kind']>('highlight');
	let note = $state('');
	let marks = $state.raw<Mark[]>([]);
	let job = $state.raw<AbortController>();
	let output = $state.raw<TFile>();
	let error = $state<UiMessage>('');
	let status = $state<UiMessage>('');
	let pointer: number | undefined;
	let stroke = $state.raw<Point[]>([]);
	let cursor = $state<Point>();
	const source = $derived(documents[0]);
	const view = $derived(
		source && available(() => visiblePage(source.doc.getPage(page - 1), page - 1))
	);
	const position = $derived(cursor ?? { x: (view?.width ?? 0) / 2, y: (view?.height ?? 0) / 2 });
	const onPage = $derived(marks.filter((m) => m.page === page));
	const pointsUsed = $derived(
		marks.reduce((n, mark) => n + (mark.kind === 'pen' ? mark.points.length : 0), 0)
	);
	const preview = $derived(stroke.length && mode !== 'note' ? drawing(stroke, mode) : undefined);

	function stopStroke() {
		stroke = [];
		pointer = undefined;
	}

	function cancel() {
		job?.abort();
		job = undefined;
		stopStroke();
		status = error = '';
	}

	function reset() {
		cancel();
		page = 1;
		mode = 'highlight';
		note = '';
		marks = [];
		cursor = output = undefined;
	}

	function undo() {
		const last = marks.at(-1);
		if (!last) return;
		cancel();
		cursor = undefined;
		page = last.page;
		marks = marks.slice(0, -1);
		status = phrase('Undid the last mark on page {page}.', { page });
	}

	function drawing(points: Point[], tool: 'highlight' | 'pen'): Mark {
		if (tool === 'pen') return { page, kind: 'pen', points };
		const a = points[0]!;
		const b = points.at(-1)!;
		return {
			page,
			kind: 'highlight',
			x: Math.min(a.x, b.x),
			y: Math.min(a.y, b.y),
			width: Math.abs(a.x - b.x),
			height: Math.abs(a.y - b.y)
		};
	}

	function move(to: Point) {
		cursor = to;
		if (!stroke.length || mode === 'note') return;
		const last = stroke.at(-1)!;
		if (last.x === to.x && last.y === to.y) return;
		if (stroke.length === STROKE_LIMIT) {
			stopStroke();
			error = 'Stroke too long. Try drawing several shorter marks.';
			return;
		}
		stroke = mode === 'pen' ? [...stroke, to] : [stroke[0]!, to];
	}

	async function finish() {
		if (!view || !stroke.length) return;
		const points = stroke;
		stopStroke();
		if (marks.length >= MARK_LIMIT) {
			error = phrase('Up to {MARK_LIMIT} marks per copy. Undo a mark to add another.', {
				MARK_LIMIT
			});
			return;
		}
		if (mode === 'note') {
			job = new AbortController();
			const { signal } = job;
			status = 'Checking note and fonts…';
			try {
				const mark = await placeNote(page, position, view, note, { assetUrl });
				if (!signal.aborted) {
					marks = [...marks, mark];
					note = '';
				}
			} catch (e) {
				if (!signal.aborted) error = fileError(e);
			} finally {
				if (!signal.aborted) {
					job = undefined;
					status = '';
				}
			}
			return;
		}
		const mark = drawing(points, mode);
		if (mark.kind === 'highlight' && (!mark.width || !mark.height)) {
			error = 'Drag across an area to highlight it, from one corner to the opposite corner.';
		} else if (mark.kind === 'pen' && mark.points.length < 2) {
			error = 'Move the pen across the page before releasing it.';
		} else if (mark.kind === 'pen' && pointsUsed + mark.points.length > POINT_LIMIT) {
			error = 'Too many pen points for one copy. Undo some strokes.';
		} else {
			marks = [...marks, mark];
			status = '';
		}
	}

	function clamp(x: number, y: number) {
		return { x: Math.min(view!.width, Math.max(0, x)), y: Math.min(view!.height, Math.max(0, y)) };
	}

	function point(e: PointerEvent) {
		const bounds = (e.currentTarget as HTMLButtonElement).getBoundingClientRect();
		return clamp(
			((e.clientX - bounds.left) / bounds.width) * view!.width,
			((e.clientY - bounds.top) / bounds.height) * view!.height
		);
	}

	function start(e: PointerEvent) {
		if (!e.isPrimary || e.button !== 0 || job) return;
		error = status = '';
		pointer = e.pointerId;
		(e.currentTarget as HTMLButtonElement).setPointerCapture(e.pointerId);
		cursor = point(e);
		stroke = [cursor];
	}

	function key(e: KeyboardEvent) {
		if (pointer !== undefined || job) return;
		if (e.key === 'Escape') {
			stopStroke();
			status = 'Current mark cancelled.';
			return;
		}
		const step = e.shiftKey ? 20 : 2;
		let { x, y } = position;
		if (e.key === 'ArrowLeft') x -= step;
		else if (e.key === 'ArrowRight') x += step;
		else if (e.key === 'ArrowUp') y -= step;
		else if (e.key === 'ArrowDown') y += step;
		else return;
		e.preventDefault();
		move(clamp(x, y));
		status = phrase('Cursor {x}, {y} from top left.', {
			x: Math.round(position.x),
			y: Math.round(position.y)
		});
	}

	function keyboardPlace() {
		error = status = '';
		if (!stroke.length) {
			stroke = [position];
			if (mode !== 'note') {
				status = 'Started mark. Move with arrows and press Enter to finish.';
				return;
			}
		}
		void finish();
	}

	async function review() {
		if (!source) return;
		job = new AbortController();
		const { signal } = job;
		error = '';
		status = 'Writing and reopening the annotated copy…';
		try {
			const copy = await annotatePdf(source.file, marks, { assetUrl }, signal);
			if (!signal.aborted) {
				output = copy;
				status =
					'Reopened the copy and checked page sizes, rotation and content. Review it before downloading.';
			}
		} catch (e) {
			if (!signal.aborted) {
				error =
					e instanceof ToolError
						? fileError(e)
						: phrase('Could not make a checked copy. {value}', { value: phrase(fileError(e)) });
				status = '';
			}
		} finally {
			if (!signal.aborted) job = undefined;
		}
	}
</script>

<PdfIntake {takeFiles} bind:documents onreset={reset}>
	{#if source}
		<p>
			<strong>{tr('Annotations are not redaction.')}</strong>
			{tr(
				'Marks are drawn onto a copy. Text underneath is still available. To remove information, use'
			)}
			<a href={link('/tools/redact-pdf')}>{tr('Redact PDF')}</a>.
		</p>
		<div class="row">
			<label class="row">
				{tr('Page')}
				<select
					class="input"
					disabled={!!job}
					bind:value={page}
					onchange={() => {
						stopStroke();
						cursor = undefined;
						error = '';
					}}
				>
					{#each source.doc.getPages() as _, i (i)}
						<option value={i + 1}>
							{tr('{index} of {value}', { index: i + 1, value: source.doc.getPageCount() })}
						</option>
					{/each}
				</select>
			</label>
			<span role="status">
				{tr('{count} of {MARK_LIMIT} marks · {count2} on this page', {
					count: marks.length,
					MARK_LIMIT,
					count2: onPage.length
				})}
			</span>
		</div>
		{#if output}
			<div class="row">
				<Button
					icon="pencil"
					onclick={() => {
						output = undefined;
						status = '';
					}}
				>
					{tr('Edit again')}
				</Button>
				<PrivateDownload file={output} label={tr('Download PDF')} />
			</div>
		{:else}
			<div class="row">
				<Segmented
					label={tr('Mark type')}
					options={[
						{ value: 'highlight', label: 'Highlight' },
						{ value: 'pen', label: 'Pen' },
						{ value: 'note', label: 'Text note' }
					]}
					bind:value={
						() => mode,
						(value: Mark['kind']) => {
							stopStroke();
							mode = value;
							error = '';
						}
					}
				/>
				<Button icon="undo-2" disabled={!marks.length || !!job} onclick={undo}>{tr('Undo')}</Button>
				<Button
					variant="primary"
					disabled={!marks.length || !!stroke.length || !!job}
					onclick={review}
				>
					{tr('Review PDF')}
				</Button>
			</div>
			{#if mode === 'note'}
				<label>
					{tr('Note text')}
					<input
						class="input"
						autocomplete="off"
						spellcheck="false"
						maxlength="120"
						disabled={!!job}
						placeholder={tr('One line, then select its position')}
						bind:value={note}
					/>
				</label>
			{/if}
			<p class="muted" id="mark-help">
				{tr(
					'{value} Keyboard: focus the page and move with arrow keys (Shift for larger steps). Enter places a note or starts and finishes a mark. Escape cancels the current mark.',
					{
						value:
							mode === 'highlight'
								? tr('Drag between opposite corners of the highlight.')
								: mode === 'pen'
									? tr(
											'Drag to draw a freehand stroke. Up to 2,000 points per stroke and 30,000 in total.'
										)
									: tr(
											'Click to place your note. Latin and Indian scripts are supported; no emoji.'
										)
					}
				)}
			</p>
		{/if}
		{#if error}<p role="alert">{tr(error)}</p>{/if}
		<div class="row">
			<span role="status">{tr(status)}</span>
			{#if job}<Button
					onclick={() => {
						cancel();
						status = 'Cancelled. No changes applied.';
					}}
				>
					{tr('Cancel')}
				</Button>{/if}
		</div>
		<div class="mat">
			{#if output}
				<PdfSheet file={output} {page} alt={tr('Checked copy, page {page}', { page })} />
			{:else if view}
				<PdfSheet file={source.file} {page} alt={tr('Page {page}', { page })}>
					{#snippet children(image: Blob)}
						<div class="drawing">
							<button
								type="button"
								class="paper"
								aria-label={tr('Mark page {page}', { page })}
								aria-describedby="mark-help mark-list"
								disabled={!!job}
								onpointerdown={start}
								onpointermove={(e) => {
									if (pointer === e.pointerId) move(point(e));
								}}
								onpointerup={(e) => {
									if (pointer !== e.pointerId) return;
									move(point(e));
									void finish();
								}}
								onpointercancel={stopStroke}
								onlostpointercapture={() => {
									if (pointer !== undefined) stopStroke();
								}}
								onkeydown={key}
								onclick={(e) => {
									if (e.detail === 0) keyboardPlace();
								}}
							>
								<img {@attach previewUrl(image)} alt="" draggable="false" />
							</button>
							<svg
								viewBox="0 0 {view.width} {view.height}"
								preserveAspectRatio="none"
								aria-hidden="true"
							>
								{#each preview ? [...onPage, preview] : onPage as mark, i (i)}
									{#if mark.kind === 'pen'}
										<polyline
											points={mark.points.map((p) => `${p.x},${p.y}`).join(' ')}
											fill="none"
											stroke="#c21726"
											stroke-width="2.5"
											stroke-linejoin="round"
											stroke-linecap="round"
										/>
									{:else}
										<rect
											x={mark.x}
											y={mark.y}
											width={mark.width}
											height={mark.height}
											fill={mark.kind === 'note' ? '#fff2a3' : '#ffd100'}
											opacity={mark.kind === 'note' ? 1 : 0.4}
										/>
										{#if mark.kind === 'note'}
											<text
												x={mark.x + 5}
												y={mark.y + NOTE_BASELINE}
												font-size={NOTE_SIZE}
												fill="#1a2133"
												font-family="Arial, sans-serif"
											>
												{mark.text}
											</text>
										{/if}
									{/if}
								{/each}
								<g class="cursor" transform="translate({position.x} {position.y})">
									<circle r="9" stroke="white" fill="none" stroke-width="4" />
									<path d="M-12 0h24 M0 -12v24" stroke="#102456" stroke-width="2" />
								</g>
							</svg>
							<span id="mark-list" class="visually-hidden">
								{onPage
									.map((m) =>
										m.kind === 'note'
											? tr('Note: {text}', { text: m.text })
											: m.kind === 'pen'
												? tr('Pen stroke')
												: tr('Highlight')
									)
									.join('. ')}
							</span>
						</div>
					{/snippet}
				</PdfSheet>
			{:else}
				<p role="alert">
					{tr('The visible page area or rotation is unavailable. Choose a different page.')}
				</p>
			{/if}
		</div>
	{/if}
</PdfIntake>

<style>
	.mat {
		width: min(100%, 720px);
		margin: auto;
		background: var(--tile);
		padding: clamp(6px, 2vw, 20px);
		border-radius: var(--r-tile);
	}
	.drawing {
		position: relative;
	}
	.paper {
		display: block;
		padding: 0;
		width: 100%;
		background: white;
		border: 0;
		touch-action: none;
		user-select: none;
		cursor: crosshair;
	}
	.paper img,
	.drawing svg {
		width: 100%;
		pointer-events: none;
	}
	.drawing svg {
		position: absolute;
		inset: 0;
		height: 100%;
	}
	.cursor {
		display: none;
	}
	.paper:focus-visible + svg .cursor {
		display: block;
	}
	.input {
		margin-top: var(--s-1);
	}
</style>
