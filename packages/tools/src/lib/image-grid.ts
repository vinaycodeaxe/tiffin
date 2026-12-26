import { english, type Translator } from '@tiffin/core';
import { MAX_SIDE } from './creator';

interface Size { width: number; height: number }

/** Put remainders on the left and top; consecutive boundaries are shared by adjacent tiles. */
export function tileGrid({ width, height }: Size, columns: number, rows: number) {
	if (![columns, rows].every(n => Number.isInteger(n) && n >= 1 && n <= 32) || columns * rows > 256)
		return { error: 'Use 1–32 whole rows and columns, up to 256 tiles.' } as const;
	if (columns > width || rows > height)
		return { error: 'Each tile needs at least one pixel. Use fewer columns or rows.' } as const;
	const edge = (length: number, count: number, i: number) =>
		i * Math.floor(length / count) + Math.min(i, length % count);
	const tiles = Array.from({ length: columns * rows }, (_, i) => {
		const col = i % columns;
		const row = Math.floor(i / columns);
		const x = edge(width, columns, col);
		const y = edge(height, rows, row);
		return {
			name: `tile-${String(i + 1).padStart(3, '0')}.png`, x, y,
			width: edge(width, columns, col + 1) - x,
			height: edge(height, rows, row + 1) - y
		};
	});
	return { tiles };
}

/** Tallest first, then first available shelf. Keep the index in selection order, including duplicate names. */
export function spriteAtlas(items: (Size & { name: string })[], limit: number, gap: number, maxPixels: number, tr: Translator = english) {
	if (!Number.isInteger(limit) || limit < 1 || limit > MAX_SIDE || !Number.isInteger(gap) || gap < 0 || gap > 64)
		return { error: tr('Use a width of 1–{MAX_SIDE} px and 0–64 px between sprites.', { MAX_SIDE }) } as const;
	const shelves: { x: number; y: number; height: number }[] = [];
	const sprites = items.map(({ name, width, height }, index) => ({ index, name, width, height, x: 0, y: 0 }));
	let width = 0;
	let height = 0;
	for (const sprite of [...sprites].sort((a, b) => b.height - a.height || b.width - a.width)) {
		if (sprite.width > limit) return { error: tr('Sprite {value} needs at least {width} px of width.', {
			value: sprite.index + 1,
			width: sprite.width
		}) } as const;
		let row = shelves.find(s => s.x + sprite.width <= limit && s.height >= sprite.height);
		if (!row) {
			row = { x: 0, y: height ? height + gap : 0, height: sprite.height };
			shelves.push(row);
			height = row.y + sprite.height;
		}
		sprite.x = row.x;
		sprite.y = row.y;
		width = Math.max(width, row.x + sprite.width);
		row.x += sprite.width + gap;
	}
	if (!width || !height || height > MAX_SIDE || width * height > maxPixels)
		return { error: tr(
			'The sheet must fit {MAX_SIDE} px per side and {value} megapixels. Change the width or gap, or remove some art.',
			{ MAX_SIDE, value: Math.floor(maxPixels / 1e5) / 10 }
		) } as const;
	return { image: 'atlas.png', width, height, origin: 'top-left', unit: 'px', gap, sprites };
}
