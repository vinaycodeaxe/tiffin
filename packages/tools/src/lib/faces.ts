export interface FaceBox {
	x: number;
	y: number;
	w: number;
	h: number;
	score: number;
	/** Right eye, left eye, nose tip, right and left mouth corners (when the model provides them). */
	landmarks?: [number, number][];
}

type Tensors = Record<string, { data: ArrayLike<number> }>;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * Decode YuNet (2023mar) outputs into boxes in input-pixel coordinates.
 * Mirrors OpenCV's FaceDetectorYN post-processing.
 */
export function decodeYunet(out: Tensors, inputW: number, inputH: number, scoreThreshold: number): FaceBox[] {
	const boxes: FaceBox[] = [];
	for (const stride of [8, 16, 32]) {
		const cls = out[`cls_${stride}`]?.data;
		const obj = out[`obj_${stride}`]?.data;
		const bbox = out[`bbox_${stride}`]?.data;
		const kps = out[`kps_${stride}`]?.data;
		if (!cls || !obj || !bbox) continue;
		const cols = Math.floor(inputW / stride);
		const rows = Math.floor(inputH / stride);
		for (let r = 0; r < rows; r++) {
			for (let c = 0; c < cols; c++) {
				const i = r * cols + c;
				const score = Math.sqrt(clamp01(cls[i]!) * clamp01(obj[i]!));
				if (score < scoreThreshold) continue;
				const cx = (c + bbox[i * 4]!) * stride;
				const cy = (r + bbox[i * 4 + 1]!) * stride;
				const w = Math.exp(bbox[i * 4 + 2]!) * stride;
				const h = Math.exp(bbox[i * 4 + 3]!) * stride;
				const face: FaceBox = { x: cx - w / 2, y: cy - h / 2, w, h, score };
				if (kps) face.landmarks = [0, 1, 2, 3, 4].map((k) => [(c + kps[i * 10 + k * 2]!) * stride, (r + kps[i * 10 + k * 2 + 1]!) * stride] as [number, number]);
				boxes.push(face);
			}
		}
	}
	return nms(boxes, 0.3);
}

function iou(a: FaceBox, b: FaceBox): number {
	const x1 = Math.max(a.x, b.x);
	const y1 = Math.max(a.y, b.y);
	const x2 = Math.min(a.x + a.w, b.x + b.w);
	const y2 = Math.min(a.y + a.h, b.y + b.h);
	const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
	return inter / (a.w * a.h + b.w * b.h - inter || 1);
}

export function nms(boxes: FaceBox[], threshold: number): FaceBox[] {
	const sorted = [...boxes].sort((a, b) => b.score - a.score);
	const keep: FaceBox[] = [];
	for (const b of sorted) if (keep.every((k) => iou(k, b) < threshold)) keep.push(b);
	return keep;
}

/** Map sensitivity (20–95 %) to a score threshold: higher sensitivity → lower threshold. */
export function thresholdFor(sensitivity: number): number {
	const s = Math.min(95, Math.max(20, sensitivity));
	return 0.95 - (s / 100) * 0.65;
}
