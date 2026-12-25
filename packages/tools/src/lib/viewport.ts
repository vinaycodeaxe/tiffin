/** Zooming and moving a picture inside a viewport, in CSS pixels. */
export interface Size {
	width: number;
	height: number;
}
export interface Point {
	x: number;
	y: number;
}
export interface View extends Point {
	/** CSS pixels per picture pixel. `x` and `y` are where the picture's top left corner sits. */
	scale: number;
}

/** Enough to count single pixels. */
export const MAX_SCALE = 48;

export function fitScale(image: Size, box: Size): number {
	return Math.min(MAX_SCALE, box.width / image.width, box.height / image.height);
}

/** Never smaller than the whole picture, centred where there is room to spare, and never moved past an edge. */
export function settle(view: View, image: Size, box: Size): View {
	const scale = Math.min(MAX_SCALE, Math.max(fitScale(image, box), view.scale));
	const along = (at: number, picture: number, room: number) =>
		picture <= room ? (room - picture) / 2 : Math.min(0, Math.max(room - picture, at));
	return { scale, x: along(view.x, image.width * scale, box.width), y: along(view.y, image.height * scale, box.height) };
}

/** What is under `point` stays under it. */
export function zoomAt(view: View, factor: number, point: Point, image: Size, box: Size): View {
	const scale = Math.min(MAX_SCALE, Math.max(fitScale(image, box), view.scale * factor));
	const k = scale / view.scale;
	return settle({ scale, x: point.x - (point.x - view.x) * k, y: point.y - (point.y - view.y) * k }, image, box);
}

/** The whole pixel under a point of the viewport, or null beside the picture. */
export function pixelAt(view: View, point: Point, image: Size): Point | null {
	const x = Math.floor((point.x - view.x) / view.scale);
	const y = Math.floor((point.y - view.y) / view.scale);
	return x >= 0 && y >= 0 && x < image.width && y < image.height ? { x, y } : null;
}

/** Move no more than it takes to keep a pixel in sight, with some of what surrounds it. */
export function reveal(view: View, pixel: Point, image: Size, box: Size): View {
	const along = (at: number, index: number, room: number) => {
		const margin = Math.min(48, room / 4);
		const from = at + index * view.scale;
		if (from < margin) return at + margin - from;
		const over = from + view.scale - (room - margin);
		return over > 0 ? at - over : at;
	};
	return settle({ scale: view.scale, x: along(view.x, pixel.x, box.width), y: along(view.y, pixel.y, box.height) }, image, box);
}
