/** Geometry for the visual crop tool: aspect presets, straightening and crop boxes (all pure). */

/** Crop box as fractions (0–1) of the straightened frame: [x, y, width, height]. */
export type Box = [number, number, number, number];

export const ASPECTS: Record<string, { label: string; ratio: number | null }> = {
	free: { label: 'Free', ratio: null },
	original: { label: 'Original', ratio: null },
	'1:1': { label: 'Square 1:1', ratio: 1 },
	'4:5': { label: 'Portrait 4:5', ratio: 4 / 5 },
	'3:2': { label: 'Photo 3:2', ratio: 3 / 2 },
	'2:3': { label: 'Photo 2:3', ratio: 2 / 3 },
	'16:9': { label: 'Wide 16:9', ratio: 16 / 9 },
	'9:16': { label: 'Story 9:16', ratio: 9 / 16 },
	a4: { label: 'A4 portrait', ratio: 210 / 297 },
	'a4-landscape': { label: 'A4 landscape', ratio: 297 / 210 },
	passport: { label: 'Passport 35×45 mm', ratio: 35 / 45 }
};

/** Pixel aspect ratio (w/h) for a preset on a frame, or null for free cropping. */
export function aspectRatio(preset: string, frameW: number, frameH: number): number | null {
	if (preset === 'original') return frameW / frameH;
	return ASPECTS[preset]?.ratio ?? null;
}

/**
 * Scale of the largest centred rectangle with the image's own proportions that fits inside the
 * image after rotating it by `degrees` (so straightening never leaves empty corners).
 */
export function straightenScale(w: number, h: number, degrees: number): number {
	const t = (Math.abs(degrees) * Math.PI) / 180;
	if (t < 1e-9) return 1;
	const c = Math.cos(t);
	const s = Math.sin(t);
	return Math.min(w / (w * c + h * s), h / (w * s + h * c));
}

/** Size of the straightened frame (in source pixels) for an image of w×h after quarter turns. */
export function frameSize(w: number, h: number, turn: number, degrees: number): { width: number; height: number } {
	const swap = ((turn % 360) + 360) % 180 === 90;
	const W = swap ? h : w;
	const H = swap ? w : h;
	const s = straightenScale(W, H, degrees);
	return { width: W * s, height: H * s };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Largest box of `ratio` (pixel w/h) centred in the frame. */
export function centeredBox(frameW: number, frameH: number, ratio: number | null): Box {
	if (!ratio) return [0, 0, 1, 1];
	let w = frameW;
	let h = w / ratio;
	if (h > frameH) {
		h = frameH;
		w = h * ratio;
	}
	const fw = w / frameW;
	const fh = h / frameH;
	return [(1 - fw) / 2, (1 - fh) / 2, fw, fh];
}

/** Keep a box inside the frame (moving it before shrinking it). */
export function clampBox([x, y, w, h]: Box): Box {
	const W = clamp(w, 0.001, 1);
	const H = clamp(h, 0.001, 1);
	return [clamp(x, 0, 1 - W), clamp(y, 0, 1 - H), W, H];
}

/** Reshape a box to `ratio` around its centre, shrinking to stay inside the frame. */
export function fitAspect(box: Box, frameW: number, frameH: number, ratio: number | null): Box {
	if (!ratio) return clampBox(box);
	const [x, y, w, h] = box;
	const cx = (x + w / 2) * frameW;
	const cy = (y + h / 2) * frameH;
	// Keep the same area where possible.
	const area = w * frameW * h * frameH;
	let pw = Math.sqrt(area * ratio);
	let ph = pw / ratio;
	const maxW = Math.min(frameW, frameH * ratio);
	if (pw > maxW) {
		pw = maxW;
		ph = pw / ratio;
	}
	const nx = clamp(cx - pw / 2, 0, frameW - pw);
	const ny = clamp(cy - ph / 2, 0, frameH - ph);
	return [nx / frameW, ny / frameH, pw / frameW, ph / frameH];
}

export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw' | 'move';

/** The smallest a crop box can be dragged on screen (CSS px): room for its handles and for the box itself. */
export const MIN_BOX_PX = 50;

/**
 * Handles for a crop box shown at `boxW` × `boxH` CSS px, as touch targets (WCAG 2.5.8): `max` px (44 for
 * fingers, 24 for a mouse) on a roomy box, down to 24 on a small one so the box keeps 26 px clear between
 * its corner handles to be dragged by; edge handles only where they fit between the corners.
 */
export function cropHandles(boxW: number, boxH: number, max: number): { size: number; ns: boolean; ew: boolean } {
	const size = Math.max(24, Math.min(max, Math.min(boxW, boxH) - 26));
	return { size, ns: boxW >= 2 * size + 2, ew: boxH >= 2 * size + 2 };
}

/**
 * Drag a handle by (dx, dy) — fractions of the frame — keeping an optional pixel aspect ratio.
 * The opposite edge/corner stays put; the box never leaves the frame or gets smaller than `min`.
 */
export function dragBox(box: Box, handle: Handle, dx: number, dy: number, frameW: number, frameH: number, ratio: number | null, min = 0.02): Box {
	const [x, y, w, h] = box;
	if (handle === 'move') return clampBox([x + dx, y + dy, w, h]);
	let left = x;
	let top = y;
	let right = x + w;
	let bottom = y + h;
	if (handle.includes('w')) left = clamp(left + dx, 0, right - min);
	if (handle.includes('e')) right = clamp(right + dx, left + min, 1);
	if (handle.includes('n')) top = clamp(top + dy, 0, bottom - min);
	if (handle.includes('s')) bottom = clamp(bottom + dy, top + min, 1);
	if (!ratio) return [left, top, right - left, bottom - top];

	// With a fixed ratio, the dominant axis drives the other one.
	const r = ratio * (frameH / frameW); // ratio in fraction units (w/h)
	let fw = right - left;
	let fh = bottom - top;
	const horizontal = handle === 'e' || handle === 'w';
	const vertical = handle === 'n' || handle === 's';
	if (horizontal || (!vertical && Math.abs(dx) >= Math.abs(dy))) fh = fw / r;
	else fw = fh * r;
	// Anchor the opposite side (edge handles stay centred on the other axis) and fit the frame.
	const ax = handle.includes('w') ? right : handle.includes('e') ? left : x + w / 2;
	const ay = handle.includes('n') ? bottom : handle.includes('s') ? top : y + h / 2;
	const availW = handle.includes('w') ? ax : handle.includes('e') ? 1 - ax : 2 * Math.min(ax, 1 - ax);
	const availH = handle.includes('n') ? ay : handle.includes('s') ? 1 - ay : 2 * Math.min(ay, 1 - ay);
	const maxW = Math.min(availW, availH * r);
	if (fw > maxW) {
		fw = maxW;
		fh = fw / r;
	}
	const minW = Math.max(min, min * r);
	if (fw < minW) {
		fw = minW;
		fh = fw / r;
	}
	const nx = handle.includes('w') ? ax - fw : handle.includes('e') ? ax : ax - fw / 2;
	const ny = handle.includes('n') ? ay - fh : handle.includes('s') ? ay : ay - fh / 2;
	return clampBox([nx, ny, fw, fh]);
}

/** Parse the `box` param ("[x,y,w,h]" fractions). Invalid input gives null. */
export function parseBox(text: string): Box | null {
	try {
		const v = JSON.parse(text) as unknown;
		if (!Array.isArray(v) || v.length !== 4 || !v.every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
		const b = clampBox(v as Box);
		return b[2] > 0 && b[3] > 0 ? b : null;
	} catch {
		return null;
	}
}

export function boxParam(b: Box): string {
	return JSON.stringify(b.map((n) => Math.round(n * 10000) / 10000));
}

/** Crop rectangle in frame pixels for the given params. */
export function cropRect(frameW: number, frameH: number, preset: string, boxText: string): { x: number; y: number; w: number; h: number } {
	const ratio = aspectRatio(preset, frameW, frameH);
	const given = parseBox(boxText);
	const box = given ? fitAspect(given, frameW, frameH, ratio) : centeredBox(frameW, frameH, ratio);
	const x = Math.round(box[0] * frameW);
	const y = Math.round(box[1] * frameH);
	const w = Math.max(1, Math.min(Math.round(box[2] * frameW), Math.floor(frameW) - x));
	const h = Math.max(1, Math.min(Math.round(box[3] * frameH), Math.floor(frameH) - y));
	return { x, y, w, h };
}
