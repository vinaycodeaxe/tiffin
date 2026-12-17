import { ToolError } from '@tiffin/core';
import type { Word } from 'tesseract.js';
import { findPii } from './pii';
import { fontFor } from './watermark';

type Size = { width: number; height: number };
export type Box = Size & { left: number; top: number };
export type Mark = { box: Box; kind: 'cover' | 'outline' } | { box: Box; kind: 'label'; text: string };
export type Suggestion = { box: Box; kind: 'email' | 'name' | 'phone' | 'ID' };

export function validBox(b: Box, size: Size) {
	return [b.left, b.top, b.width, b.height].every(Number.isInteger) &&
		b.left >= 0 && b.top >= 0 && b.width > 0 && b.height > 0 &&
		b.left + b.width <= size.width && b.top + b.height <= size.height;
}

/** Dragging in either direction must cover every touched source pixel, including fractional edges. */
export function pixelBox(size: Size, x0: number, y0: number, x1: number, y1: number): Box {
	const left = Math.max(0, Math.floor(Math.min(x0, x1)));
	const top = Math.max(0, Math.floor(Math.min(y0, y1)));
	return {
		left, top,
		width: Math.min(size.width, Math.ceil(Math.max(x0, x1))) - left,
		height: Math.min(size.height, Math.ceil(Math.max(y0, y1))) - top
	};
}

type ReadLine = { words: Pick<Word, 'text' | 'bbox'>[] };

/** Keep only the type and bounds of each guess, never the OCR transcript. */
export function locateDetails(lines: ReadLine[], size: Size) {
	const found: Suggestion[] = [];
	for (const line of lines) {
		let text = '';
		const words = line.words.map(({ text: raw, bbox }) => {
			const word = raw.trim();
			if (text && !text.endsWith('@') && !word.startsWith('@')) text += ' ';
			const start = text.length;
			text += word;
			return { start, end: text.length, bbox };
		});
		const matches = findPii(text, { emails: true, phones: true, ids: true });
		function add(kind: Suggestion['kind'], start: number, end: number) {
			const boxes = words.filter((w) => w.end > start && w.start < end).map((w) => w.bbox);
			if (!boxes.length) return;
			const box = pixelBox(size,
				Math.min(...boxes.map((b) => b.x0)) - 4, Math.min(...boxes.map((b) => b.y0)) - 4,
				Math.max(...boxes.map((b) => b.x1)) + 4, Math.max(...boxes.map((b) => b.y1)) + 4
			);
			if (validBox(box, size)) found.push({ kind, box });
			if (found.length > 60) throw new ToolError('More than 60 possible details. Review manually or use a smaller screenshot.');
		}
		for (const m of matches) add(m.kind === 'email' || m.kind === 'phone' ? m.kind : 'ID', m.start, m.end);
		// Labelled fields and short title-case names are hints, not identity detection.
		const label = /\b(?:(?:full )?name|contact|from|recipient|owner)\s*[:\-]\s*/i.exec(text);
		const offset = label ? label.index + label[0].length : 0;
		const pattern = label
			? /^[\p{L}][\p{L}\p{M}.'’-]*(?: +[\p{L}][\p{L}\p{M}.'’-]*){0,3}/u
			: /\p{Lu}[\p{Ll}\p{M}'’-]+(?: +\p{Lu}[\p{Ll}\p{M}'’-]+){1,3}/u;
		const name = pattern.exec(text.slice(offset));
		if (name) {
			const start = offset + name.index;
			const end = start + name[0].length;
			if (!matches.some((m) => m.start < end && m.end > start)) add('name', start, end);
		}
	}
	return found;
}

export function paintScreenshot(g: CanvasRenderingContext2D, image: ImageBitmap, marks: Mark[]) {
	g.fillStyle = '#ffffff';
	g.fillRect(0, 0, image.width, image.height);
	g.drawImage(image, 0, 0);
	g.textRendering = 'geometricPrecision';
	g.textAlign = 'center';
	g.textBaseline = 'middle';
	for (const mark of marks) {
		if (!validBox(mark.box, image)) throw new ToolError('Place each mark inside the screenshot.');
		const { left, top, width, height } = mark.box;
		if (mark.kind === 'outline') {
			g.lineWidth = Math.max(2, Math.round(Math.min(image.width, image.height) / 160));
			g.strokeStyle = '#ef4325';
			g.strokeRect(left, top, width, height);
		} else if (mark.kind === 'label') {
			g.fillStyle = '#341975';
			g.fillRect(left, top, width, height);
			g.fillStyle = '#ffffff';
			g.font = fontFor('sans-bold', height * 0.62);
			g.fillText(mark.text, left + width / 2, top + height / 2, width * 0.9);
		}
	}
	// Opaque covers win over overlapping annotations, before any frame resizing or interpolation.
	g.fillStyle = '#000000';
	for (const { kind, box } of marks) {
		if (kind === 'cover') g.fillRect(box.left, box.top, box.width, box.height);
	}
}
