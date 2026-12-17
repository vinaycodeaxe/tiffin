/** Crop geometry: margins or a drawn area (as the page is shown) → CropBox in PDF space. Pure. */
import type { Params } from '@tiffin/core';

export const MM = 72 / 25.4;

export interface Box {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** Distances in points from each edge of the page as displayed. */
export interface Margins {
	top: number;
	right: number;
	bottom: number;
	left: number;
}

/** A rectangle as fractions (0–1) of the displayed page, from its top-left corner. */
export interface Area {
	x: number;
	y: number;
	w: number;
	h: number;
}

export type Rotation = 0 | 90 | 180 | 270;

/** Percentage fields are relative to the rotated, visible page, not the media box. */
export function imageRegion(params: Params): Area | null {
	const x = Number(params.left ?? 0);
	const y = Number(params.top ?? 0);
	const w = Number(params.width ?? 50);
	const h = Number(params.height ?? 50);
	if (!(x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= 100 + 1e-9 && y + h <= 100 + 1e-9)) return null;
	return { x: x / 100, y: y / 100, w: w / 100, h: h / 100 };
}

export function regionPixels(area: Area, width: number, height: number): Box {
	const x = Math.round(area.x * width);
	const y = Math.round(area.y * height);
	return {
		x, y,
		width: Math.round((area.x + area.w) * width) - x,
		height: Math.round((area.y + area.h) * height) - y
	};
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Which side of the unrotated page each displayed edge is (e.g. at 90° the top edge is x-min). */
export function pdfSides(m: Margins, rotation: Rotation): { xMin: number; xMax: number; yMin: number; yMax: number } {
	switch (rotation) {
		case 90:
			return { xMin: m.top, yMax: m.right, xMax: m.bottom, yMin: m.left };
		case 180:
			return { yMin: m.top, xMin: m.right, yMax: m.bottom, xMax: m.left };
		case 270:
			return { xMax: m.top, yMin: m.right, xMin: m.bottom, yMax: m.left };
		default:
			return { yMax: m.top, xMax: m.right, yMin: m.bottom, xMin: m.left };
	}
}

/** Shrink a box by margins measured on the displayed page. */
export function cropBox(box: Box, rotation: Rotation, m: Margins): Box {
	const s = pdfSides(m, rotation);
	return { x: box.x + s.xMin, y: box.y + s.yMin, width: box.width - s.xMin - s.xMax, height: box.height - s.yMin - s.yMax };
}

export function displaySize(box: Box, rotation: Rotation): { width: number; height: number } {
	return rotation % 180 ? { width: box.height, height: box.width } : { width: box.width, height: box.height };
}

/** Margins that keep only the drawn area. */
export function areaMargins(area: Area, display: { width: number; height: number }): Margins {
	const x = clamp(area.x, 0, 1);
	const y = clamp(area.y, 0, 1);
	const w = clamp(area.w, 0, 1 - x);
	const h = clamp(area.h, 0, 1 - y);
	return { top: y * display.height, left: x * display.width, right: (1 - x - w) * display.width, bottom: (1 - y - h) * display.height };
}

export function parseArea(json: string): Area | null {
	try {
		const a = JSON.parse(json) as Record<string, unknown> | null;
		if (a && ['x', 'y', 'w', 'h'].every((k) => typeof a[k] === 'number' && Number.isFinite(a[k])) && (a.w as number) > 0 && (a.h as number) > 0) {
			return { x: a.x as number, y: a.y as number, w: a.w as number, h: a.h as number };
		}
	} catch {
		// Not set yet.
	}
	return null;
}

/** Bounding box of the non-white pixels of an RGBA image, or null for a blank page. */
export function contentBounds(data: ArrayLike<number>, width: number, height: number, threshold = 235): { x: number; y: number; w: number; h: number } | null {
	let minX = width;
	let minY = height;
	let maxX = -1;
	let maxY = -1;
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const i = (y * width + x) * 4;
			if ((data[i + 3] ?? 255) < 16) continue;
			const lum = 0.299 * (data[i] ?? 255) + 0.587 * (data[i + 1] ?? 255) + 0.114 * (data[i + 2] ?? 255);
			if (lum >= threshold) continue;
			if (x < minX) minX = x;
			if (x > maxX) maxX = x;
			if (y < minY) minY = y;
			if (y > maxY) maxY = y;
		}
	}
	return maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/** Margins that trim everything around the content, keeping `padding` points of white space. */
export function autoMargins(bounds: { x: number; y: number; w: number; h: number }, imageWidth: number, imageHeight: number, display: { width: number; height: number }, padding: number): Margins {
	const sx = display.width / imageWidth;
	const sy = display.height / imageHeight;
	return {
		top: Math.max(0, bounds.y * sy - padding),
		left: Math.max(0, bounds.x * sx - padding),
		right: Math.max(0, (imageWidth - bounds.x - bounds.w) * sx - padding),
		bottom: Math.max(0, (imageHeight - bounds.y - bounds.h) * sy - padding)
	};
}
