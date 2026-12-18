/** YuNet face detection on any image, shared by the face tools. */
import { uiLabel, type RunContext } from '@tiffin/core';
import { createCanvas, ctx2d } from './image';
import { decodeYunet, type FaceBox } from './faces';
import { getOrt, getSession, toPlanar } from './ort';

const SIZE = 640;

/** Faces in `source`, with boxes and landmarks in source pixels. */
export async function detectFaces(
	source: CanvasImageSource & { width: number; height: number },
	ctx: RunContext,
	threshold: number
): Promise<FaceBox[]> {
	const [ort, session] = await Promise.all([getOrt(ctx), getSession(ctx, '/models/yunet-2023mar.onnx', uiLabel('face detection'))]);
	const W = source.width;
	const H = source.height;
	// Letterbox into the model's fixed 640×640 input.
	const scale = SIZE / Math.max(W, H);
	const letter = createCanvas(SIZE, SIZE);
	const lg = ctx2d(letter);
	lg.fillStyle = '#000';
	lg.fillRect(0, 0, SIZE, SIZE);
	lg.imageSmoothingQuality = 'high';
	lg.drawImage(source, 0, 0, Math.round(W * scale), Math.round(H * scale));
	const pixels = lg.getImageData(0, 0, SIZE, SIZE).data;
	const input = new ort.Tensor('float32', toPlanar(pixels, SIZE, SIZE, { scale: 1, bgr: true }), [1, 3, SIZE, SIZE]);
	const out = await session.run({ [session.inputNames[0]!]: input });
	return decodeYunet(out as never, SIZE, SIZE, threshold).map((b) => {
		const face: FaceBox = { x: b.x / scale, y: b.y / scale, w: b.w / scale, h: b.h / scale, score: b.score };
		if (b.landmarks) face.landmarks = b.landmarks.map(([x, y]) => [x / scale, y / scale] as [number, number]);
		return face;
	});
}
