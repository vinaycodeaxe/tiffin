/** Makes a picture easier to read: without ruled lines, and with dark letters where they were white on a dark fill. Pure. */

/** The pixels of a page, as RGBA. */
export interface Pixels {
	data: Uint8ClampedArray;
	width: number;
	height: number;
}
/** How much darker than the paper around it a line is at least, out of 255. */
const CONTRAST = 40;

/** What's dark in one row of pixels. `of` leads to another part of the same shape. */
interface Part {
	row: number;
	from: number;
	to: number;
	of?: Part;
}
interface Shape {
	from: number;
	to: number;
	top: number;
	bottom: number;
	parts: Part[];
}
/** Puts parts together that touch. There's a list for each row of pixels, in order. */
function shapesOf(rows: readonly Part[][]): Shape[] {
	const firstOf = (part: Part): Part => {
		while (part.of) part = part.of = part.of.of ?? part.of;
		return part;
	};
	for (const [n, row] of rows.entries()) {
		const above = rows[n - 1] ?? [];
		for (let i = 0, j = 0; i < row.length && j < above.length; ) {
			const [part, last] = [row[i]!, above[j]!];
			if (last.to >= part.from && part.to >= last.from && firstOf(part) !== firstOf(last)) firstOf(part).of = firstOf(last);
			if (last.to < part.to) j++;
			else i++;
		}
	}
	const shapes = new Map<Part, Shape>();
	for (const part of rows.flat()) {
		const { row, from, to } = part;
		const shape = shapes.get(firstOf(part));
		if (!shape) shapes.set(firstOf(part), { from, to, top: row, bottom: row, parts: [part] });
		else {
			shape.from = Math.min(shape.from, from);
			shape.to = Math.max(shape.to, to);
			shape.bottom = row;
			shape.parts.push(part);
		}
	}
	return [...shapes.values()];
}

/** How to go through the picture: along lines, and from one row of pixels to the next. */
interface Way {
	length: number;
	rows: number;
	next: number;
	beside: number;
}
/** Whatever is thin and nearly level: ruled lines, but also strokes of letters. They are at most `most` pixels thick. */
function linesAlong(light: Uint8Array, { length, rows, next, beside }: Way, most: number): Shape[] {
	const parts = Array.from({ length: rows }, (_, row): Part[] => {
		const here: Part[] = [];
		// The paper beside it is looked for in two places, as there can be a letter in one of them.
		const far = Math.min(most, row, rows - 1 - row);
		const [one, other] = [far * beside, Math.ceil(far / 2) * beside];
		let from = -1;
		let to = -1;
		let paper = 255;
		for (let i = 0, at = row * beside; i <= length && far > 0; i++, at += next) {
			const dark = i < length ? light[at]! + CONTRAST : 256;
			if (dark < 256 && (light[at - one]! > dark || light[at - other]! > dark) && (light[at + one]! > dark || light[at + other]! > dark)) {
				if (from < 0) from = i;
				to = i + 1;
				paper = Math.min(Math.max(light[at - one]!, light[at - other]!), Math.max(light[at + one]!, light[at + other]!));
			} else if (from >= 0 && (dark >= paper || i - to >= most)) {
				// Up to there it can be a line that another one crosses.
				if (to - from >= most) here.push({ row, from, to });
				from = -1;
			}
		}
		return here;
	});
	return shapesOf(parts).filter(({ from, to, top, bottom }) => to - from > 4 * most && bottom - top < (to - from) / 8 + most);
}

/** Dark boxes with something light in them. Unlike a bold letter, they are dark all the way round. */
function fillsIn(light: Uint8Array, width: number, height: number, most: number, dark: number): Shape[] {
	const rows = Array.from({ length: height }, (_, row): Part[] => {
		const here: Part[] = [];
		let from = -1;
		for (let i = 0; i <= width; i++) {
			const isDark = i < width && light[row * width + i]! < dark;
			if (isDark && from < 0) from = i;
			if (isDark || from < 0) continue;
			if (i - from >= most) here.push({ row, from, to: i });
			from = -1;
		}
		return here;
	});
	return shapesOf(rows).filter(({ from, to, top, bottom, parts }) => {
		const [across, down] = [to - from, bottom - top + 1];
		if (across < 6 * most || down < 3 * most || down > height / 4 || from === 0 || to === width) return false;
		const area = parts.reduce((sum, part) => sum + part.to - part.from, 0);
		const edges = [parts.filter(({ row }) => row === top + 2), parts.filter(({ row }) => row === bottom - 2)].map((parts) => parts.reduce((sum, part) => sum + part.to - part.from, 0) / across);
		const sides = [parts.filter((part) => part.from < from + 3).length, parts.filter((part) => part.to > to - 3).length].map((count) => count / down);
		return area > (across * down) / 2 && across * down - area > 4 * most * most && [...edges, ...sides].every((share) => share > 0.9);
	});
}

/**
 * Puts paper where there are thin straight lines, much longer than any stroke of a letter is, or from one such line to
 * another. Between lines the engine makes up words, and doesn't see single digits. Nor does it see all white letters on a
 * dark fill, such as in the head of a table. Returns whether anything was changed.
 */
export function easierToRead({ data, width, height }: Pixels): boolean {
	const side = Math.max(width, height);
	const most = Math.max(4, Math.round(side / 300));
	const least = Math.max(60, side / 12);
	const light = new Uint8Array(width * height);
	// What's transparent lies on white paper.
	for (let i = 0; i < light.length; i++) light[i] = 255 - ((255 - (data[i * 4]! * 3 + data[i * 4 + 1]! * 6 + data[i * 4 + 2]!) / 10) * data[i * 4 + 3]!) / 255;
	/** How light a share of these pixels is at most. */
	const lightOf = (share: number, { from, to, top, bottom }: Omit<Shape, 'parts'>) => {
		const amounts = new Uint32Array(256);
		for (let y = top; y <= bottom; y++) for (let at = y * width + from; at < y * width + to; at++) amounts[light[at]!]!++;
		let left = share * (to - from) * (bottom - top + 1);
		return amounts.findIndex((amount) => (left -= amount) <= 0);
	};
	const white = lightOf(0.75, { from: 0, to: width, top: 0, bottom: height - 1 });
	const fills = fillsIn(light, width, height, most, 0.6 * white);
	for (const box of fills) {
		const { from, to, top, bottom } = box;
		const fill = lightOf(0.5, box);
		for (let y = top; y <= bottom; y++) for (let x = from; x < to; x++) {
			const at = y * width + x;
			light[at] = Math.min(255, Math.max(0, 255 - ((light[at]! - fill) * 255) / (white - fill)));
			data.fill(light[at]!, at * 4, at * 4 + 3);
			data[at * 4 + 3] = 255;
		}
	}

	const ways: Way[] = [{ length: width, rows: height, next: 1, beside: width }, { length: height, rows: width, next: width, beside: 1 }];
	/** Which way lines go through each pixel: 1 across the picture, 2 down, 3 where they cross. */
	const marks = new Uint8Array(width * height);
	/** Each pixel of a line, and what's beyond its ends: at a corner, that's part of the other line. */
	const eachOf = ({ parts }: Shape, { length, next, beside }: Way, use: (at: number) => void) => {
		for (const { row, from, to } of parts) for (let i = Math.max(0, from - most); i < Math.min(length, to + most); i++) use(row * beside + i * next);
	};
	const take = (line: Shape, way: number) => eachOf(line, ways[way]!, (at) => (marks[at]! |= way + 1));
	const lines = ways.map((way) => linesAlong(light, way, most));
	const long = lines.map((list) => list.filter(({ from, to }) => to - from >= least));
	if (!long.flat().length) return fills.length > 0;
	for (const [way, list] of long.entries()) for (const line of list) take(line, way);
	const short = lines.map((list, way) => {
		const { length, next, beside } = ways[way]!;
		const meets = ({ top, bottom }: Shape, from: number, step: number) => {
			for (let i = from; i !== from + step * most && i >= 0 && i < length; i += step) for (let row = top; row <= bottom; row++) if (marks[row * beside + i * next]! & (2 - way)) return true;
			return false;
		};
		return list.filter((line) => line.to - line.from < least && meets(line, line.from, -1) && meets(line, line.to - 1, 1));
	});
	for (const [way, list] of short.entries()) for (const line of list) take(line, way);

	/** The lightest place in this direction, as far as a line can be thick. */
	const paperAt = (at: number, step: number) => {
		let best = at;
		for (let i = 1, place = at + step; i <= most && place >= 0 && place < light.length; i++, place += step) if (light[place]! > light[best]!) best = place;
		return best;
	};
	const lightest = (places: number[]) => places.reduce((a, b) => (light[b]! > light[a]! ? b : a));
	const fill = (at: number, paper: number) => {
		if (light[at]! < light[paper]!) data.copyWithin(at * 4, paper * 4, paper * 4 + 4);
	};
	for (const [way, { beside }] of ways.entries())
		for (const line of [...long[way]!, ...short[way]!])
			eachOf(line, ways[way]!, (at) => {
				if (marks[at] === 3) return fill(at, lightest([-width - 1, 1 - width, width - 1, width + 1].map((step) => paperAt(at, step))));
				const sides = [paperAt(at, -beside), paperAt(at, beside)];
				// A letter that crosses the line stays.
				if (sides.every((place) => light[place]! - light[at]! > CONTRAST)) for (const place of [at - beside, at, at + beside]) fill(place, lightest(sides));
			});
	return true;
}
