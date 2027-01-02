import { fontFor } from '@tiffin/tools/lib/watermark';
import { wrapText } from '@tiffin/tools/lib/wrap';
import { background } from '../competition/cards';

/** A picture to keep or share. It says only how many mistakes somebody repaired, and where. */
export function drawPractice(
	canvas: HTMLCanvasElement,
	{
		name,
		repaired,
		count,
		total,
		place
	}: {
		name: string;
		repaired: string;
		count: number;
		total: number;
		place: string;
	}
) {
	const g = background(canvas, 630);
	g.textAlign = 'center';
	/** As large as fits into two lines. */
	const line = (text: string, y: number, largest: number, colour: string) => {
		for (let size = largest; ; size -= 2) {
			g.font = fontFor('sans-bold', size);
			const lines = wrapText(text, 920, (part) => g.measureText(part).width);
			if (lines.length > 2 && size > 20) continue;
			g.fillStyle = colour;
			for (const [i, part] of lines.entries())
				g.fillText(part, 600, y + (i - (lines.length - 1) / 2) * size * 1.3);
			return;
		}
	};
	line(name, 150, 56, '#f8f9ff');
	line(`${count} / ${total}`, 325, 180, '#ffd681');
	line(repaired, 475, 42, '#f8f9ff');
	line(place, 570, 26, '#73f6d3');
}
