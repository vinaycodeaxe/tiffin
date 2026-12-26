import { tr } from '#lib/i18n/messages.svelte.js';
import { onMount } from 'svelte';
import { ToolError, uiLabel, type TFile, type UiMessage } from '@tiffin/core';

import { canvasToBlob } from '@tiffin/tools/lib/pdfjs';
import { stillMB } from '@tiffin/tools/lib/still-limits';
import {
	drawStill,
	LargeStill,
	measureStill,
	openStill,
	shrink,
	wholeLimit,
	type Size
} from '@tiffin/tools/lib/stills';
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

export const limits = () => `${tr('JPEG, PNG or WebP')} · ${stillMB} MB`;
/** Beside a limit for all the pictures of a set. */
export const eachLimit = () => tr('Use images up to {stillMB} MB each.', { stillMB });

export function problem(error: unknown, fallback: string) {
	return error instanceof ToolError ? error.description : loadError(error, fallback);
}

/** Says once that a result has fewer pixels than the picture it's made from. A line never ends inside a size. */
export function smallerNote(from?: Size, to?: Size) {
	if (!from || !to || to.width >= from.width) return '';
	return tr('Made smaller to fit: {sourceWidth} × {sourceHeight} → {width} × {height} pixels', {
		sourceWidth: from.width,
		sourceHeight: from.height,
		...to
	}).replaceAll(' × ', '\u00a0×\u00a0');
}

export function context(canvas: HTMLCanvasElement, width: number, height: number) {
	canvas.width = width;
	canvas.height = height;
	const g = canvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
	if (!g) throw new ToolError('Could not create a canvas. Try a smaller image or another browser.');
	return g;
}

/** Previews never keep another full-size decoded image around. */
export async function thumbnail(
	image: ImageBitmap,
	side: number,
	type = 'image/png'
): Promise<TFile> {
	const scale = Math.min(1, side / Math.max(image.width, image.height));
	const canvas = document.createElement('canvas');
	try {
		const g = context(
			canvas,
			Math.max(1, Math.round(image.width * scale)),
			Math.max(1, Math.round(image.height * scale))
		);
		g.imageSmoothingQuality = 'high';
		g.drawImage(image, 0, 0, canvas.width, canvas.height);
		return { type, name: 'preview.png', blob: await canvasToBlob(canvas, type, 0.95) };
	} finally {
		canvas.width = canvas.height = 0;
	}
}

interface SlotOptions {
	previewSide?: number;
	/**
	 * What a tool needs of a picture:
	 * - `size`: only how large it is. There's no `image`.
	 * - `preview`: enough pixels to look at.
	 * - `download`: a preview to work on, and the whole picture for the file (`drawWhole`).
	 * - `exact`: every pixel, or fewer once the person agrees (`shrinkToFit`).
	 */
	need?: 'size' | 'preview' | 'download' | 'exact';
	/** How many copies of the whole picture the tool holds. */
	copies?: number;
}

export class StillSlot {
	/** To look at and work on. It can have fewer pixels than the picture. */
	image = $state.raw<ImageBitmap>();
	preview = $state.raw<TFile>();
	file = $state.raw<TFile>();
	/** The picture's own size, and the size of what's made from it. */
	size = $state.raw<Size>();
	used = $state.raw<Size>();
	loading = $state(false);
	error = $state<UiMessage>('');
	/** Opens it with fewer pixels, where that's the only way and up to the person. */
	shrinkToFit = $state.raw<() => void>();
	readonly name = $derived(this.file?.name ?? '');
	private controller?: AbortController;

	constructor(private options: SlotOptions = {}) {}

	private limit() {
		return wholeLimit(getDevice(), this.options.copies);
	}

	clear() {
		this.controller?.abort();
		this.image?.close();
		this.image = this.preview = this.file = this.size = this.used = undefined;
		this.shrinkToFit = undefined;
		this.error = '';
		this.loading = false;
	}

	/** `agreed` to fewer pixels. `first` is something to wait for: reading a large photo takes several times its memory. */
	async open(
		files: (File | TFile)[],
		{ agreed = false, first }: { agreed?: boolean; first?: Promise<void> } = {}
	) {
		this.clear();
		if (files.length !== 1) {
			this.error = uiLabel('Choose one image for this slot.');
			return;
		}
		const { signal } = (this.controller = new AbortController());
		const { previewSide, need = 'preview' } = this.options;
		this.loading = true;
		let bitmap: ImageBitmap | undefined;
		try {
			await first;
			if (signal.aborted) return;
			if (need === 'size') {
				const { file, size } = await measureStill(files[0]!, getDevice(), signal);
				this.size = this.used = size;
				this.file = file;
				return;
			}
			const { file, image, width, height } = await openStill(
				files[0]!,
				getDevice(),
				signal,
				need === 'exact' ? this.limit() : undefined,
				need === 'exact' && !agreed
			);
			bitmap = image;
			const preview = previewSide ? await thumbnail(image, previewSide) : undefined;
			if (signal.aborted) return;
			this.size = { width, height };
			this.used = { width: image.width, height: image.height };
			if (need === 'download' && image.width < width) {
				const whole = shrink(this.size, this.limit());
				if (whole.width > image.width) this.used = whole;
			}
			this.image = image;
			this.preview = preview;
			this.file = file;
			bitmap = undefined;
		} catch (error) {
			if (signal.aborted) return;
			this.error = problem(error, 'Could not open that image. Try another file.');
			if (error instanceof LargeStill)
				this.shrinkToFit = () => void this.open(files, { agreed: true });
		} finally {
			bitmap?.close();
			if (!signal.aborted) this.loading = false;
		}
	}

	/** The picture for the download, where the preview has fewer pixels. The caller releases its canvas. */
	drawWhole(signal: AbortSignal) {
		return drawStill(this.file!, getDevice(), signal, this.limit());
	}
}

export function useStill(takeFiles: Intake['takeFiles'], options?: SlotOptions) {
	const source = new StillSlot(options);
	onMount(() => {
		const files = takeFiles();
		if (files.length) void source.open(files);
		return () => source.clear();
	});
	return source;
}

type Transform = (pixels: ImageData, y: number, g: CanvasRenderingContext2D) => void;

/** Native coordinates throughout. Limit temporary pixel buffers to a strip and yield between strips. */
async function transformStrips(
	g: CanvasRenderingContext2D,
	signal: AbortSignal,
	transform: Transform,
	area = 200_000
) {
	const { width, height } = g.canvas;
	const rows = Math.max(1, Math.floor(area / width));
	for (let y = 0; y < height; y += rows) {
		if (y) await tick();
		throwIfAborted(signal);
		const pixels = g.getImageData(0, y, width, Math.min(height - y, rows));
		transform(pixels, y, g);
		g.putImageData(pixels, 0, y);
	}
}

export async function paint(
	canvas: HTMLCanvasElement,
	image: ImageBitmap,
	signal: AbortSignal,
	transform: Transform
) {
	const g = context(canvas, image.width, image.height);
	g.drawImage(image, 0, 0);
	await transformStrips(g, signal, transform);
}

/**
 * The download of a tool that works on a smaller preview: the same changes, made to the whole picture. `finish` draws what
 * lies over it, in the preview's coordinates.
 */
export async function paintWhole(
	source: StillSlot,
	signal: AbortSignal,
	transform: Transform,
	finish?: (g: CanvasRenderingContext2D) => void
) {
	const { width, height } = source.image!;
	const g = await source.drawWhole(signal);
	const { canvas } = g;
	try {
		await transformStrips(g, signal, transform, 1_000_000);
		g.scale(canvas.width / width, canvas.height / height);
		finish?.(g);
		return canvas;
	} catch (error) {
		canvas.width = canvas.height = 0;
		throw error;
	}
}
