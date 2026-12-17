import { ToolError } from '@tiffin/core';
import type { chartSeries } from '@tiffin/tools/lib/table-analysis';

export type ChartStyle = 'bar' | 'line';

function short(text: string, limit: number) {
	const chars = Array.from(text.slice(0, limit * 3).replace(/\s+/g, ' '));
	return chars.length > limit ? chars.slice(0, limit - 1).join('') + '…' : chars.join('');
}

/** The preview canvas is also the PNG source. Missing rows occupy their original positions. */
export function drawChart(
	canvas: HTMLCanvasElement,
	{ points, min, max }: ReturnType<typeof chartSeries>,
	style: ChartStyle,
	title: string,
	compact: boolean
) {
	canvas.width = 1200;
	canvas.height = 680;
	const ctx = canvas.getContext('2d');
	if (!ctx)
		throw new ToolError(
			'This browser could not draw the chart. The values are still available below.'
		);
	const top = 110;
	const bottom = 566;
	const left = 146;
	const right = 1160;
	const step = (right - left) / points.length;
	const x = (i: number) => left + step * (i + 0.5);
	const y = (v: number) => top + ((max - v) / (max - min)) * (bottom - top);
	const zero = y(0);
	const ink = '#182334';
	const teal = '#066b80';
	ctx.fillStyle = '#ffffff';
	ctx.fillRect(0, 0, canvas.width, canvas.height);
	ctx.fillStyle = ink;
	ctx.font = compact ? 'bold 50px system-ui' : 'bold 36px system-ui';
	ctx.fillText(short(title, compact ? 38 : 60), 48, compact ? 49 : 58, 1100);

	ctx.font = compact ? '48px system-ui' : '24px system-ui';
	ctx.textAlign = 'right';
	for (let i = 0; i <= 5; i++) {
		const tick = i === 5 ? 0 : min + ((max - min) * i) / 4;
		const at = y(tick);
		if (i !== 5 && Math.abs(at - zero) < (compact ? 60 : 35)) continue;
		ctx.fillStyle = i === 5 ? ink : '#dce2ea';
		ctx.fillRect(left, at - 1, right - left, i === 5 ? 3 : 2);
		ctx.fillStyle = ink;
		ctx.fillText(
			String(Number(tick.toPrecision(4))),
			left - 14,
			at + (compact ? 16 : 8),
			left - 24
		);
	}
	if (style === 'line') {
		ctx.beginPath();
		let connected = false;
		points.forEach(({ value }, i) => {
			if (value !== null) {
				if (connected) ctx.lineTo(x(i), y(value));
				else ctx.moveTo(x(i), y(value));
			}
			connected = value !== null;
		});
		ctx.strokeStyle = teal;
		ctx.lineWidth = 5;
		ctx.stroke();
	}

	const width = Math.min(step * 0.62, 170);
	const interval = Math.ceil(points.length / (compact ? 5 : 6));
	ctx.textAlign = 'center';
	points.forEach(({ label, value }, i) => {
		if (i % interval === 0) {
			ctx.fillStyle = ink;
			const center = Math.min(right - 48, Math.max(left + 48, x(i)));
			ctx.fillText(
				short(label, compact ? 8 : 14),
				center,
				compact ? 665 : 638,
				Math.min(interval * step - 12, 180)
			);
		}
		if (value === null) return;
		const at = y(value);
		ctx.fillStyle = teal;
		if (style === 'bar' && value !== 0) {
			ctx.fillRect(x(i) - width / 2, zero, width, at - zero);
		} else {
			ctx.beginPath();
			ctx.arc(x(i), at, Math.min(8, step / 3), 0, 2 * Math.PI);
			ctx.fill();
		}
		if (interval === 1) {
			ctx.fillStyle = ink;
			ctx.fillText(String(value), x(i), at + (value < 0 ? (compact ? 50 : 34) : -16), step - 14);
		}
	});
}
