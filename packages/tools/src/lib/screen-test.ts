/**
 * Full-screen test patterns. Every one is still and plain: flashing or fast-changing screens, and dense high-contrast
 * stripes, can trigger seizures.
 */
import { uiLabel } from '@tiffin/core';

export type PatternKind = 'solid' | 'gradient' | 'uniform' | 'touch';

export interface ScreenPattern {
	id: string;
	label: string;
	kind: PatternKind;
	/** CSS background. The colours are test signals, not part of the interface. */
	background: string;
	/** Whether controls over it need dark text. */
	light: boolean;
	look: string;
}

const dead = uiLabel('Look for dots that stay a different colour.');
const banding = uiLabel('Look for visible steps. Some banding is normal on 6-bit and 8-bit screens.');
const even = uiLabel('Look for darker corners, bright edges or tinted patches.');

const solid = (id: string, label: string, colour: string, light: boolean): ScreenPattern => ({ id, label, kind: 'solid', background: colour, light, look: dead });
const ramp = (id: string, label: string, colour: string): ScreenPattern => ({ id, label, kind: 'gradient', background: `linear-gradient(90deg, #000, ${colour})`, light: false, look: banding });
const uniform = (id: string, label: string, colour: string, light: boolean): ScreenPattern => ({ id, label, kind: 'uniform', background: colour, light, look: even });

export const SCREEN_PATTERNS: ScreenPattern[] = [
	solid('white', uiLabel('White'), '#fff', true),
	solid('black', uiLabel('Black'), '#000', false),
	solid('red', uiLabel('Red'), '#f00', false),
	solid('green', uiLabel('Green'), '#0f0', true),
	solid('blue', uiLabel('Blue'), '#00f', false),
	solid('cyan', uiLabel('Cyan'), '#0ff', true),
	solid('magenta', uiLabel('Magenta'), '#f0f', true),
	solid('yellow', uiLabel('Yellow'), '#ff0', true),
	uniform('grey-75', uiLabel('Light grey'), '#bfbfbf', true),
	uniform('grey-50', uiLabel('Middle grey'), '#808080', true),
	uniform('grey-10', uiLabel('Dark grey'), '#1a1a1a', false),
	ramp('ramp-grey', uiLabel('Grey gradient'), '#fff'),
	ramp('ramp-red', uiLabel('Red gradient'), '#f00'),
	ramp('ramp-green', uiLabel('Green gradient'), '#0f0'),
	ramp('ramp-blue', uiLabel('Blue gradient'), '#00f'),
	{ id: 'touch', label: uiLabel('Touch check'), kind: 'touch', background: '#000', light: false, look: uiLabel('Drag over the whole screen. Squares that stay dark did not feel your touch.') }
];

/** At most two changes a second, well under the three flashes a second that WCAG 2.3.1 allows. */
export const MIN_CHANGE_MS = 500;

/** The next pattern, or the same one when asked too soon after the last change (a held or repeated key). */
export function stepPattern(index: number, by: 1 | -1, now: number, changed: number): number {
	if (now - changed < MIN_CHANGE_MS) return index;
	return (index + by + SCREEN_PATTERNS.length) % SCREEN_PATTERNS.length;
}

export interface TouchGrid {
	columns: number;
	rows: number;
}

/** Squares of about a fingertip, however large the screen. */
export function touchGrid(width: number, height: number, target = 56): TouchGrid {
	const fit = (n: number) => Math.min(60, Math.max(1, Math.round(n / target)));
	return { columns: fit(width), rows: fit(height) };
}

/** Squares crossed by a straight move, so a fast swipe that skips events leaves no false gaps. */
export function touchedCells(grid: TouchGrid, width: number, height: number, from: [number, number], to: [number, number]): number[] {
	const cell = ([x, y]: [number, number]) => {
		const column = Math.min(grid.columns - 1, Math.max(0, Math.floor((x / width) * grid.columns)));
		const row = Math.min(grid.rows - 1, Math.max(0, Math.floor((y / height) * grid.rows)));
		return row * grid.columns + column;
	};
	const size = Math.min(width / grid.columns, height / grid.rows);
	const steps = Math.min(500, Math.max(1, Math.ceil((Math.hypot(to[0] - from[0], to[1] - from[1]) / size) * 4)));
	const cells = new Set<number>();
	for (let i = 0; i <= steps; i++) cells.add(cell([from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps]));
	return [...cells];
}
