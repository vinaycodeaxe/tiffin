import type { Rotation, VideoSample } from 'mediabunny';
import { createCanvas, ctx2d } from './image';

/** The most that the screen has room for. */
const WIDTH = 576;
const HEIGHT = 400;

/** A small picture of a video's frame for ctx.show(), turned the way the video shows it. */
export async function smallPicture(sample: VideoSample, turn: Rotation): Promise<ImageBitmap> {
	sample.setRotation(turn);
	const { displayWidth, displayHeight } = sample;
	const scale = Math.min(1, WIDTH / displayWidth, HEIGHT / displayHeight);
	const canvas = createCanvas(displayWidth * scale, displayHeight * scale);
	const g = ctx2d(canvas);
	g.imageSmoothingQuality = 'high';
	sample.draw(g, 0, 0, canvas.width, canvas.height);
	// The pixels themselves: a canvas snapshot can miss drawing that's still queued.
	return createImageBitmap(g.getImageData(0, 0, canvas.width, canvas.height));
}
