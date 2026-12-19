import {
	renameFile,
	sniffBlob,
	ToolError,
	type Params,
	type TFile,
	type UiMessage
} from '@tiffin/core';
import type { ImageType, Preset, Reading, Role, Rule } from '@tiffin/tools/lib/application';
import type { Verdict } from '@tiffin/tools/lib/byte-limits';
import { decodeImage, formatFromMime, FORMAT_EXT } from '@tiffin/tools/lib/image';
import { canvasToBlob } from '@tiffin/tools/lib/pdfjs';
import { throwIfAborted, u8Part } from '@tiffin/tools/lib/util';
import { catalogue } from '#lib/catalogue.js';
import { executor, getDevice } from '#lib/engine/executor.js';
import { openDocument, pagePreview } from './pdf';

export interface CheckedFile {
	file: TFile;
	reading: Reading;
	preview: Blob;
}

export interface SlotStatus {
	tone: Verdict | 'busy' | 'missing';
	label: string;
	action: string;
}

export async function inspect(input: TFile, role: Role, signal: AbortSignal): Promise<CheckedFile> {
	const { name, blob } = input;
	const bytes = blob.size;
	if (role === 'pdf') {
		const { doc, close } = await openDocument(input, signal);
		try {
			const signed = !!(await doc.getSignatures())?.length;
			const preview = await pagePreview(doc, 1);
			for (let n = 2; n <= doc.numPages; n++) {
				throwIfAborted(signal);
				const page = await doc.getPage(n);
				await page.getOperatorList();
				page.cleanup();
			}
			return {
				file: { name, type: 'application/pdf', blob },
				reading: { name, bytes, format: 'pdf', pages: doc.numPages, signed },
				preview
			};
		} finally {
			await close();
		}
	}
	if (bytes > 30_000_000)
		throw new ToolError('This image is too large for this preview.', 'Choose a copy under 30 MB.');
	// No extension fallback: a renamed file must both identify and decode as an allowed input.
	const type = await sniffBlob(blob);
	const format = formatFromMime(type);
	if (!format || format === 'avif')
		throw new ToolError(
			'Choose a JPEG, PNG or WebP image.',
			'Changing the extension is not a conversion.'
		);
	const file = { name, type, blob: blob.slice(0, bytes, type) };
	throwIfAborted(signal);
	const bitmap = await decodeImage(file, getDevice());
	const { width, height } = bitmap;
	bitmap.close();
	return { file, reading: { name, bytes, format, width, height }, preview: file.blob };
}

export interface ImageFix {
	format: ImageType;
	fit: 'contain' | 'cover';
	width: number;
	height: number;
}

export function initialFix(reading: Reading, rule: Rule): ImageFix | undefined {
	if (reading.format === 'pdf') return;
	const { width, height } = reading;
	const format =
		rule.format === 'image' || rule.format === 'live' || rule.format === 'pdf'
			? reading.format
			: rule.format;
	const w = Math.min(width, rule.maxWidth ?? width, 8192);
	const h = Math.min(height, rule.maxHeight ?? height, 8192);
	const low = Math.max(rule.minRatio ?? 0, (rule.minWidth ?? 1) / h);
	const high = Math.min(rule.maxRatio ?? Infinity, w / (rule.minHeight ?? 1));
	let ratio = width / height;
	if (low <= high && (ratio < low || ratio > high)) {
		ratio =
			rule.minRatio && rule.maxRatio ? (low + high) / 2 : Math.min(high, Math.max(low, ratio));
	}
	const scale = Math.min(w / ratio, h);
	const cap = Math.sqrt(16_000_000 / ratio);
	const round = scale > cap ? Math.floor : Math.round;
	return {
		format,
		fit: 'contain',
		width: Math.max(1, round(Math.min(scale, cap) * ratio)),
		height: Math.max(1, round(Math.min(scale, cap)))
	};
}

export async function fixCopy(
	original: CheckedFile,
	rule: Rule,
	preset: Preset,
	image: ImageFix | undefined,
	signal: AbortSignal,
	progress: (message: UiMessage) => void
): Promise<TFile> {
	const { file, reading } = original;
	const { registry } = await catalogue();
	const tool = registry.require(image ? 'image.resize' : 'pdf.compress');
	let params: Params;
	if (image) {
		const { width, height, fit, format } = image;
		if (
			![width, height].every((n) => Number.isInteger(n) && n > 0 && n <= 8192) ||
			width * height > 16_000_000
		)
			throw new ToolError(
				'Use whole pixel sizes up to 8,192 per side and 16 million pixels in total.'
			);
		params = {
			width,
			height,
			fit,
			format,
			upscale: false,
			quality: 95,
			targetBytes: (rule.maxKB ?? 0) * 1000
		};
	} else {
		if (reading.format !== 'pdf' || reading.signed)
			throw new ToolError('Keep this original. Check only.');
		params = rule.maxKB ? { mode: 'target-kb', targetKB: rule.maxKB } : { mode: 'balanced' };
	}
	// A target-size encode can make several WASM passes. Terminate its worker on cancellation.
	const [result] = await executor.run({ ...tool, heavy: true }, [file], params, {
		signal,
		onProgress: (_, message) => {
			if (message) progress(message);
		},
		onLog: progress
	});
	if (!result) throw new ToolError('No copy was produced. Your original is unchanged.');
	if (!image && result.blob.size >= file.blob.size)
		throw new ToolError(
			'Could not make a smaller PDF.',
			'Try a lower-resolution scan or a new export. Your original is unchanged.'
		);
	const name = image
		? renameFile(file.name, { ext: FORMAT_EXT[image.format], suffix: 'checked' })
		: preset === 'gate-2027'
			? file.name
			: renameFile(file.name, { ext: 'pdf', suffix: 'compressed' });
	return { ...result, name };
}

export async function exampleSignature(): Promise<TFile> {
	const canvas = document.createElement('canvas');
	canvas.width = 960;
	canvas.height = 320;
	const g = canvas.getContext('2d');
	if (!g) throw new ToolError('Could not draw the example.');
	g.fillStyle = '#fff';
	g.fillRect(0, 0, 960, 320);
	g.strokeStyle = '#17396f';
	g.lineWidth = 6;
	g.lineCap = 'round';
	g.beginPath();
	for (let x = 100; x < 850; x++) {
		const wave = 75 * Math.sin(x / 37) * Math.cos(x / 70);
		g.lineTo(x + 32 * Math.cos(x / 19), 150 + wave);
	}
	g.moveTo(170, 254);
	g.quadraticCurveTo(460, 185, 800, 240);
	g.stroke();
	return {
		name: 'example-lines.png',
		type: 'image/png',
		blob: await canvasToBlob(canvas, 'image/png')
	};
}

/** A single illustrated scan. Paper grain makes the lossless image genuinely compressible. */
export async function examplePdf(): Promise<TFile> {
	const { PDFDocument } = await import('@cantoo/pdf-lib');
	const canvas = document.createElement('canvas');
	canvas.width = 760;
	canvas.height = 960;
	const g = canvas.getContext('2d');
	if (!g) throw new ToolError('Could not draw the sample scan.');
	const paper = g.createImageData(canvas.width, canvas.height);
	let seed = 42;
	for (let i = 0; i < paper.data.length; i += 4) {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		paper.data[i] = paper.data[i + 1] = paper.data[i + 2] = 224 + (seed >>> 27);
		paper.data[i + 3] = 255;
	}
	g.putImageData(paper, 0, 0);
	g.fillStyle = '#17396f';
	g.fillRect(64, 68, 632, 10);
	g.font = 'bold 86px sans-serif';
	g.fillText('PDF', 64, 202);
	g.font = '36px sans-serif';
	g.fillText('1 / 1', 596, 200);
	for (let i = 0; i < 12; i++) {
		g.fillStyle = i % 4 === 0 ? '#116563' : '#728190';
		g.fillRect(64, 284 + i * 48, i % 4 === 0 ? 264 : 632 - (i % 3) * 52, 14);
	}
	const scan = await canvasToBlob(canvas, 'image/png');
	const pdf = await PDFDocument.create();
	const image = await pdf.embedPng(await scan.arrayBuffer());
	pdf.addPage([380, 480]).drawImage(image, { width: 380, height: 480 });
	const type = 'application/pdf';
	return { name: 'example-scan.pdf', type, blob: new Blob([u8Part(await pdf.save())], { type }) };
}
