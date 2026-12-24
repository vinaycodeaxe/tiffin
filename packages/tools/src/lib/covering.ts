/** Paint and tiles for walls and floors, in exact fractions so a full pack is never rounded up by float noise. */
import { phrase, ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import { add, decimal, divide, fraction, multiply, scaled, type Rational } from './rational';

export const MAX_SURFACES = 30;

export type LengthUnit = 'm' | 'ft';
export type TileUnit = 'cm' | 'in' | 'mm';

/** A wall, floor, door or window: width × height (or length), and how many of the same size. */
export interface Rectangle {
	width: string;
	height: string;
	count: string;
}

export interface Areas {
	gross: Rational;
	openings: Rational;
	net: Rational;
}

const ZERO = fraction(0n);
/** How many metres (or feet) one tile unit is: 1 ft = 30.48 cm and 1 in = 2.54 cm exactly. */
const TILE_LENGTH: Record<LengthUnit, Record<TileUnit, Rational>> = {
	m: { cm: fraction(1n, 100n), mm: fraction(1n, 1000n), in: fraction(254n, 10_000n) },
	ft: { cm: fraction(100n, 3048n), mm: fraction(10n, 3048n), in: fraction(1n, 12n) }
};

function positive(text: string, label: UiMessage, places = 3): Rational {
	const n = scaled(text, places, label);
	if (n <= 0n) throw new ToolError(phrase('{label}: enter a number above zero.', { label: phrase(label) }));
	return fraction(n, 10n ** BigInt(places));
}

function whole(text: string, label: UiMessage, max: number): bigint {
	const n = scaled(text, 0, label);
	if (n < 1n || n > BigInt(max)) throw new ToolError(phrase('{label}: enter a whole number from {min} to {max}.', { label: phrase(label), min: 1, max }));
	return n;
}

function percent(text: string): Rational {
	const n = scaled(text, 2, uiLabel('Extra'));
	if (n < 0n || n > 10_000n) throw new ToolError('Extra: enter a percentage from 0 to 100.');
	return fraction(n + 10_000n, 10_000n);
}

function price(text: string): Rational | null {
	if (!text.trim()) return null;
	const n = scaled(text, 2, uiLabel('Price'));
	if (n < 0n) throw new ToolError('Price: enter zero or more.');
	return fraction(n, 100n);
}

const ceil = ({ n, d }: Rational) => (n + d - 1n) / d;

function total(items: Rectangle[], name: 'surface' | 'opening'): Rational {
	if (items.length > MAX_SURFACES) throw new ToolError(phrase('Use up to {MAX_SURFACES} rows in each list.', { MAX_SURFACES }));
	return items.reduce((sum, item, i) => {
		const label = phrase(name === 'surface' ? 'Surface {index}' : 'Opening {index}', { index: i + 1 });
		const side = (which: UiMessage) => phrase('{label} {side}', { label, side: phrase(which) });
		const area = multiply(
			positive(item.width, side(uiLabel('width'))),
			positive(item.height, side(uiLabel('height or length')))
		);
		return add(sum, multiply(area, fraction(whole(item.count, side(uiLabel('quantity')), 999))));
	}, ZERO);
}

export function coveredArea(surfaces: Rectangle[], openings: Rectangle[]): Areas {
	if (!surfaces.length) throw new ToolError('Add at least one wall or floor.');
	const gross = total(surfaces, 'surface');
	const holes = total(openings, 'opening');
	const net = add(gross, { n: -holes.n, d: holes.d });
	if (net.n <= 0n) throw new ToolError('The doors and windows are as large as the walls or larger. Check the sizes.');
	return { gross, openings: holes, net };
}

export interface PaintInput {
	coats: string;
	/** Area one litre or gallon covers in one coat. */
	coverage: string;
	extra: string;
	/** Litres or gallons in one can. */
	can: string;
	price: string;
}

export function paintPlan(areas: Areas, input: PaintInput) {
	const coats = whole(input.coats, uiLabel('Coats'), 20);
	const coverage = positive(input.coverage, uiLabel('Coverage'));
	const factor = percent(input.extra);
	const can = positive(input.can, uiLabel('Can size'));
	const each = price(input.price);
	const needed = multiply(divide(multiply(areas.net, fraction(coats)), coverage), factor);
	const cans = ceil(divide(needed, can));
	return { needed, cans, bought: multiply(can, fraction(cans)), cost: each && multiply(each, fraction(cans)) };
}

export interface TileInput {
	width: string;
	height: string;
	unit: TileUnit;
	extra: string;
	perBox: string;
	price: string;
}

export function tilePlan(areas: Areas, length: LengthUnit, input: TileInput) {
	const scale = TILE_LENGTH[length][input.unit];
	const tile = multiply(
		multiply(positive(input.width, uiLabel('Tile width')), scale),
		multiply(positive(input.height, uiLabel('Tile length')), scale)
	);
	const factor = percent(input.extra);
	const perBox = whole(input.perBox, uiLabel('Tiles in a box'), 1000);
	const each = price(input.price);
	const exact = divide(areas.net, tile);
	const tiles = ceil(multiply(exact, factor));
	if (tiles > 10_000_000n) throw new ToolError('That needs more than 10 million tiles. Check the tile size and its unit.');
	const boxes = ceil(fraction(tiles, perBox));
	return { tile, minimum: ceil(exact), tiles, boxes, spare: boxes * perBox - tiles, cost: each && multiply(each, fraction(boxes)) };
}

/** Up to two decimals, without trailing zeros. A tiny amount never shows as zero. */
export function shown(value: Rational): string {
	const text = decimal(value, 2);
	return value.n && text === '0' ? '<0.01' : text;
}
