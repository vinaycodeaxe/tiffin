import { tr } from '#lib/i18n/messages.svelte.js';
import { onMount } from 'svelte';
import { ToolError, uiLabel, type TFile, type UiMessage } from '@tiffin/core';

import { MAX_SIDE } from '@tiffin/tools/lib/creator';
import { canvasToBlob } from '@tiffin/tools/lib/pdfjs';
import { stillMB } from '@tiffin/tools/lib/still-limits';
import { openStill, stillArea } from '@tiffin/tools/lib/stills';
import { throwIfAborted, tick } from '@tiffin/tools/lib/util';
import { getDevice } from '#lib/engine/executor.js';
import { loadError } from '#lib/offline.js';

export type Intake = { takeFiles: () => TFile[]; accept: string[] };
export interface Artwork {
	name: string;
	width: number;
	height: number;
	file: TFile;
	thumb: TFile;
}

export function limits() {
	return tr(
		'Still JPEG, PNG or WebP · {stillMB} MB each · up to {MAX_SIDE} px per side and {value} megapixels here',
		{ stillMB, MAX_SIDE, value: stillArea(getDevice()) / 1e6 }
	);
}

export function problem(error: unknown, fallback: string) {
	return error instanceof ToolError ? error.detail : loadError(error, fallback);
}

export function context(canvas: HTMLCanvasElement, width: number, height: number) {
	canvas.width = width;
	canvas.height = height;
	const g = canvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
	if (!g) throw new ToolError('Could not create a canvas. Try a smaller image or another browser.');
	return g;
}

/** Previews never keep another full-size decoded image around. */
export async function thumbnail(image: ImageBitmap, side: number): Promise<TFile> {
	const scale = Math.min(1, side / Math.max(image.width, image.height));
	const canvas = document.createElement('canvas');
	try {
		const g = context(
			canvas,
			Math.max(1, Math.round(image.width * scale)),
			Math.max(1, Math.round(image.height * scale))
		);
		g.drawImage(image, 0, 0, canvas.width, canvas.height);
		const type = 'image/png';
		return { type, name: 'preview.png', blob: await canvasToBlob(canvas, type) };
	} finally {
		canvas.width = canvas.height = 0;
	}
}

export class StillSlot {
	image = $state.raw<ImageBitmap>();
	preview = $state.raw<TFile>();
	name = $state('');
	loading = $state(false);
	error = $state<UiMessage>('');
	private controller?: AbortController;

	constructor(private previewSide?: number) {}

	clear() {
		this.controller?.abort();
		this.image?.close();
		this.image = this.preview = undefined;
		this.name = this.error = '';
		this.loading = false;
	}

	async open(files: (File | TFile)[]) {
		this.clear();
		if (files.length !== 1) {
			this.error = uiLabel('Choose one image for this slot.');
			return;
		}
		const { signal } = (this.controller = new AbortController());
		this.loading = true;
		let bitmap: ImageBitmap | undefined;
		try {
			const { file, image } = await openStill(files[0]!, getDevice(), signal);
			bitmap = image;
			const preview = this.previewSide ? await thumbnail(image, this.previewSide) : undefined;
			if (signal.aborted) return;
			this.image = image;
			this.preview = preview;
			this.name = file.name;
			bitmap = undefined;
		} catch (error) {
			if (!signal.aborted)
				this.error = problem(error, 'Could not open that image. Try another file.');
		} finally {
			bitmap?.close();
			if (!signal.aborted) this.loading = false;
		}
	}
}

export function useStill(takeFiles: Intake['takeFiles']) {
	const source = new StillSlot();
	onMount(() => {
		const files = takeFiles();
		if (files.length) void source.open(files);
		return () => source.clear();
	});
	return source;
}

/** Native coordinates throughout. Limit temporary pixel buffers to a strip and yield between strips. */
export async function paint(
	canvas: HTMLCanvasElement,
	image: ImageBitmap,
	signal: AbortSignal,
	transform: (pixels: ImageData, y: number, g: CanvasRenderingContext2D) => void
) {
	const { width, height } = image;
	const g = context(canvas, width, height);
	g.drawImage(image, 0, 0);
	const rows = Math.max(1, Math.floor(200_000 / width));
	for (let y = 0; y < height; y += rows) {
		if (y) await tick();
		throwIfAborted(signal);
		const pixels = g.getImageData(0, y, width, Math.min(height - y, rows));
		transform(pixels, y, g);
		g.putImageData(pixels, 0, y);
	}
}
