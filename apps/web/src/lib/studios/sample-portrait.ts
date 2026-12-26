import { createCanvas, ctx2d } from '@tiffin/tools/lib/image';

/** A drawn portrait of 700 × 900 pixels, so a tool can be tried without a photo of anyone. */
export function samplePortrait(): OffscreenCanvas {
	const pixels = createCanvas(700, 900);
	const g = ctx2d(pixels);
	const oval = (fill: string, x: number, y: number, rx: number, ry: number) => {
		g.fillStyle = fill;
		g.beginPath();
		g.ellipse(x, y, rx, ry, 0, 0, 2 * Math.PI);
		g.fill();
	};
	g.fillStyle = '#e3ebf1';
	g.fillRect(0, 0, 700, 900);
	oval('#2d2422', 350, 330, 168, 200);
	oval('#3f6187', 350, 900, 320, 270);
	g.fillStyle = '#a97a5a';
	g.fillRect(296, 500, 108, 140);
	oval('#a97a5a', 350, 640, 70, 44);
	oval('#bd8c69', 350, 380, 134, 172);
	oval('#2d2422', 350, 226, 142, 68);
	for (const x of [298, 402]) {
		oval('#ffffff', x, 376, 20, 11);
		oval('#2d2422', x, 376, 10, 10);
	}
	g.strokeStyle = '#8d5a45';
	g.lineWidth = 7;
	g.lineCap = 'round';
	g.beginPath();
	g.arc(350, 448, 40, 0.18 * Math.PI, 0.82 * Math.PI);
	g.stroke();
	return pixels;
}
