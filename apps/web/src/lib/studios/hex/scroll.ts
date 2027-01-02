/**
 * Scrolling through files of any size. A browser can't make an element taller than some millions of pixels, and a file of a
 * few gigabytes needs far more. So the scrolled area has a largest height. Near its start and end it moves pixel by pixel,
 * and between them each of its pixels stands for many.
 */

/** Below what all browsers can do. Firefox stops first, at about 17 million. */
export const TALLEST = 12_000_000;
const EDGE = 1_000_000;

/** How tall the scrolled area is for rows that need `height`. */
export const areaFor = (height: number): number => Math.min(height, TALLEST);

/** Where the rows are when the area is scrolled to `scroll`. `view` is the height that's on screen. */
export function toRows(scroll: number, height: number, view: number): number {
	const [most, all] = [Math.max(0, areaFor(height) - view), Math.max(0, height - view)];
	scroll = Math.max(0, Math.min(scroll, most));
	if (height <= TALLEST || scroll <= EDGE) return scroll;
	if (scroll >= most - EDGE) return all - (most - scroll);
	return EDGE + ((scroll - EDGE) / (most - 2 * EDGE)) * (all - 2 * EDGE);
}

/** The other way round: how far to scroll the area for rows that start at `top`. */
export function toScroll(top: number, height: number, view: number): number {
	const [most, all] = [Math.max(0, areaFor(height) - view), Math.max(0, height - view)];
	top = Math.max(0, Math.min(top, all));
	if (height <= TALLEST || top <= EDGE) return top;
	if (top >= all - EDGE) return most - (all - top);
	return EDGE + ((top - EDGE) / (all - 2 * EDGE)) * (most - 2 * EDGE);
}

/**
 * Where the rows go when the area went from `last` to `scroll`: as far as a wheel or a finger moved it, or to the place that
 * belongs to it when somebody took the scroll bar.
 */
export function follow(
	top: number,
	last: number,
	scroll: number,
	height: number,
	view: number
): number {
	const step = scroll - last;
	const most = areaFor(height) - view;
	if (
		height <= TALLEST ||
		Math.abs(step) > Math.max(4000, view * 4) ||
		scroll <= 0 ||
		scroll >= most - 1
	)
		return toRows(scroll >= most - 1 ? most : scroll, height, view);
	return Math.max(0, Math.min(top + step, height - view));
}
