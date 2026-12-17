import { ToolError } from '@tiffin/core';
import { fontFor } from './watermark';
import { wrapText } from './wrap';

export interface Gradient {
	kind: 'linear' | 'radial' | 'mesh';
	angle: number;
	x: number;
	y: number;
	mesh?: { x: number; y: number; spread: number };
	stops: { colour: string; at: number }[];
}

/** CSS paints the first layer on top. Canvas paints these same colour pools in reverse. */
function meshLayers(g: Gradient) {
	const { x, y, spread } = g.mesh ?? { x: 80, y: 75, spread: 85 };
	const [start, middle] = g.stops;
	return {
		base: g.stops.at(-1)!.colour,
		spread,
		pools: [
			{ x: g.x, y: g.y, colour: start!.colour },
			...(g.stops.length > 2 ? [{ x, y, colour: middle!.colour }] : [])
		]
	};
}

export function gradientCss(g: Gradient): string {
	if (g.kind === 'mesh') {
		const { base, spread, pools } = meshLayers(g);
		const layers = pools.map(({ x, y, colour }) =>
			`radial-gradient(circle farthest-corner at ${x}% ${y}%, ${colour} 0%, ${colour}00 ${spread}%)`
		);
		return `background: ${[...layers, base].join(', ')};`;
	}
	const direction = g.kind === 'linear' ? `${g.angle}deg` : `circle farthest-corner at ${g.x}% ${g.y}%`;
	const stops = g.stops.map(({ colour, at }) => `${colour} ${at}%`);
	return `background: ${g.kind}-gradient(${direction}, ${stops.join(', ')});`;
}

/** CSS measures angles clockwise from up, and projects the corners onto the gradient line. */
export function gradientLine(w: number, h: number, angle: number): [number, number, number, number] {
	const radians = angle * Math.PI / 180;
	const x = Math.sin(radians);
	const y = -Math.cos(radians);
	const radius = (Math.abs(x * w) + Math.abs(y * h)) / 2;
	return [w / 2 - x * radius, h / 2 - y * radius, w / 2 + x * radius, h / 2 + y * radius];
}

export function paintGradient(ctx: CanvasRenderingContext2D, g: Gradient): void {
	const { width: w, height: h } = ctx.canvas;
	if (g.kind === 'mesh') {
		const { base, spread, pools } = meshLayers(g);
		ctx.fillStyle = base;
		ctx.fillRect(0, 0, w, h);
		for (const pool of pools.reverse()) {
			const x = w * pool.x / 100;
			const y = h * pool.y / 100;
			const radius = Math.hypot(Math.max(x, w - x), Math.max(y, h - y)) * spread / 100;
			const layer = ctx.createRadialGradient(x, y, 0, x, y, radius);
			layer.addColorStop(0, pool.colour);
			layer.addColorStop(1, `${pool.colour}00`);
			ctx.fillStyle = layer;
			ctx.fillRect(0, 0, w, h);
		}
		return;
	}
	const x = w * g.x / 100;
	const y = h * g.y / 100;
	const paint = g.kind === 'linear'
		? ctx.createLinearGradient(...gradientLine(w, h, g.angle))
		: ctx.createRadialGradient(x, y, 0, x, y, Math.hypot(Math.max(x, w - x), Math.max(y, h - y)));
	for (const { colour, at } of g.stops) paint.addColorStop(at / 100, colour);
	ctx.fillStyle = paint;
	ctx.fillRect(0, 0, w, h);
}

export const MAX_SIDE = 4096;
export const MAX_AREA = 8_000_000;

export interface Frame {
	style: 'light' | 'dark' | 'browser' | 'device' | 'none';
	padding: number;
	radius: number;
	shadow: number;
}

const sample = { width: 1024, height: 480 };

export function screenshotSize(image: { width: number; height: number } | null, frame: Frame) {
	const { width, height } = image ?? sample;
	const bar = frame.style === 'none' ? 0 : Math.round(width * 0.048);
	const pad = Math.round(Math.min(width, height) * frame.padding / 100);
	const w = width + 2 * pad;
	const h = height + bar + 2 * pad;
	const scale = Math.min(1, MAX_SIDE / Math.max(w, h), Math.sqrt(MAX_AREA / (w * h)));
	return { width: Math.max(1, Math.floor(w * scale)), height: Math.max(1, Math.floor(h * scale)), w, h, bar };
}

function example(ctx: CanvasRenderingContext2D) {
	ctx.fillStyle = '#f9fafc';
	ctx.fillRect(0, 0, sample.width, sample.height);
	ctx.fillStyle = '#525a71';
	ctx.font = fontFor('sans', 26);
	ctx.fillText('Weekly focus', 60, 76);
	ctx.font = fontFor('sans-bold', 58);
	ctx.fillStyle = '#182033';
	ctx.fillText('21 h 45 min', 56, 151);
	ctx.font = fontFor('sans', 23);
	ctx.textAlign = 'center';
	const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
	for (const [i, height] of [117, 174, 138, 218, 158, 98, 54].entries()) {
		const x = 120 + i * 130;
		ctx.beginPath();
		ctx.roundRect(x - 46, 385 - height, 92, height, 13);
		ctx.fillStyle = i === 3 ? '#5146de' : '#cdcafa';
		ctx.fill();
		ctx.fillStyle = '#525a71';
		ctx.fillText(days[i]!, x, 431);
	}
}

export function drawScreenshot(ctx: CanvasRenderingContext2D, image: ImageBitmap | HTMLCanvasElement | null, frame: Frame): void {
	const { width, height } = ctx.canvas;
	const source = image ?? sample;
	const box = screenshotSize(source, frame);
	const scale = Math.min(width / box.w, height / box.h);
	const w = Math.max(1, Math.round(source.width * scale));
	const h = Math.max(1, Math.round(source.height * scale));
	const bar = Math.round(box.bar * scale);
	const radius = Math.min(w / 2, (h + bar) / 2, frame.radius);
	ctx.save();
	ctx.translate(Math.round((width - w) / 2), Math.round((height - h - bar) / 2));
	ctx.beginPath();
	ctx.roundRect(0, 0, w, h + bar, radius);
	ctx.save();
	ctx.shadowColor = `rgba(10, 12, 30, ${frame.shadow / 100})`;
	ctx.shadowBlur = Math.min(w, h) * 0.08;
	ctx.shadowOffsetY = Math.min(w, h) * 0.04;
	ctx.fillStyle = frame.style === 'dark' || frame.style === 'device' ? '#1c1e27' : '#ffffff';
	ctx.fill();
	ctx.restore();
	ctx.clip();
	if (bar && frame.style === 'device') {
		ctx.fillStyle = '#070912';
		ctx.beginPath();
		ctx.roundRect(w / 2 - bar * 1.2, bar * 0.25, bar * 2.4, bar * 0.5, bar * 0.25);
		ctx.fill();
		ctx.fillStyle = '#43495a';
		ctx.beginPath();
		ctx.arc(w / 2 + bar * 0.9, bar * 0.5, bar * 0.11, 0, 2 * Math.PI);
		ctx.fill();
	} else if (bar && frame.style === 'browser') {
		ctx.fillStyle = '#e6ebf3';
		ctx.beginPath();
		ctx.roundRect(w * 0.15, bar * 0.18, w * 0.7, bar * 0.64, bar * 0.32);
		ctx.fill();
		ctx.strokeStyle = '#596781';
		ctx.lineWidth = bar * 0.07;
		ctx.beginPath();
		for (const [x, d] of [[0.85, -1], [1.6, 1]] as const) {
			ctx.moveTo(x * bar, bar * 0.32);
			ctx.lineTo((x + d * 0.2) * bar, bar * 0.5);
			ctx.lineTo(x * bar, bar * 0.68);
		}
		ctx.stroke();
	} else if (bar) {
		for (const [i, colour] of ['#ff665b', '#febc35', '#32c659'].entries()) {
			ctx.fillStyle = colour;
			ctx.beginPath();
			ctx.arc(bar * (0.6 + i * 0.45), bar / 2, bar * 0.14, 0, 2 * Math.PI);
			ctx.fill();
		}
	}
	ctx.translate(0, bar);
	if (image) ctx.drawImage(image, 0, 0, w, h);
	else {
		ctx.scale(w / sample.width, h / sample.height);
		example(ctx);
	}
	ctx.restore();
}

export interface Card {
	headline: string;
	detail: string;
	font: 'sans-bold' | 'serif' | 'mono';
	align: 'left' | 'center' | 'right';
	colour: string;
	overlay: number;
	accents: boolean;
	placement: 'top' | 'middle' | 'bottom';
	safeArea: 'standard' | 'wide' | 'vertical';
}

export const cardInsets = {
	standard: { x: 8, y: 10 },
	wide: { x: 14, y: 14 },
	vertical: { x: 10, y: 20 }
};

function fitText(ctx: CanvasRenderingContext2D, text: string, font: Parameters<typeof fontFor>[0], width: number, height: number, limit: number) {
	for (let size = Math.floor(limit); size >= 10; size = Math.floor(size * 0.94)) {
		ctx.font = fontFor(font, size);
		const lines = wrapText(text, width, (s) => ctx.measureText(s).width);
		const step = size * 1.18;
		if (step * lines.length <= height && lines.every((line) => ctx.measureText(line).width <= width)) {
			return { font: ctx.font, step, lines, height: step * lines.length };
		}
	}
	throw new ToolError('That text does not fit. Shorten it or remove some line breaks.');
}

export function drawCard(ctx: CanvasRenderingContext2D, gradient: Gradient, image: ImageBitmap | null, card: Card): void {
	if (!card.headline.trim()) throw new ToolError('Enter a headline for your card.');
	const { width: w, height: h } = ctx.canvas;
	const short = Math.min(w, h);
	if (image) {
		const scale = Math.max(w / image.width, h / image.height);
		const sw = w / scale;
		const sh = h / scale;
		ctx.drawImage(image, (image.width - sw) / 2, (image.height - sh) / 2, sw, sh, 0, 0, w, h);
		ctx.globalAlpha = card.overlay / 100;
	}
	paintGradient(ctx, gradient);
	ctx.globalAlpha = 1;
	ctx.fillStyle = card.colour;
	if (card.accents && !image) {
		const cx = w * (card.align === 'right' ? 0.04 : 0.96);
		ctx.strokeStyle = card.colour;
		ctx.lineWidth = short * 0.003;
		ctx.globalAlpha = 0.32;
		for (let i = 0; i < 8; i++) {
			ctx.beginPath();
			ctx.arc(cx, h * 0.1, short * (0.22 + i * 0.041), 0, Math.PI * 2);
			ctx.stroke();
		}
		ctx.globalAlpha = 1;
	}
	const detail = card.detail.trim();
	const inset = cardInsets[card.safeArea];
	const textWidth = w * (100 - 2 * inset.x) / 100;
	const textHeight = h * (100 - 2 * inset.y) / 100;
	const main = fitText(ctx, card.headline.trim(), card.font, textWidth, textHeight * (detail ? 0.675 : 1), Math.min(w * 0.115, h * 0.18));
	const sub = detail ? fitText(ctx, detail, 'sans', textWidth, textHeight * 0.25, Math.min(w * 0.046, h * 0.06)) : null;
	const gap = sub ? Math.min(short * 0.055, textHeight * 0.075) : 0;
	const space = textHeight - main.height - gap - (sub?.height ?? 0);
	let y = h * inset.y / 100 + (card.placement === 'top' ? 0 : card.placement === 'bottom' ? space : space / 2);
	const x = w * (card.align === 'left' ? inset.x : card.align === 'right' ? 100 - inset.x : 50) / 100;
	ctx.textAlign = card.align;
	ctx.textBaseline = 'middle';
	for (const block of [main, sub]) {
		if (!block) continue;
		ctx.font = block.font;
		for (const line of block.lines) {
			ctx.fillText(line, x, y + block.step / 2);
			y += block.step;
		}
		y += gap;
	}
}
