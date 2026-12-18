import { ToolError, uiLabel } from '@tiffin/core';

import type { Selection } from '@tiffin/tools/lib/sound';
import type { Spectrum } from '@tiffin/tools/lib/spectrum';

export interface Chart {
	plot: Spectrum;
	range: Selection;
	channelLabel: string;
	rate: number;
}
interface Annotation {
	column: number;
	bin: number;
	readout: string;
	note: string;
}

// A sequential luminance ramp on a fixed dark background, shared by the display and PNG.
const ramp = ['0b1220', '212d54', '1a607d', '119f9d', '65d992', 'd5f575', 'fffce2'];
const colours = Array.from({ length: 91 }, (_, level) => {
	const i = Math.min(5, Math.floor(level / 15));
	const k = level / 15 - i;
	return [0, 2, 4].map((j) => {
		const a = parseInt(ramp[i]!.slice(j, j + 2), 16);
		const b = parseInt(ramp[i + 1]!.slice(j, j + 2), 16);
		return Math.round(a * (1 - k) + b * k);
	});
});

/** Pool rather than interpolate: a narrow peak should remain visible on a phone. */
function heatmap(g: CanvasRenderingContext2D, plot: Spectrum, w: number, h: number) {
	const image = g.createImageData(w, h);
	const { width, bins, levels } = plot;
	for (let x = 0; x < w; x++) {
		const x0 = Math.floor((x * width) / w);
		const x1 = Math.ceil(((x + 1) * width) / w);
		for (let y = 0; y < h; y++) {
			const y0 = Math.floor((y * bins) / h);
			const y1 = Math.ceil(((y + 1) * bins) / h);
			let level = 0;
			for (let u = x0; u < x1; u++) {
				for (let v = y0; v < y1; v++) level = Math.max(level, levels[u * bins + v]!);
			}
			const colour = colours[level]!;
			const index = 4 * ((h - y - 1) * w + x);
			image.data[index] = colour[0]!;
			image.data[index + 1] = colour[1]!;
			image.data[index + 2] = colour[2]!;
			image.data[index + 3] = 255;
		}
	}
	return image;
}

export function drawGraph(
	canvas: HTMLCanvasElement,
	width: number,
	chart: Chart,
	mark?: Annotation
) {
	const { plot, rate, range, channelLabel } = chart;
	const scale = !mark && devicePixelRatio > 1 ? 2 : 1;
	const wide = width >= 480;
	const left = wide ? 70 : 48;
	const w = width - left - (wide ? 22 : 10);
	const wave = 32;
	const amplitude = wide ? 64 : 36;
	const top = wave + 2 * amplitude + 40;
	const h = Math.max(144, Math.min(420, Math.round(w * 0.45)));
	const bottom = top + h;
	const height = bottom + (mark ? 152 : 54);
	canvas.width = width * scale;
	canvas.height = height * scale;
	const g = canvas.getContext('2d');
	if (!g) throw new ToolError('The graph needs a browser with canvas support.');
	g.scale(scale, scale);
	g.fillStyle = '#111c30';
	g.fillRect(0, 0, width, height);
	g.fillStyle = '#0b1220';
	g.fillRect(left, wave, w, 2 * amplitude);
	g.fillStyle = '#34435c';
	g.fillRect(left, wave + amplitude, w, 1);
	g.fillStyle = '#72eac1';
	for (let x = 0; x < plot.width; x++) {
		const high = Math.min(1, Math.max(-1, plot.high[x]!));
		const low = Math.min(1, Math.max(-1, plot.low[x]!));
		g.fillRect(
			left + (x * w) / plot.width,
			wave + (1 - high) * amplitude,
			Math.max(1, w / plot.width),
			Math.max(1, (high - low) * amplitude)
		);
	}
	g.putImageData(heatmap(g, plot, w * scale, h * scale), left * scale, top * scale);
	g.fillStyle = '#eff5ff';
	g.font = wide ? '600 16px sans-serif' : '600 13px sans-serif';
	g.fillText(uiLabel('Waveform · amplitude'), left, wave - 11);
	g.fillText(uiLabel('Spectrogram · Hz'), left, top - 11);
	g.font = wide ? '14px sans-serif' : '12px sans-serif';
	g.textAlign = 'right';
	g.fillStyle = '#ccd7e7';
	for (const value of [1, 0, -1])
		g.fillText(String(value), left - 8, wave + (1 - value) * amplitude + 4);
	for (let i = 0; i <= 4; i++)
		g.fillText(String(Math.round((i * rate) / 8)), left - 8, bottom - (i * h) / 4 + 4);
	const ticks = wide ? 4 : 1;
	const digits = (range.end - range.start) / rate < 0.01 ? 5 : 3;
	for (let i = 0; i <= ticks; i++) {
		g.textAlign = i === 0 ? 'left' : i === ticks ? 'right' : 'center';
		const time = (range.start + ((range.end - range.start) * i) / ticks) / rate;
		g.fillText(time.toFixed(digits), left + (w * i) / ticks, bottom + 19);
	}
	g.textAlign = 'center';
	g.fillText(uiLabel('Time (s)'), left + w / 2, bottom + 40);
	if (wide) {
		g.textAlign = 'right';
		g.fillText('−90', left + w - 148, top - 11);
		g.fillText('0 dBFS', left + w, top - 11);
		const gradient = g.createLinearGradient(left + w - 140, 0, left + w - 52, 0);
		ramp.forEach((hex, i) => gradient.addColorStop(i / 6, `#${hex}`));
		g.fillStyle = gradient;
		g.fillRect(left + w - 140, top - 22, 88, 12);
	}
	if (mark) {
		const x = left + ((mark.column + 0.5) * w) / plot.width;
		const y = bottom - (mark.bin * h) / (plot.bins - 1);
		g.strokeStyle = '#ffffff';
		g.setLineDash([4, 4]);
		g.beginPath();
		g.moveTo(x, wave);
		g.lineTo(x, bottom);
		g.moveTo(left, y);
		g.lineTo(left + w, y);
		g.stroke();
		g.textAlign = 'left';
		g.font = '17px sans-serif';
		g.fillStyle = '#ccd7e7';
		g.fillText(
			`${channelLabel} · ${rate} Hz source · ${plot.size}-sample Hann · peak per column · ${mark.readout}`,
			left,
			bottom + 72,
			w
		);
		g.fillStyle = '#ffffff';
		g.font = '600 22px sans-serif';
		g.fillText(mark.note, left, bottom + 114, w);
	}
	return { left, w, wave, top, h, bottom };
}
