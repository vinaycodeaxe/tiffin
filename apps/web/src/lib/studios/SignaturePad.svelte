<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import type { Signature } from './signature';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Button from '#lib/ui/Button.svelte';

	let { onsave, onclose }: { onsave: (s: Signature) => void; onclose: () => void } = $props();

	let dialog: HTMLDialogElement | undefined = $state();
	let pad: HTMLCanvasElement | undefined = $state();
	let tab = $state<'draw' | 'type' | 'upload'>('draw');
	let ink = $state<'#111827' | '#1d3fbf'>('#1d3fbf');
	let typed = $state('');
	let font = $state(0);
	let upload = $state<HTMLImageElement | null>(null);
	let drawn = $state(false);
	let error = $state<string | null>(null);

	const FONTS = [
		{
			label: 'Flowing',
			css: "italic 400 {px}px 'Snell Roundhand', 'Segoe Script', 'Brush Script MT', 'URW Chancery L', cursive"
		},
		{
			label: 'Classic',
			css: "italic 400 {px}px 'Apple Chancery', 'Lucida Handwriting', 'Monotype Corsiva', cursive"
		},
		{
			label: 'Neat',
			css: "italic 500 {px}px 'Bradley Hand', 'Segoe Print', 'Comic Sans MS', cursive"
		}
	];

	onMount(() => {
		dialog?.showModal();
		setupPad();
	});

	function setupPad() {
		if (!pad) return;
		const dpr = Math.min(3, devicePixelRatio || 1);
		const rect = pad.getBoundingClientRect();
		pad.width = Math.round(rect.width * dpr);
		pad.height = Math.round(rect.height * dpr);
		const ctx = pad.getContext('2d')!;
		ctx.lineCap = 'round';
		ctx.lineJoin = 'round';
	}

	let last: { x: number; y: number } | null = null;
	let mid: { x: number; y: number } | null = null;

	function point(e: PointerEvent) {
		const r = pad!.getBoundingClientRect();
		return {
			x: ((e.clientX - r.left) / r.width) * pad!.width,
			y: ((e.clientY - r.top) / r.height) * pad!.height
		};
	}

	function down(e: PointerEvent) {
		if (!pad) return;
		pad.setPointerCapture(e.pointerId);
		last = point(e);
		mid = last;
		const ctx = pad.getContext('2d')!;
		ctx.fillStyle = ink;
		ctx.beginPath();
		ctx.arc(last.x, last.y, width(e) / 2, 0, Math.PI * 2);
		ctx.fill();
		drawn = true;
	}

	function width(e: PointerEvent) {
		const dpr = pad!.width / pad!.getBoundingClientRect().width;
		const pressure = e.pointerType === 'pen' && e.pressure > 0 ? 0.6 + e.pressure : 1;
		return 2.6 * dpr * pressure;
	}

	function move(e: PointerEvent) {
		if (!last || !pad) return;
		const p = point(e);
		const m = { x: (last.x + p.x) / 2, y: (last.y + p.y) / 2 };
		const ctx = pad.getContext('2d')!;
		ctx.strokeStyle = ink;
		ctx.lineWidth = width(e);
		ctx.beginPath();
		ctx.moveTo(mid!.x, mid!.y);
		ctx.quadraticCurveTo(last.x, last.y, m.x, m.y);
		ctx.stroke();
		last = p;
		mid = m;
	}

	function up() {
		last = null;
		mid = null;
	}

	function clear() {
		const ctx = pad?.getContext('2d');
		ctx?.clearRect(0, 0, pad!.width, pad!.height);
		drawn = false;
	}

	async function pickImage(file: File | undefined) {
		error = null;
		if (!file) return;
		const img = new Image();
		img.src = URL.createObjectURL(file);
		try {
			await img.decode();
			upload = img;
		} catch {
			error = "Couldn't read that image.";
		}
	}

	/** Crop to the inked area (alpha > 0) with a small margin. */
	function trim(canvas: HTMLCanvasElement): HTMLCanvasElement | null {
		const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
		const { width: w, height: h } = canvas;
		const data = ctx.getImageData(0, 0, w, h).data;
		let x0 = w;
		let y0 = h;
		let x1 = -1;
		let y1 = -1;
		for (let y = 0; y < h; y++) {
			for (let x = 0; x < w; x++) {
				if (data[(y * w + x) * 4 + 3]! > 8) {
					if (x < x0) x0 = x;
					if (x > x1) x1 = x;
					if (y < y0) y0 = y;
					if (y > y1) y1 = y;
				}
			}
		}
		if (x1 < 0) return null;
		const pad = Math.round(Math.max(w, h) * 0.01);
		x0 = Math.max(0, x0 - pad);
		y0 = Math.max(0, y0 - pad);
		x1 = Math.min(w - 1, x1 + pad);
		y1 = Math.min(h - 1, y1 + pad);
		const out = document.createElement('canvas');
		out.width = x1 - x0 + 1;
		out.height = y1 - y0 + 1;
		out
			.getContext('2d')!
			.drawImage(canvas, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
		return out;
	}

	function fromTyped(): HTMLCanvasElement {
		const c = document.createElement('canvas');
		const px = 120;
		const ctx = c.getContext('2d')!;
		const fontCss = FONTS[font]!.css.replace('{px}', String(px));
		ctx.font = fontCss;
		const w = Math.ceil(ctx.measureText(typed).width + px);
		c.width = w;
		c.height = Math.ceil(px * 1.8);
		const ctx2 = c.getContext('2d')!;
		ctx2.font = fontCss;
		ctx2.fillStyle = ink;
		ctx2.textBaseline = 'middle';
		ctx2.fillText(typed, px / 2, c.height / 2);
		return c;
	}

	/** Make the paper transparent: light pixels fade out, ink keeps its colour. */
	function fromUpload(img: HTMLImageElement): HTMLCanvasElement {
		const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
		const c = document.createElement('canvas');
		c.width = Math.round(img.naturalWidth * scale);
		c.height = Math.round(img.naturalHeight * scale);
		const ctx = c.getContext('2d', { willReadFrequently: true })!;
		ctx.drawImage(img, 0, 0, c.width, c.height);
		const d = ctx.getImageData(0, 0, c.width, c.height);
		const p = d.data;
		for (let i = 0; i < p.length; i += 4) {
			const lum = 0.299 * p[i]! + 0.587 * p[i + 1]! + 0.114 * p[i + 2]!;
			const a = lum > 215 ? 0 : lum < 150 ? 255 : Math.round(((215 - lum) / 65) * 255);
			p[i + 3] = Math.min(p[i + 3]!, a);
		}
		ctx.putImageData(d, 0, 0);
		return c;
	}

	async function save() {
		error = null;
		const source =
			tab === 'draw' ? pad! : tab === 'type' ? fromTyped() : upload ? fromUpload(upload) : null;
		const cropped = source ? trim(source) : null;
		if (!cropped) {
			error =
				tab === 'draw'
					? 'Draw your signature first.'
					: tab === 'type'
						? 'Type your name first.'
						: 'Choose an image first.';
			return;
		}
		const blob = await new Promise<Blob | null>((r) => cropped.toBlob(r, 'image/png'));
		if (!blob) return;
		onsave({ blob, url: URL.createObjectURL(blob), ratio: cropped.width / cropped.height });
		dialog?.close();
	}

	const ready = $derived(tab === 'draw' ? drawn : tab === 'type' ? !!typed.trim() : !!upload);
</script>

<dialog bind:this={dialog} class="sheet" aria-labelledby="sig-title" {onclose}>
	<div class="head">
		<h2 id="sig-title">{tr('Your signature')}</h2>
		<Button
			variant="ghost"
			size="sm"
			icon="x"
			onclick={() => dialog?.close()}
			aria-label={tr('Close')}
		></Button>
	</div>
	<Segmented
		label={tr('How to sign')}
		bind:value={tab}
		options={[
			{ value: 'draw', label: 'Draw', icon: 'pen-line' },
			{ value: 'type', label: 'Type it', icon: 'type' },
			{ value: 'upload', label: 'Upload', icon: 'image-plus' }
		]}
	/>

	<div class="area">
		<div class="drawwrap" hidden={tab !== 'draw'}>
			<canvas
				bind:this={pad}
				class="pad"
				onpointerdown={down}
				onpointermove={move}
				onpointerup={up}
				onpointercancel={up}
				aria-label={tr('Signature drawing area — draw with your mouse, finger or pen')}
			></canvas>
			<span class="line" aria-hidden="true"></span>
			{#if drawn}<button type="button" class="clear" onclick={clear}>{tr('Clear')}</button>{/if}
		</div>
		{#if tab === 'type'}
			<input
				class="input"
				bind:value={typed}
				placeholder={tr('Type your full name')}
				aria-label={tr('Your name')}
			/>
			<div class="fonts" role="radiogroup" aria-label={tr('Style')}>
				{#each FONTS as f, i (f.label)}
					<button
						type="button"
						role="radio"
						aria-checked={font === i}
						class="font"
						style:font={f.css.replace('{px}', '30')}
						style:color={ink}
						onclick={() => (font = i)}
					>
						{typed || tr('Your name')}
					</button>
				{/each}
			</div>
		{:else if tab === 'upload'}
			<label class="file">
				<span>{tr('Choose a photo of your signature on white paper')}</span>
				<input
					type="file"
					accept="image/*"
					onchange={(e) => pickImage(e.currentTarget.files?.[0])}
				/>
			</label>
			{#if upload}<img class="preview" src={upload.src} alt={tr('Uploaded signature')} />{/if}
			<p class="muted small">{tr('The white paper becomes transparent automatically.')}</p>
		{/if}
	</div>

	<div class="foot">
		<div class="inks" role="radiogroup" aria-label={tr('Ink colour')}>
			<button
				type="button"
				role="radio"
				aria-checked={ink === '#1d3fbf'}
				class="ink"
				style:--c="#1d3fbf"
				onclick={() => (ink = '#1d3fbf')}
				aria-label={tr('Blue ink')}
			></button>
			<button
				type="button"
				role="radio"
				aria-checked={ink === '#111827'}
				class="ink"
				style:--c="#111827"
				onclick={() => (ink = '#111827')}
				aria-label={tr('Black ink')}
			></button>
		</div>
		{#if error}<p class="err" role="alert">{tr(error)}</p>{/if}
		<Button variant="primary" icon="check" onclick={save} disabled={!ready}>
			{tr('Use signature')}
		</Button>
	</div>
	<p class="muted small">
		{tr('Your signature stays on this device and is forgotten when you close the tab.')}
	</p>
</dialog>

<style>
	.sheet {
		width: min(640px, calc(100vw - 24px));
		max-height: calc(100dvh - 24px);
		padding: var(--s-5);
		border: 1px solid var(--line);
		border-radius: var(--r-sheet);
		background: var(--surface);
		color: var(--text);
		box-shadow: var(--shadow-2);
	}
	.sheet[open] {
		display: flex;
		flex-direction: column;
		gap: var(--s-4);
	}
	.sheet::backdrop {
		background: rgb(0 0 0 / 0.55);
		backdrop-filter: blur(2px);
	}
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}
	h2 {
		font-size: var(--fs-20);
	}
	.area {
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
		min-height: 220px;
	}
	.drawwrap {
		position: relative;
	}
	.drawwrap[hidden] {
		display: none;
	}
	.pad {
		width: 100%;
		height: 220px;
		background: #fff;
		border-radius: var(--r-tile);
		touch-action: none;
		cursor: crosshair;
	}
	.line {
		position: absolute;
		left: 8%;
		right: 8%;
		bottom: 52px;
		border-bottom: 1.5px dashed #c5cad3;
		pointer-events: none;
	}
	.clear {
		position: absolute;
		top: 8px;
		right: 8px;
		min-height: 32px;
		padding: 0 12px;
		border-radius: 999px;
		border: 1px solid #d5d9e0;
		background: #fff;
		color: #333;
		cursor: pointer;
	}
	.fonts {
		display: grid;
		gap: var(--s-2);
	}
	.font {
		min-height: 64px;
		padding: 0 var(--s-4);
		text-align: start;
		background: #fff;
		border: 2px solid transparent;
		border-radius: var(--r-tile);
		cursor: pointer;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}
	.font[aria-checked='true'] {
		border-color: var(--primary);
	}
	.file {
		display: flex;
		flex-direction: column;
		gap: 8px;
		font-size: var(--fs-14);
	}
	.preview {
		max-height: 180px;
		object-fit: contain;
		background: #fff;
		border-radius: var(--r-tile);
	}
	.foot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-3);
		flex-wrap: wrap;
	}
	.inks {
		display: flex;
		gap: 10px;
	}
	.ink {
		width: 32px;
		height: 32px;
		border-radius: 50%;
		border: 3px solid var(--surface);
		background: var(--c);
		box-shadow: 0 0 0 1px var(--line-strong);
		cursor: pointer;
	}
	.ink[aria-checked='true'] {
		box-shadow: 0 0 0 2px var(--primary);
	}
	.err {
		color: var(--danger);
		font-size: var(--fs-14);
	}
	.small {
		font-size: var(--fs-12);
	}
</style>
