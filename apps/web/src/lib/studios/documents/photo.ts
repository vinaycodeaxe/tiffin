import { createCanvas, ctx2d } from '@tiffin/tools/lib/image';
import { PHOTO } from '@tiffin/tools/lib/work-file';

/** Which part of a picture to take: 1 is as much as fits, and the place is in percent of what's left over. */
export interface Crop {
	zoom: number;
	x: number;
	y: number;
}

/** As much as fits. A face is usually above the middle of a tall picture. */
export const wholePhoto = (): Crop => ({ zoom: 1, x: 50, y: 30 });

/** Cuts a photo to the shape that every document takes. Only this part is ever kept. */
export async function cutPhoto(
	source: ImageBitmap | OffscreenCanvas,
	{ zoom, x, y }: Crop
): Promise<string> {
	const scale = Math.min(source.width / PHOTO.width, source.height / PHOTO.height) / zoom;
	const [w, h] = [PHOTO.width * scale, PHOTO.height * scale];
	const canvas = createCanvas(PHOTO.width, PHOTO.height);
	const g = ctx2d(canvas);
	g.fillStyle = '#ffffff';
	g.fillRect(0, 0, PHOTO.width, PHOTO.height);
	g.imageSmoothingQuality = 'high';
	const left = ((source.width - w) * x) / 100;
	const top = ((source.height - h) * y) / 100;
	g.drawImage(source, left, top, w, h, 0, 0, PHOTO.width, PHOTO.height);
	const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
	return new Promise((done, failed) => {
		const reader = new FileReader();
		reader.onload = () => done(reader.result as string);
		reader.onerror = () => failed(new Error('Could not read the photo.'));
		reader.readAsDataURL(blob);
	});
}
