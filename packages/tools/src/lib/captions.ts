/** Captions drawn into a picture: burned subtitles and slideshow captions share these fonts and this layout. */
import type { RunContext } from '@tiffin/core';
import type { Rotation } from 'mediabunny';
import { loadFonts, scriptsIn, type Script } from './fonts';
import { createCanvas, ctx2d } from './image';
import { wrapText } from './subtitles';

const SYSTEM = "system-ui, -apple-system, 'Segoe UI', Roboto, 'Noto Sans', sans-serif";

export interface CaptionStyle {
	/** Text height as a share of the picture's height. */
	size: number;
	color: string;
	box: boolean;
	top: boolean;
}

interface Rect {
	x: number;
	y: number;
	w: number;
	h: number;
}

/**
 * Bundled fonts for the cues' scripts (Arimo, and Noto for Indian scripts), installed where this runs, so
 * subtitles look the same everywhere and Hindi or Tamil never come out as boxes. The device's own fonts are
 * the fallback where fonts can't be installed.
 */
export async function captionFonts(text: string, ctx: Pick<RunContext, 'assetUrl'>): Promise<string> {
	const set = (globalThis as { fonts?: FontFaceSet }).fonts ?? (typeof document === 'undefined' ? undefined : document.fonts);
	if (typeof FontFace === 'undefined' || !set) return SYSTEM;
	const scripts = new Set<Script>(['latin', ...scriptsIn(text)]);
	const loaded = await loadFonts(scripts, ctx, { bold: true });
	const families: string[] = [];
	for (const script of scripts) {
		const bytes = loaded.bold.get(script) ?? loaded.regular.get(script);
		if (!bytes) continue;
		const family = `Tiffin Captions ${script}`;
		try {
			const face = new FontFace(family, bytes.slice(), { weight: '700' });
			await face.load();
			set.add(face);
			families.push(`'${family}'`);
		} catch {
			// This font can't be used here; the next family (or the device's fonts) takes over.
		}
	}
	return [...families, SYSTEM].join(', ');
}

/** Whether text in this font actually draws here: some environments (no fonts in a worker) draw nothing. */
export function textDraws(font: string): boolean {
	const g = ctx2d(createCanvas(96, 48));
	g.font = `bold 32px ${font}`;
	g.fillStyle = '#fff';
	g.fillText('Hg', 8, 36);
	const px = g.getImageData(0, 0, 96, 48).data;
	for (let i = 3; i < px.length; i += 4) if (px[i]! > 0) return true;
	return false;
}

/** Draws a caption on a picture that the video stores at this size and turns clockwise to show it. Returns the area it covers. */
export function drawTurned(g: OffscreenCanvasRenderingContext2D, text: string, w: number, h: number, turn: Rotation, s: CaptionStyle, font: string): Rect {
	const [shownW, shownH] = turn % 180 ? [h, w] : [w, h];
	g.save();
	if (turn === 90) g.setTransform(0, -1, 1, 0, 0, h);
	if (turn === 180) g.setTransform(-1, 0, 0, -1, w, h);
	if (turn === 270) g.setTransform(0, 1, -1, 0, w, 0);
	const shown = drawCaption(g, text, shownW, shownH, s, font);
	g.restore();
	return turnBack(shown, w, h, turn);
}

/** Where an area of the shown picture is in the stored one. */
export function turnBack({ x, y, w: across, h: down }: Rect, w: number, h: number, turn: Rotation): Rect {
	if (turn === 90) return { x: y, y: h - x - across, w: down, h: across };
	if (turn === 180) return { x: w - x - across, y: h - y - down, w: across, h: down };
	if (turn === 270) return { x: w - y - down, y: x, w: down, h: across };
	return { x, y, w: across, h: down };
}

/** Draw one caption; returns the area it covers. */
export function drawCaption(g: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D, text: string, w: number, h: number, s: CaptionStyle, font: string): Rect {
	const px = Math.max(12, Math.round(h * s.size));
	g.font = `bold ${px}px ${font}`;
	g.textAlign = 'center';
	g.textBaseline = 'middle';
	const lines = wrapText(text, w * 0.88, (t) => g.measureText(t).width);
	const lh = px * 1.3;
	const margin = h * 0.06;
	const top = s.top ? margin : h - margin - lines.length * lh;
	let widest = 0;
	lines.forEach((line, i) => {
		const y = top + lh * (i + 0.5);
		const tw = g.measureText(line).width;
		widest = Math.max(widest, tw);
		if (s.box) {
			g.fillStyle = 'rgba(0, 0, 0, 0.62)';
			g.fillRect(w / 2 - tw / 2 - px * 0.35, y - lh / 2, tw + px * 0.7, lh);
		} else {
			g.lineJoin = 'round';
			g.lineWidth = Math.max(2, px * 0.16);
			g.strokeStyle = 'rgba(0, 0, 0, 0.9)';
			g.strokeText(line, w / 2, y);
		}
		g.fillStyle = s.color;
		g.fillText(line, w / 2, y);
	});
	const x = Math.max(0, Math.floor(w / 2 - widest / 2 - px));
	const y = Math.max(0, Math.floor(top - px * 0.2));
	return { x, y, w: Math.min(w - x, Math.ceil(widest + px * 2)), h: Math.min(h - y, Math.ceil(lines.length * lh + px * 0.4)) };
}
