/** Passport & ID photo geometry: presets, face placement, print sheets and JPEG tweaks. */

export type PhotoBackground = 'white' | 'offwhite' | 'grey' | 'blue';

export interface PhotoSpec {
	id: string;
	label: string;
	/** Output size in pixels. */
	w: number;
	h: number;
	/** Printed size in millimetres. */
	mm?: [number, number];
	/** Head height (chin to top of head) as a fraction of the photo height. */
	head: number;
	/** Space above the head as a fraction of the photo height. */
	top: number;
	bg: PhotoBackground;
	/** File-size limits from the issuer, in KB. */
	minKb?: number;
	maxKb?: number;
}

/** Common specs. Issuers change their rules, so the UI asks people to check the latest notice. */
export const PHOTO_SPECS: PhotoSpec[] = [
	{ id: 'in-passport', label: 'India passport & visa — 35×45 mm', w: 630, h: 810, mm: [35, 45], head: 0.82, top: 0.06, bg: 'white', maxKb: 250 },
	{ id: 'in-exam', label: 'Indian exams (SSC, state PSCs) — 3.5×4.5 cm, 20–50 KB', w: 350, h: 450, mm: [35, 45], head: 0.75, top: 0.09, bg: 'white', minKb: 20, maxKb: 50 },
	{ id: 'in-bank', label: 'Bank exams (IBPS, SBI) — 200×230 px, 20–50 KB', w: 200, h: 230, head: 0.68, top: 0.1, bg: 'white', minKb: 20, maxKb: 50 },
	{ id: 'in-upsc', label: 'UPSC — 600×600 px, 20–300 KB', w: 600, h: 600, head: 0.72, top: 0.1, bg: 'white', minKb: 20, maxKb: 300 },
	{ id: 'in-nta', label: 'NEET, JEE, CUET (NTA) — 3.5×4.5 cm, 10–200 KB', w: 413, h: 531, mm: [35, 45], head: 0.8, top: 0.07, bg: 'white', minKb: 10, maxKb: 200 },
	{ id: 'us', label: 'US passport & visa — 2×2 in', w: 600, h: 600, mm: [50.8, 50.8], head: 0.59, top: 0.085, bg: 'white', maxKb: 240 },
	{ id: 'uk', label: 'UK passport — 35×45 mm', w: 700, h: 900, mm: [35, 45], head: 0.7, top: 0.11, bg: 'grey' },
	{ id: 'schengen', label: 'Schengen visa — 35×45 mm', w: 413, h: 531, mm: [35, 45], head: 0.755, top: 0.09, bg: 'white' },
	{ id: 'canada', label: 'Canada passport — 50×70 mm', w: 591, h: 827, mm: [50, 70], head: 0.48, top: 0.15, bg: 'white' }
];

export const BACKGROUNDS: Record<PhotoBackground, string> = {
	white: '#ffffff',
	offwhite: '#f4f1ea',
	grey: '#e4e6e8',
	blue: '#cfe3f6'
};

/** A custom spec: the head fills `headPct` of the height with a proportional margin above. */
export function customSpec(w: number, h: number, headPct: number): PhotoSpec {
	const head = Math.min(0.9, Math.max(0.3, headPct / 100));
	return { id: 'custom', label: 'Custom', w: Math.round(w), h: Math.round(h), head, top: (1 - head) * 0.38, bg: 'white' };
}

/** Physical print size: the spec's own, or 35 mm wide for pixel-only specs. */
export function printSize(spec: PhotoSpec): [number, number] {
	return spec.mm ?? [35, (35 * spec.h) / spec.w];
}

export interface FaceLandmarks {
	/** Midpoint between the eyes. */
	eye: [number, number];
	/** Head roll in radians (positive = clockwise in image coordinates). */
	roll: number;
	/** Chin height in source pixels. */
	chin: number;
}

/** Eye line, roll and chin from a face box and YuNet landmarks (right eye, left eye, nose, mouth corners). */
export function faceLandmarks(box: { x: number; y: number; w: number; h: number }, landmarks?: [number, number][]): FaceLandmarks {
	const chin = box.y + box.h;
	const [a, b] = landmarks ?? [];
	if (!a || !b) return { eye: [box.x + box.w / 2, box.y + box.h * 0.4], roll: 0, chin };
	const roll = Math.atan2(b[1] - a[1], b[0] - a[0]);
	return { eye: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], roll: Math.abs(roll) <= (20 * Math.PI) / 180 ? roll : 0, chin };
}

/**
 * Top of the head. The eyes sit about halfway between the chin and the top of the skull,
 * and hair adds a little; a measured hair line from the subject mask is used when plausible.
 */
export function estimateCrown(eyeY: number, chinY: number, hairTop?: number): number {
	const d = Math.max(1, chinY - eyeY);
	const highest = eyeY - 1.45 * d;
	const lowest = eyeY - 0.95 * d;
	if (hairTop === undefined || !Number.isFinite(hairTop)) return eyeY - 1.12 * d;
	return Math.min(lowest, Math.max(highest, hairTop));
}

export interface Placement {
	/** Source pixels → output pixels. */
	scale: number;
	/** Rotation applied around the eyes (radians). */
	rotate: number;
	/** Where the eye midpoint lands in the output. */
	at: [number, number];
	/** The eye midpoint in the source. */
	eye: [number, number];
}

/** Scale and position the source so the head fills the spec's frame. */
export function placeFace(face: FaceLandmarks, crown: number, spec: Pick<PhotoSpec, 'w' | 'h' | 'head' | 'top'>): Placement {
	const cos = Math.cos(face.roll) || 1;
	const headPx = Math.max(1, (face.chin - crown) / cos);
	const scale = (spec.head * spec.h) / headPx;
	const eyeBelowCrown = (face.eye[1] - crown) / cos;
	return {
		scale,
		rotate: -face.roll,
		at: [spec.w / 2, spec.top * spec.h + scale * eyeBelowCrown],
		eye: face.eye
	};
}

/** Map a source point through a placement (for tests and coverage checks). */
export function mapPoint(p: Placement, [x, y]: [number, number]): [number, number] {
	const dx = (x - p.eye[0]) * p.scale;
	const dy = (y - p.eye[1]) * p.scale;
	const c = Math.cos(p.rotate);
	const s = Math.sin(p.rotate);
	return [p.at[0] + dx * c - dy * s, p.at[1] + dx * s + dy * c];
}

/** Map an output point back into the source. */
export function unmapPoint(p: Placement, [x, y]: [number, number]): [number, number] {
	const dx = x - p.at[0];
	const dy = y - p.at[1];
	const c = Math.cos(-p.rotate);
	const s = Math.sin(-p.rotate);
	return [p.eye[0] + (dx * c - dy * s) / p.scale, p.eye[1] + (dx * s + dy * c) / p.scale];
}

/** Which output edges fall outside the source photo (filled with background). */
export function uncoveredEdges(p: Placement, srcW: number, srcH: number, outW: number, outH: number): { top: boolean; bottom: boolean; sides: boolean } {
	const outside = (x: number, y: number) => {
		const [sx, sy] = unmapPoint(p, [x, y]);
		return sx < -1 || sy < -1 || sx > srcW + 1 || sy > srcH + 1;
	};
	const steps = 12;
	const edge = (fn: (t: number) => [number, number]) => {
		let n = 0;
		for (let i = 0; i <= steps; i++) if (outside(...fn(i / steps))) n++;
		return n > steps / 4;
	};
	return {
		top: edge((t) => [t * outW, 0]),
		bottom: edge((t) => [t * outW, outH]),
		sides: edge((t) => [0, t * outH]) || edge((t) => [outW, t * outH])
	};
}

export interface SheetLayout {
	/** Sheet size in mm (already rotated when landscape). */
	w: number;
	h: number;
	landscape: boolean;
	cols: number;
	rows: number;
	/** Top-left corner of each photo, in mm. */
	cells: [number, number][];
}

export const SHEETS = {
	'4x6': { w: 101.6, h: 152.4, label: '4×6 in' },
	a4: { w: 210, h: 297, label: 'A4' }
} as const;

/** Fit as many photos as possible on a sheet (either orientation), centred, with gaps for cutting. */
export function sheetLayout(sheet: { w: number; h: number }, photo: [number, number], gap = 2, margin = 2): SheetLayout {
	const fit = (w: number, h: number) => {
		const cols = Math.max(0, Math.floor((w - 2 * margin + gap) / (photo[0] + gap)));
		const rows = Math.max(0, Math.floor((h - 2 * margin + gap) / (photo[1] + gap)));
		return { cols, rows };
	};
	const portrait = fit(sheet.w, sheet.h);
	const landscape = fit(sheet.h, sheet.w);
	const useLandscape = landscape.cols * landscape.rows > portrait.cols * portrait.rows;
	const { cols, rows } = useLandscape ? landscape : portrait;
	const w = useLandscape ? sheet.h : sheet.w;
	const h = useLandscape ? sheet.w : sheet.h;
	const usedW = cols * photo[0] + Math.max(0, cols - 1) * gap;
	const usedH = rows * photo[1] + Math.max(0, rows - 1) * gap;
	const x0 = (w - usedW) / 2;
	const y0 = (h - usedH) / 2;
	const cells: [number, number][] = [];
	for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells.push([x0 + c * (photo[0] + gap), y0 + r * (photo[1] + gap)]);
	return { w, h, landscape: useLandscape, cols, rows, cells };
}

/**
 * Cut marks for a sheet: short segments that continue each photo edge into the gaps and margins,
 * never over a photo. Returns [x1, y1, x2, y2] in mm.
 */
export function cutMarks(layout: SheetLayout, photo: [number, number], length = 2): [number, number, number, number][] {
	const xs = new Set<number>();
	const ys = new Set<number>();
	for (const [x, y] of layout.cells) {
		xs.add(round(x));
		xs.add(round(x + photo[0]));
		ys.add(round(y));
		ys.add(round(y + photo[1]));
	}
	const marks: [number, number, number, number][] = [];
	const top = Math.min(...ys);
	const bottom = Math.max(...ys);
	const left = Math.min(...xs);
	const right = Math.max(...xs);
	for (const x of xs) {
		marks.push([x, Math.max(0, top - length - 1), x, top - 1]);
		marks.push([x, bottom + 1, x, Math.min(layout.h, bottom + length + 1)]);
	}
	for (const y of ys) {
		marks.push([Math.max(0, left - length - 1), y, left - 1, y]);
		marks.push([right + 1, y, Math.min(layout.w, right + length + 1), y]);
	}
	return marks;
}

function round(n: number): number {
	return Math.round(n * 1000) / 1000;
}
