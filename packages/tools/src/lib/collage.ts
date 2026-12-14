/** Collage layouts: where each photo goes (and which part of it) on the output canvas. */

export interface Size {
	w: number;
	h: number;
}

export interface Placed {
	/** Destination rectangle on the collage. */
	dx: number;
	dy: number;
	dw: number;
	dh: number;
	/** Source rectangle in the photo (a centred crop when filling cells). */
	sx: number;
	sy: number;
	sw: number;
	sh: number;
}

export interface CollageOptions {
	layout: 'row' | 'column' | 'grid';
	/** Grid columns; 0 picks a balanced grid. */
	columns: number;
	/** Output width in pixels. */
	width: number;
	/** Space between photos and around the edge, in pixels. */
	gap: number;
	/** Grid cells: crop photos to fill them (keeping the upper part of tall ones), or fit whole photos inside. */
	fit: 'fill' | 'fit';
	/** Largest output area (browsers cap canvas sizes, iOS at about 16.7 MP). */
	maxPixels?: number;
}

export interface Collage {
	W: number;
	H: number;
	cells: Placed[];
}

function median(values: number[]): number {
	const s = [...values].sort((a, b) => a - b);
	return s[s.length >> 1] ?? 1;
}

function full(s: Size, x: number, y: number, w: number, h: number): Placed {
	return { dx: x, dy: y, dw: w, dh: h, sx: 0, sy: 0, sw: s.w, sh: s.h };
}

function layoutOnce(sizes: Size[], o: CollageOptions): Collage {
	const n = sizes.length;
	const gap = Math.max(0, o.gap);
	const inner = Math.max(n, o.width - 2 * gap);
	if (o.layout === 'row') {
		const aspects = sizes.map((s) => s.w / s.h);
		const rowH = Math.max(1, (inner - gap * (n - 1)) / aspects.reduce((a, b) => a + b, 0));
		let x = gap;
		const cells = sizes.map((s, i) => {
			const w = aspects[i]! * rowH;
			const c = full(s, x, gap, w, rowH);
			x += w + gap;
			return c;
		});
		return { W: o.width, H: rowH + 2 * gap, cells };
	}
	if (o.layout === 'column') {
		let y = gap;
		const cells = sizes.map((s) => {
			const h = (inner * s.h) / s.w;
			const c = full(s, gap, y, inner, h);
			y += h + gap;
			return c;
		});
		return { W: o.width, H: y, cells };
	}
	const cols = Math.max(1, Math.min(n, o.columns > 0 ? Math.round(o.columns) : Math.ceil(Math.sqrt(n))));
	const rows = Math.ceil(n / cols);
	const cellW = Math.max(1, (inner - gap * (cols - 1)) / cols);
	const aspect = Math.min(2, Math.max(0.5, median(sizes.map((s) => s.w / s.h))));
	const cellH = cellW / aspect;
	const cells = sizes.map((s, i) => {
		const r = Math.floor(i / cols);
		const inRow = r === rows - 1 ? n - r * cols : cols;
		// Centre a shorter last row.
		const offset = ((cols - inRow) * (cellW + gap)) / 2;
		const x = gap + offset + (i % cols) * (cellW + gap);
		const y = gap + r * (cellH + gap);
		if (o.fit === 'fit') {
			const k = Math.min(cellW / s.w, cellH / s.h);
			const w = s.w * k;
			const h = s.h * k;
			return full(s, x + (cellW - w) / 2, y + (cellH - h) / 2, w, h);
		}
		const k = Math.max(cellW / s.w, cellH / s.h);
		const sw = cellW / k;
		const sh = cellH / k;
		// Trim tall photos a third from the top, where faces usually are.
		return { dx: x, dy: y, dw: cellW, dh: cellH, sx: (s.w - sw) / 2, sy: (s.h - sh) * 0.35, sw, sh };
	});
	return { W: o.width, H: rows * cellH + (rows - 1) * gap + 2 * gap, cells };
}

/** Lay out photos in a row, a column or a grid, scaled down if the result would be too big. */
export function collageLayout(sizes: Size[], o: CollageOptions): Collage {
	if (!sizes.length) return { W: o.width, H: 1, cells: [] };
	let c = layoutOnce(sizes, o);
	const max = o.maxPixels ?? 16_000_000;
	if (c.W * c.H > max) {
		const k = Math.sqrt(max / (c.W * c.H)) * 0.995;
		c = layoutOnce(sizes, { ...o, width: Math.floor(o.width * k), gap: Math.floor(o.gap * k) });
	}
	// Whole pixels, so neighbouring photos meet without hairline seams.
	const cells = c.cells.map((p) => {
		const x0 = Math.round(p.dx);
		const y0 = Math.round(p.dy);
		return { ...p, dx: x0, dy: y0, dw: Math.round(p.dx + p.dw) - x0, dh: Math.round(p.dy + p.dh) - y0 };
	});
	return { W: Math.round(c.W), H: Math.max(1, Math.round(c.H)), cells };
}
