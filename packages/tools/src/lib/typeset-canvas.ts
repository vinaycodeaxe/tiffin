/** Set pages (typeset.ts) on a canvas, for the preview and for pictures. It draws the shapes of the PDF's own letters. */
import { svgPath } from './page-art';
import type { PdfTextFonts } from './pdf-text';
import { rounded, type SetPage } from './typeset';

type Canvas2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Letters by their outline. A document uses a few hundred. */
const letters = new Map<string, Path2D>();

function letter(path: string): Path2D {
	let shape = letters.get(path);
	if (!shape) {
		if (letters.size > 4000) letters.clear();
		letters.set(path, (shape = new Path2D(path)));
	}
	return shape;
}

/** Draws a page, at `scale` pixels to a point, over whatever the canvas shows. The fonts have to be shaped ones. */
export function paintPage(g: Canvas2D, page: SetPage, fonts: PdfTextFonts, scale: number, photo?: CanvasImageSource): void {
	const whole = () => g.setTransform(scale, 0, 0, scale, 0, 0);
	whole();
	g.fillStyle = '#ffffff';
	g.fillRect(0, 0, page.width, page.height);
	for (const mark of page.groups.flatMap((group) => group.marks)) {
		if (mark.kind === 'text') {
			g.fillStyle = mark.colour;
			for (const glyph of fonts.outlines!(mark.text, mark.size, mark)) {
				const size = scale * glyph.scale;
				g.setTransform(size, 0, 0, -size, scale * (mark.x + glyph.x), scale * (mark.y - glyph.y));
				g.fill(letter(glyph.path));
			}
			whole();
		} else if (mark.kind === 'path') {
			const path = new Path2D(svgPath(mark.path));
			if (mark.fill) {
				g.fillStyle = mark.fill;
				g.fill(path);
			}
			if (mark.stroke) {
				g.strokeStyle = mark.stroke;
				g.lineWidth = mark.width ?? 1;
				g.lineCap = mark.round ? 'round' : 'butt';
				g.setLineDash(mark.dash ?? []);
				g.stroke(path);
			}
		} else if (photo) {
			const { x, y, width, height, radius } = mark;
			g.save();
			g.clip(new Path2D(svgPath(rounded(x, y, width, height, radius))));
			g.drawImage(photo, x, y, width, height);
			g.restore();
		}
	}
}
