import type { Rgba } from './color';

/** Tolerance and the feather band are percentages of the RGB cube diagonal. Never increase alpha. */
export function colourKey(data: Uint8ClampedArray, key: Rgba, tolerance: number, feather: number) {
	const r = Math.round(key.r * 255);
	const g = Math.round(key.g * 255);
	const b = Math.round(key.b * 255);
	const scale = 100 / (Math.sqrt(3) * 255);
	for (let i = 0; i < data.length; i += 4) {
		const distance = Math.sqrt((data[i]! - r) ** 2 + (data[i + 1]! - g) ** 2 + (data[i + 2]! - b) ** 2) * scale;
		if (distance <= tolerance) data[i + 3] = 0;
		else if (distance < tolerance + feather)
			data[i + 3] = Math.round(data[i + 3]! * (distance - tolerance) / feather);
	}
}

export function artSize(width: number, height: number, columns: number) {
	if (!Number.isInteger(columns) || columns < 8 || columns > 240)
		return { error: 'Use a width of 8–240 whole characters.' } as const;
	// A character in a monospaced text editor is about twice as tall as it is wide.
	const rows = Math.max(1, Math.round(columns * height / width / 2));
	if (rows > 400) return { error: 'This would exceed 400 lines. Use fewer columns or crop the image first.' } as const;
	return { columns, rows };
}

export function characterArt(data: Uint8ClampedArray, columns: number, palette: string, contrast: number) {
	let output = '';
	for (let i = 0; i < data.length; i += 4) {
		const luma = (data[i]! * 0.2126 + data[i + 1]! * 0.7152 + data[i + 2]! * 0.0722) / 255;
		const value = Math.min(1, Math.max(0, (luma - 0.5) * contrast / 100 + 0.5));
		if (i && (i / 4) % columns === 0) output += '\n';
		output += palette[Math.round(value * (palette.length - 1))];
	}
	return output;
}
