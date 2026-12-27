import type { Component } from 'svelte';
import type { Params, TFile, ToolMeta } from '@tiffin/core';

/** Props every tool assist panel receives from the transform workspace. */
export interface AssistProps {
	files: TFile[];
	params: Params;
	onparams: (p: Params) => void;
	tool?: ToolMeta;
	/** Text typed into the paste box, when that is the input. */
	text?: string;
	/** Add files as inputs (e.g. photos or recordings made inside the assist). */
	onfiles?: (files: File[]) => void;
}

/** Every assist panel, by its tool's `ui`. They load after the page. */
export const assists: Record<string, () => Promise<{ default: Component<AssistProps> }>> = {
	'pdf-pages': () => import('./PdfPagesAssist.svelte'),
	'pdf-split': () => import('./PdfSplitAssist.svelte'),
	'pdf-slides': () => import('./PdfSlidesAssist.svelte'),
	'office-size': () => import('./OfficeSizeAssist.svelte'),
	'pdf-redact': () => import('./PdfRedactAssist.svelte'),
	'image-exif': () => import('./ExifAssist.svelte'),
	text: () => import('./TextAssist.svelte'),
	barcode: () => import('./BarcodeAssist.svelte'),
	scrub: () => import('./ScrubAssist.svelte'),
	'pdf-crop': () => import('./PdfCropAssist.svelte'),
	'pdf-region': () => import('./PdfCropAssist.svelte'),
	'pdf-scan': () => import('./PdfScanAssist.svelte'),
	'pdf-print-colours': () => import('./PdfColoursAssist.svelte'),
	watermark: () => import('./WatermarkAssist.svelte'),
	'media-range': () => import('./MediaRangeAssist.svelte'),
	'split-plan': () => import('./SplitAssist.svelte'),
	'image-crop': () => import('./CropAssist.svelte'),
	'image-areas': () => import('./AreasAssist.svelte'),
	'image-palette': () => import('./PaletteAssist.svelte'),
	'image-trace': () => import('./TraceAssist.svelte'),
	'zip-contents': () => import('./ZipAssist.svelte'),
	'archive-tree': () => import('./ArchiveAssist.svelte')
};
