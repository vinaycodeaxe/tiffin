<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import { formatBytes, renameFile, ToolError, type TFile, type UiMessage } from '@tiffin/core';
	import { today, toISODate } from '@tiffin/tools/lib/dates';
	import { createCanvas, ctx2d, decodeImage, resizeTo } from '@tiffin/tools/lib/image';
	import { padJpeg } from '@tiffin/tools/lib/jpeg';
	import {
		DATE_FORMATS,
		dateText,
		drawStrip,
		fitPixels,
		LONGEST_SIDE,
		measureOn,
		sizeRange,
		stripLayout,
		tooBig,
		type DateFormat,
		type StripOptions
	} from '@tiffin/tools/lib/name-date';
	import { canvasToBlob } from '@tiffin/tools/lib/pdfjs';
	import { makeFile, throwIfAborted, u8Part } from '@tiffin/tools/lib/util';
	import { catalogue } from '#lib/catalogue.js';
	import { executor, getDevice } from '#lib/engine/executor.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { evaluate } from '../data/desk';
	import BuildDownload from '../design/BuildDownload.svelte';
	import { context, problem, type Intake } from '../publishing/stills.svelte.js';
	import Workspace from '../publishing/Workspace.svelte';

	let { takeFiles, accept }: Intake = $props();
	const now = toISODate(today());

	let photo = $state.raw<{ name: string; pixels: OffscreenCanvas }>();
	let opening = $state(false);
	let error = $state<UiMessage>('');
	let name = $state('');
	let date = $state(now);
	let before = $state('');
	let format = $state<DateFormat>('DD-MM-YYYY');
	let place = $state<StripOptions['place']>('over');
	let size = $state<StripOptions['size']>('medium');
	let strip = $state<'white' | 'black'>('white');
	let min = $state('20');
	let max = $state('50');
	let keep = $state(false);
	let canvas = $state<HTMLCanvasElement>();
	let scratch: OffscreenCanvasRenderingContext2D | undefined;
	let turn = 0;

	const range = $derived(evaluate(() => sizeRange(min, max)));
	const picture = $derived.by(() => {
		if (!photo) return;
		const { pixels } = photo;
		if (keep || !range.result) return pixels;
		const to = fitPixels(pixels.width, pixels.height, range.result.max);
		return to.width < pixels.width ? resizeTo(pixels, to.width, to.height) : pixels;
	});
	const words = $derived({
		name: name.trim(),
		date: [before.trim(), dateText(date, format)].filter(Boolean).join(' ')
	});
	const described = $derived.by(() => {
		const text = [words.name, words.date].filter(Boolean).join(', ');
		return place === 'over'
			? tr('Your photo with a strip at the bottom. It says: {text}', { text })
			: tr('Your photo with a strip below it. It says: {text}', { text });
	});
	const layout = $derived(
		picture &&
			evaluate(() =>
				stripLayout(
					picture.width,
					picture.height,
					{ ...words, place, size, dark: strip === 'black' },
					measureOn((scratch ??= ctx2d(createCanvas(1, 1))))
				)
			)
	);
	const ready = $derived(!!layout?.result && !!range.result);
	/** What was last saved, shown for as long as it matches the preview. */
	let saved = $state.raw<{ layout: unknown; range: unknown; text: string }>();
	const receipt = $derived(
		saved && saved.layout === layout?.result && saved.range === range.result ? saved.text : ''
	);

	$effect(() => {
		const plan = layout?.result;
		if (canvas && plan && picture)
			drawStrip(context(canvas, plan.width, plan.height), picture, plan, strip === 'black');
	});

	function clear() {
		turn++;
		photo = undefined;
		error = '';
		opening = false;
	}

	function reset() {
		clear();
		name = before = '';
		date = now;
		format = 'DD-MM-YYYY';
		place = 'over';
		size = 'medium';
		strip = 'white';
		min = '20';
		max = '50';
		keep = false;
	}

	onMount(() => {
		const files = takeFiles();
		if (files.length) void open(files);
		return clear;
	});

	async function open(files: (File | TFile)[]) {
		clear();
		const mine = turn;
		opening = true;
		try {
			const [picked] = files;
			if (!picked || files.length > 1) throw new ToolError('Choose just one file at a time.');
			const file: TFile =
				picked instanceof File
					? { name: picked.name, type: picked.type || mimeOf(picked.name), blob: picked }
					: picked;
			const bitmap = await decodeImage(file, getDevice());
			try {
				if (mine !== turn) return;
				const k = Math.min(1, LONGEST_SIDE / Math.max(bitmap.width, bitmap.height));
				photo = {
					name: file.name,
					pixels: resizeTo(bitmap, Math.round(bitmap.width * k), Math.round(bitmap.height * k))
				};
			} finally {
				bitmap.close();
			}
		} catch (e) {
			if (mine === turn) error = problem(e, 'Could not open that image. Try another file.');
		} finally {
			if (mine === turn) opening = false;
		}
	}

	// Some systems give HEIC photos no type.
	const mimeOf = (name: string) => (/\.hei[cf]$/i.test(name) ? 'image/heic' : '');

	/** A drawn portrait, so the tool can be tried without a photo. */
	function sample() {
		clear();
		const pixels = createCanvas(700, 900);
		const g = ctx2d(pixels);
		const oval = (fill: string, x: number, y: number, rx: number, ry: number) => {
			g.fillStyle = fill;
			g.beginPath();
			g.ellipse(x, y, rx, ry, 0, 0, 2 * Math.PI);
			g.fill();
		};
		g.fillStyle = '#e3ebf1';
		g.fillRect(0, 0, 700, 900);
		oval('#2d2422', 350, 330, 168, 200);
		oval('#3f6187', 350, 900, 320, 270);
		g.fillStyle = '#a97a5a';
		g.fillRect(296, 500, 108, 140);
		oval('#a97a5a', 350, 640, 70, 44);
		oval('#bd8c69', 350, 380, 134, 172);
		oval('#2d2422', 350, 226, 142, 68);
		for (const x of [298, 402]) {
			oval('#ffffff', x, 376, 20, 11);
			oval('#2d2422', x, 376, 10, 10);
		}
		g.strokeStyle = '#8d5a45';
		g.lineWidth = 7;
		g.lineCap = 'round';
		g.beginPath();
		g.arc(350, 448, 40, 0.18 * Math.PI, 0.82 * Math.PI);
		g.stroke();
		photo = { name: 'sample-photo.jpg', pixels };
		if (!name.trim()) name = 'Asha Verma';
	}

	async function build(signal: AbortSignal, progress: (message: UiMessage) => void) {
		const plan = layout?.result;
		const limits = range.result;
		if (!photo || !canvas || !plan || !limits) throw new ToolError('Choose an image first.');
		const fileName = renameFile(photo.name, { ext: 'jpg', suffix: 'name-date' });
		const png = makeFile('photo.png', 'image/png', await canvasToBlob(canvas, 'image/png'));
		const { registry } = await catalogue();
		const tool = { ...registry.require('image.resize'), heavy: true };
		let { width, height } = plan;
		for (let i = 0; i < 6; i++) {
			throwIfAborted(signal);
			progress('Finding the best quality for this size…');
			const [out] = await executor.run(
				tool,
				[png],
				{ width, height, fit: 'stretch', format: 'jpeg', targetBytes: limits.max * 1000 },
				{ signal, onProgress: () => {}, onLog: () => {} }
			);
			if (out && out.blob.size <= limits.max * 1000) {
				const bytes = new Uint8Array(await out.blob.arrayBuffer());
				const file = makeFile(
					fileName,
					'image/jpeg',
					u8Part(padJpeg(bytes, Math.ceil(limits.min * 1024)))
				);
				saved = {
					layout: plan,
					range: limits,
					text: `${formatBytes(file.blob.size)} · ${width} × ${height} px`
				};
				return file;
			}
			if (keep) break;
			// A very detailed photo needs fewer pixels to stay clear.
			width = Math.round(width * 0.8);
			height = Math.round(height * 0.8);
		}
		throw tooBig(limits.max);
	}
</script>

{#snippet row(choose: () => void)}
	<div class="row pick">
		<Button icon="image-plus" onclick={choose}>
			{photo ? tr('Replace photo') : tr('Choose a photo')}
		</Button>
		<span role="status" class="hint">{opening ? tr('Opening…') : photo?.name}</span>
	</div>
{/snippet}

<Workspace>
	<div class="split">
		<section class="card panel" aria-labelledby="stamp-photo">
			<div class="row between">
				<h2 id="stamp-photo">{tr('Photo and text')}</h2>
				<Button size="sm" variant="ghost" icon="rotate-ccw" onclick={reset}>{tr('Reset')}</Button>
			</div>
			<DropZone
				{accept}
				multiple={false}
				paste
				variant={photo || opening ? 'compact' : 'hero'}
				title={photo || opening ? tr('Photo input') : tr('Add a photo')}
				hint={tr('Choose a JPEG, PNG, WebP, AVIF or HEIC picture.')}
				children={photo || opening ? row : undefined}
				onfiles={(list: File[]) => void open(list)}
				onreject={(message: string) => {
					clear();
					error = message;
				}}
				onsample={sample}
			/>
			{#if error}<p role="alert">{tr(error)}</p>{/if}
			<p class="hint">
				{tr('Add a strip only if your form asks for one. Many forms want a photo without text.')}
			</p>
			<label>
				{tr('Name')}
				<input
					class="input"
					dir="auto"
					maxlength="80"
					autocomplete="off"
					autocapitalize="words"
					spellcheck="false"
					bind:value={name}
				/>
			</label>
			<div class="pair">
				<label>
					{tr('Date')}
					<input class="input" type="date" autocomplete="off" bind:value={date} />
				</label>
				<label>
					{tr('Date format')}
					<select class="input" bind:value={format}>
						{#each DATE_FORMATS as option (option)}
							<option value={option}>{dateText(date || now, option)}</option>
						{/each}
					</select>
				</label>
			</div>
			<label>
				{tr('Words before the date (optional)')}
				<input
					class="input"
					dir="auto"
					maxlength="24"
					autocomplete="off"
					placeholder={tr('e.g. Date:')}
					bind:value={before}
				/>
			</label>
			<div>
				<Segmented
					label={tr('Strip position')}
					bind:value={place}
					options={[
						{ value: 'over', label: 'On the photo' },
						{ value: 'below', label: 'Below the photo' }
					]}
				/>
			</div>
			{#if place === 'below'}
				<p class="hint">{tr('This makes the picture taller.')}</p>
			{/if}
			<div class="pair">
				<label>
					{tr('Text size')}
					<select class="input" bind:value={size}>
						<option value="small">{tr('Small')}</option>
						<option value="medium">{tr('Medium')}</option>
						<option value="large">{tr('Large')}</option>
					</select>
				</label>
				<label>
					{tr('Strip colour')}
					<select class="input" bind:value={strip}>
						<option value="white">{tr('White')}</option>
						<option value="black">{tr('Black')}</option>
					</select>
				</label>
			</div>
			{#if photo}
				<div class="pair">
					<label>
						{tr('Smallest size (KB)')}
						<input
							class="input mono"
							inputmode="numeric"
							maxlength="4"
							autocomplete="off"
							bind:value={min}
						/>
					</label>
					<label>
						{tr('Largest size (KB)')}
						<input
							class="input mono"
							inputmode="numeric"
							maxlength="4"
							autocomplete="off"
							bind:value={max}
						/>
					</label>
				</div>
				{#if range.error}<p role="alert">{tr(range.error)}</p>{/if}
				<label class="check">
					<input type="checkbox" bind:checked={keep} />
					<span>{tr('Keep the photo’s pixel size')}</span>
				</label>
				<p class="hint">
					{keep
						? tr(
								'Up to {count} px on the longest side. The picture may look rougher at a small KB size.',
								{
									count: LONGEST_SIDE
								}
							)
						: tr('Large photos are saved with fewer pixels, so they stay clear at your KB size.')}
				</p>
			{/if}
		</section>
		<section class="card panel" aria-labelledby="stamp-preview">
			<h2 id="stamp-preview">{tr('Preview')}</h2>
			{#if layout?.result}
				<div class="stage" role="img" aria-label={described}>
					<canvas bind:this={canvas}></canvas>
				</div>
				<p class="hint">
					{tr('{width} × {height} px', {
						width: layout.result.width,
						height: layout.result.height
					})}
				</p>
			{:else if layout?.error}
				<p role="alert">{tr(layout.error)}</p>
			{:else}
				<div class="stage">
					<p class="hint">{tr('Choose a photo to see it here.')}</p>
				</div>
			{/if}
			{#if ready}
				<BuildDownload label={tr('Download {format}', { format: 'JPG' })} {build} />
				{#if receipt}
					<p class="tile" role="status">
						<strong>JPG</strong>
						{receipt}
					</p>
				{/if}
			{/if}
			<p class="hint">
				{tr('The saved copy leaves out location and camera details.')}
			</p>
		</section>
	</div>
</Workspace>

<style>
	.pick {
		padding: var(--s-3);
	}
	/* A white strip needs an edge against a white card. */
	canvas {
		outline: 1px solid var(--line-strong);
	}
	.pick span {
		flex: 1 1 8rem;
		overflow-wrap: anywhere;
	}
</style>
