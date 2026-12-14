/** Watermark placement and drawing, shared by the runner (worker) and the live preview. */

export type MarkPosition = 'tl' | 't' | 'tr' | 'l' | 'c' | 'r' | 'bl' | 'b' | 'br' | 'tile';

export interface WatermarkOptions {
	text: string;
	font: 'sans' | 'sans-bold' | 'serif' | 'mono';
	color: string;
	/** 0–1 */
	opacity: number;
	/** Mark width as a fraction of the image width. */
	size: number;
	/** Degrees, clockwise. */
	rotation: number;
	position: MarkPosition;
	outline: boolean;
}

const FONTS: Record<WatermarkOptions['font'], string> = {
	sans: "500 {px}px system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif",
	'sans-bold': "800 {px}px system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif",
	serif: "600 {px}px Georgia, 'Times New Roman', serif",
	mono: "600 {px}px ui-monospace, Menlo, Consolas, monospace"
};

export function fontFor(font: WatermarkOptions['font'], px: number): string {
	return (FONTS[font] ?? FONTS.sans).replace('{px}', String(Math.max(1, Math.round(px))));
}

/** Size of a w×h box once rotated. */
export function rotatedBounds(w: number, h: number, degrees: number): { w: number; h: number } {
	const a = (degrees * Math.PI) / 180;
	const c = Math.abs(Math.cos(a));
	const s = Math.abs(Math.sin(a));
	return { w: w * c + h * s, h: w * s + h * c };
}

/** Centre of a (rotated) mark of size w×h at `position`, `margin` pixels from the edges. */
export function anchor(position: Exclude<MarkPosition, 'tile'>, W: number, H: number, w: number, h: number, margin: number): [number, number] {
	const col = position.endsWith('l') ? 0 : position.endsWith('r') ? 2 : 1;
	const row = position.startsWith('t') ? 0 : position.startsWith('b') ? 2 : 1;
	const x = col === 0 ? margin + w / 2 : col === 2 ? W - margin - w / 2 : W / 2;
	const y = row === 0 ? margin + h / 2 : row === 2 ? H - margin - h / 2 : H / 2;
	return [x, y];
}

/**
 * Tile centres relative to the image centre, in the mark's rotated frame, covering the whole
 * image (its diagonal) with alternate rows offset like bricks.
 */
export function tileGrid(W: number, H: number, w: number, h: number): [number, number][] {
	const stepX = w * 1.5;
	const stepY = Math.max(h * 2.2, w * 0.35);
	const half = Math.hypot(W, H) / 2 + Math.max(stepX, stepY);
	const out: [number, number][] = [];
	let row = 0;
	for (let y = -half; y <= half; y += stepY, row++) {
		const shift = row % 2 ? stepX / 2 : 0;
		for (let x = -half - shift; x <= half; x += stepX) out.push([x, y]);
	}
	return out;
}

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Drawable = CanvasImageSource & { width: number; height: number };

/** Relative luminance of a #rrggbb colour (0–1). */
function lightness(hex: string): number {
	const m = /^#?([0-9a-f]{6})$/i.exec(hex);
	const n = m ? parseInt(m[1]!, 16) : 0xffffff;
	return (0.3 * ((n >> 16) & 255) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255)) / 255;
}

/** Draw the watermark over a W×H image already on `g`. A logo replaces the text when given. */
export function drawWatermark(g: Ctx2D, W: number, H: number, o: WatermarkOptions, logo?: Drawable | null): void {
	const tiled = o.position === 'tile';
	const targetW = Math.max(4, W * Math.min(1, Math.max(0.02, o.size)));
	let w: number;
	let h: number;
	let px = 0;
	if (logo) {
		w = targetW;
		h = (w * logo.height) / logo.width;
		if (h > H * 0.9) {
			h = H * 0.9;
			w = (h * logo.width) / logo.height;
		}
	} else {
		const text = o.text.trim();
		if (!text) return;
		g.font = fontFor(o.font, 100);
		const at100 = Math.max(1, g.measureText(text).width);
		px = Math.min((targetW / at100) * 100, H * 0.4);
		g.font = fontFor(o.font, px);
		w = g.measureText(text).width;
		h = px * 1.15;
	}
	const angle = (o.rotation * Math.PI) / 180;
	const margin = Math.round(Math.min(W, H) * 0.03);
	const box = rotatedBounds(w, h, o.rotation);
	const centres: [number, number][] =
		o.position === 'tile'
			? tileGrid(W, H, w, h).map(([x, y]) => [x * Math.cos(angle) - y * Math.sin(angle) + W / 2, x * Math.sin(angle) + y * Math.cos(angle) + H / 2])
			: [anchor(o.position, W, H, box.w, box.h, margin)];

	g.save();
	g.globalAlpha = Math.min(1, Math.max(0.02, o.opacity));
	if (!logo) {
		g.textAlign = 'center';
		g.textBaseline = 'middle';
		g.fillStyle = o.color;
		g.lineJoin = 'round';
		g.lineWidth = Math.max(1, px * 0.08);
		g.strokeStyle = lightness(o.color) > 0.55 ? 'rgba(0, 0, 0, 0.55)' : 'rgba(255, 255, 255, 0.7)';
	}
	for (const [cx, cy] of centres) {
		if (tiled && (cx < -w || cy < -w || cx > W + w || cy > H + w)) continue;
		g.save();
		g.translate(cx, cy);
		g.rotate(angle);
		if (logo) {
			g.drawImage(logo, -w / 2, -h / 2, w, h);
		} else {
			if (o.outline) g.strokeText(o.text.trim(), 0, 0);
			g.fillText(o.text.trim(), 0, 0);
		}
		g.restore();
	}
	g.restore();
}

/** Read params (as stored) into options. */
export function watermarkOptions(p: Record<string, unknown>): WatermarkOptions {
	const n = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
	const s = (v: unknown, d: string) => (typeof v === 'string' ? v : d);
	const position = s(p.position, 'br') as MarkPosition;
	return {
		text: s(p.text, ''),
		font: s(p.font, 'sans') as WatermarkOptions['font'],
		color: s(p.color, '#ffffff'),
		opacity: n(p.opacity, 60) / 100,
		size: n(p.size, 30) / 100,
		rotation: n(p.rotation, 0),
		position: ['tl', 't', 'tr', 'l', 'c', 'r', 'bl', 'b', 'br', 'tile'].includes(position) ? position : 'br',
		outline: p.outline !== false
	};
}
