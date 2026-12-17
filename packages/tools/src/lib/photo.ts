import { fromLinear, toLinear } from './color';
import { fontFor } from './watermark';

export interface Adjustments {
	exposure: number;
	saturation: number;
	warmth: number;
	effect: 'none' | 'mono' | 'sepia' | 'negative';
}

export const original: Adjustments = { exposure: 0, saturation: 100, warmth: 0, effect: 'none' };

const linear = Float64Array.from({ length: 256 }, (_, v) => toLinear(v / 255));
const channel = (v: number) => Math.round(255 * fromLinear(Math.min(1, Math.max(0, v))));

/** Prepare one lookup table per edit, not per pixel. Exposure is in stops of linear light. */
export function adjustPhoto({ exposure, saturation, warmth, effect }: Adjustments) {
	const factor = 2 ** exposure;
	const exposed = linear.map((v) => channel(v * factor));
	const chroma = effect === 'mono' ? 0 : saturation / 100;
	return (data: Uint8ClampedArray) => {
		for (let i = 0; i < data.length; i += 4) {
			const r = exposed[data[i]!]! + warmth;
			const g = exposed[data[i + 1]!]!;
			const b = exposed[data[i + 2]!]! - warmth;
			const grey = r * 0.2126 + g * 0.7152 + b * 0.0722;
			const red = grey + (r - grey) * chroma;
			const green = grey + (g - grey) * chroma;
			const blue = grey + (b - grey) * chroma;
			if (effect === 'sepia') {
				data[i] = red * 0.393 + green * 0.769 + blue * 0.189;
				data[i + 1] = red * 0.349 + green * 0.686 + blue * 0.168;
				data[i + 2] = red * 0.272 + green * 0.534 + blue * 0.131;
			} else {
				data[i] = effect === 'negative' ? 255 - red : red;
				data[i + 1] = effect === 'negative' ? 255 - green : green;
				data[i + 2] = effect === 'negative' ? 255 - blue : blue;
			}
		}
	};
}

export interface Point { x: number; y: number }
export type Layer = { colour: string; size: number } & (
	| { kind: 'text'; text: string; at: Point }
	| { kind: 'drawing'; points: Point[] }
);

export function drawLayer(g: CanvasRenderingContext2D, layer: Layer) {
	g.fillStyle = layer.colour;
	if (layer.kind === 'text') {
		g.font = fontFor('sans-bold', layer.size);
		g.textRendering = 'geometricPrecision';
		g.textAlign = 'center';
		g.textBaseline = 'middle';
		g.fillText(layer.text, layer.at.x, layer.at.y);
		return;
	}
	const first = layer.points[0]!;
	g.beginPath();
	if (layer.points.length === 1) {
		g.arc(first.x, first.y, layer.size / 2, 0, 2 * Math.PI);
		g.fill();
		return;
	}
	g.strokeStyle = layer.colour;
	g.lineWidth = layer.size;
	g.lineJoin = g.lineCap = 'round';
	g.moveTo(first.x, first.y);
	for (const p of layer.points) g.lineTo(p.x, p.y);
	g.stroke();
}

// Machado, Oliveira & Fernandes (2009), Table 1, severity 1.0, applied to linear RGB.
// https://www.inf.ufrgs.br/~oliveira/pubs_files/CVD_Simulation/CVD_Simulation.html
const matrices = {
	protan: [
		 0.152286,  1.052583, -0.204868,
		 0.114503,  0.786281,  0.099216,
		-0.003882, -0.048116,  1.051998
	],
	deutan: [
		 0.367322,  0.860646, -0.227968,
		 0.280085,  0.672501,  0.047413,
		-0.011820,  0.042940,  0.968881
	],
	tritan: [
		 1.255528, -0.076749, -0.178779,
		-0.078411,  0.930809,  0.147602,
		 0.004733,  0.691367,  0.303900
	]
} as const;

export type Vision = keyof typeof matrices;

export function simulateVision(data: Uint8ClampedArray, mode: Vision) {
	const m = matrices[mode];
	for (let i = 0; i < data.length; i += 4) {
		const r = linear[data[i]!]!;
		const g = linear[data[i + 1]!]!;
		const b = linear[data[i + 2]!]!;
		data[i] = channel(m[0] * r + m[1] * g + m[2] * b);
		data[i + 1] = channel(m[3] * r + m[4] * g + m[5] * b);
		data[i + 2] = channel(m[6] * r + m[7] * g + m[8] * b);
	}
}

/** Compare an equal-size strip of decoded pixels, reusing the first buffer for the binary mask. */
export function differenceMask(a: Uint8ClampedArray, b: Uint8ClampedArray) {
	if (a.length !== b.length || a.length % 4) throw new Error('Expected matching RGBA buffers.');
	let count = 0;
	let first = -1;
	for (let i = 0; i < a.length; i += 4) {
		const changed = a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3];
		if (changed) {
			if (first < 0) first = i / 4;
			count++;
		}
		a[i] = a[i + 1] = a[i + 2] = changed ? 255 : 0;
		a[i + 3] = 255;
	}
	return { count, first };
}
