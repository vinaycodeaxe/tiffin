/** Hide parts of an image: rectangles and brush strokes, filled with pixelation, blur or a solid colour. */
import { createCanvas, ctx2d, resizeTo } from './image';

export type Rect = [number, number, number, number];
export interface Stroke {
	/** Brush diameter as a fraction of the image's shorter side. */
	w: number;
	/** Points as fractions of width/height. */
	p: [number, number][];
}
export interface Areas {
	rects: Rect[];
	strokes: Stroke[];
}
export type AreaStyle = 'pixelate' | 'blur' | 'solid';

const r4 = (n: number) => Math.round(n * 10000) / 10000;
const unit = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

export function parseAreas(text: string): Areas {
	const empty: Areas = { rects: [], strokes: [] };
	if (!text.trim()) return empty;
	try {
		const v = JSON.parse(text) as { r?: unknown; s?: unknown };
		const rects = (Array.isArray(v.r) ? v.r : [])
			.filter((r): r is Rect => Array.isArray(r) && r.length === 4 && r.every(unit))
			.map(([x, y, w, h]) => {
				const X = clamp01(Math.min(x, x + w));
				const Y = clamp01(Math.min(y, y + h));
				return [X, Y, clamp01(Math.abs(w)), clamp01(Math.abs(h))] as Rect;
			})
			.filter((r) => r[2] > 0 && r[3] > 0);
		const strokes = (Array.isArray(v.s) ? v.s : [])
			.filter((s): s is Stroke => !!s && typeof s === 'object' && unit((s as Stroke).w) && Array.isArray((s as Stroke).p))
			.map((s) => ({
				w: Math.min(0.5, Math.max(0.001, s.w)),
				p: s.p.filter((pt): pt is [number, number] => Array.isArray(pt) && pt.length === 2 && pt.every(unit)).map(([x, y]) => [clamp01(x), clamp01(y)] as [number, number])
			}))
			.filter((s) => s.p.length > 0);
		return { rects, strokes };
	} catch {
		return empty;
	}
}

export function areasParam(a: Areas): string {
	if (!a.rects.length && !a.strokes.length) return '';
	return JSON.stringify({
		r: a.rects.map((r) => r.map(r4)),
		s: a.strokes.map((s) => ({ w: r4(s.w), p: s.p.map(([x, y]) => [r4(x), r4(y)]) }))
	});
}

export const hasAreas = (a: Areas) => a.rects.length > 0 || a.strokes.length > 0;

type Canvas = OffscreenCanvas;

/** White-on-transparent mask of every area, at the canvas size. */
export function drawMask(width: number, height: number, a: Areas): Canvas {
	const mask = createCanvas(width, height);
	const g = ctx2d(mask);
	g.fillStyle = '#fff';
	g.strokeStyle = '#fff';
	for (const [x, y, w, h] of a.rects) g.fillRect(x * width, y * height, w * width, h * height);
	const side = Math.min(width, height);
	g.lineCap = 'round';
	g.lineJoin = 'round';
	for (const s of a.strokes) {
		const d = Math.max(1, s.w * side);
		if (s.p.length === 1) {
			const [x, y] = s.p[0]!;
			g.beginPath();
			g.arc(x * width, y * height, d / 2, 0, Math.PI * 2);
			g.fill();
			continue;
		}
		g.lineWidth = d;
		g.beginPath();
		s.p.forEach(([x, y], i) => (i ? g.lineTo(x * width, y * height) : g.moveTo(x * width, y * height)));
		g.stroke();
	}
	return mask;
}

/** Pixel size of a pixelation block for a strength of 1–100. */
export function blockSize(width: number, height: number, strength: number): number {
	const side = Math.min(width, height);
	return Math.max(4, Math.round(side * (0.012 + 0.068 * (Math.min(100, Math.max(1, strength)) / 100))));
}

function effectCanvas(src: Canvas, style: AreaStyle, strength: number, color: string): Canvas {
	const W = src.width;
	const H = src.height;
	const out = createCanvas(W, H);
	const g = ctx2d(out);
	if (style === 'solid') {
		g.fillStyle = color;
		g.fillRect(0, 0, W, H);
		return out;
	}
	if (style === 'pixelate') {
		const block = blockSize(W, H, strength);
		const tiny = resizeTo(src, Math.max(1, Math.ceil(W / block)), Math.max(1, Math.ceil(H / block)));
		g.imageSmoothingEnabled = false;
		g.drawImage(tiny, 0, 0, tiny.width * block, tiny.height * block);
		return out;
	}
	// Blur by down- then up-sampling twice (works everywhere, unlike ctx.filter on Safari).
	const radius = Math.max(3, Math.min(W, H) * (0.006 + 0.05 * (Math.min(100, Math.max(1, strength)) / 100)));
	const f = Math.max(2, radius / 2);
	const tiny = resizeTo(src, Math.max(1, Math.round(W / f)), Math.max(1, Math.round(H / f)));
	const mid = createCanvas(Math.max(1, tiny.width * 2), Math.max(1, tiny.height * 2));
	const mg = ctx2d(mid);
	mg.imageSmoothingQuality = 'high';
	mg.drawImage(tiny, 0, 0, mid.width, mid.height);
	g.imageSmoothingQuality = 'high';
	g.drawImage(mid, 0, 0, W, H);
	return out;
}

/** Permanently paint the effect into `canvas` wherever the areas are. */
export function applyAreas(canvas: Canvas, a: Areas, style: AreaStyle, strength: number, color = '#000000'): void {
	if (!hasAreas(a)) return;
	const fx = effectCanvas(canvas, style, strength, color);
	const fg = ctx2d(fx);
	fg.globalCompositeOperation = 'destination-in';
	fg.drawImage(drawMask(canvas.width, canvas.height, a), 0, 0);
	ctx2d(canvas).drawImage(fx, 0, 0);
}
