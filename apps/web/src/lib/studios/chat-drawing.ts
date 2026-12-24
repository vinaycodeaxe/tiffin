/** What a chat's PDF can't draw by itself: emoji, pictures, and writing in scripts Tiffin has no font for. */
import { unmarked } from '@tiffin/tools/lib/chat-export';
import type { ChatHelpers, Picture } from '@tiffin/tools/lib/chat-pdf';
import { canvasToBlob } from '@tiffin/tools/lib/pdfjs';
import { u8Part } from '@tiffin/tools/lib/util';
import { wrapText } from '@tiffin/tools/lib/wrap';
import type { OpenZip } from '@tiffin/tools/lib/zip';

export const MAX_PICTURES = 1000;
/** Of the file in the ZIP, before it's made smaller. */
const MAX_PICTURE_BYTES = 40_000_000;

function sheet(width: number, height: number) {
	const canvas = document.createElement('canvas');
	canvas.width = Math.max(1, Math.ceil(width));
	canvas.height = Math.max(1, Math.ceil(height));
	return { canvas, paint: canvas.getContext('2d')! };
}

async function encode(canvas: HTMLCanvasElement, type: Picture['type']): Promise<Uint8Array> {
	const blob = await canvasToBlob(canvas, type, 0.82);
	canvas.width = canvas.height = 0;
	return new Uint8Array(await blob.arrayBuffer());
}

/** An emoji as this device draws it, in the middle of a square. */
export async function drawEmoji(text: string): Promise<Uint8Array | null> {
	const size = 72;
	const { canvas, paint } = sheet(size, size);
	paint.font = `${size * 0.8}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
	paint.fillStyle = '#1b1f24';
	const m = paint.measureText(text);
	const width = m.actualBoundingBoxLeft + m.actualBoundingBoxRight;
	const height = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
	if (width <= 0 || height <= 0) return null;
	// People and signs a device can't join are drawn side by side.
	const scale = Math.min(1, size / width, size / height);
	paint.setTransform(scale, 0, 0, scale, size / 2, size / 2);
	paint.fillText(
		text,
		(m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2,
		(m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2
	);
	return encode(canvas, 'image/png');
}

const RIGHT_TO_LEFT =
	/^[^\p{L}]*[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;

/** Lines of text in this device's fonts, each as a picture. */
export const drawLines: ChatHelpers['paint'] = async (text, { size, width, bold, color }) => {
	const scale = 3;
	const font = `${bold ? '600 ' : ''}${size}px system-ui, sans-serif`;
	const rtl = RIGHT_TO_LEFT.test(text);
	const ruler = sheet(1, 1).paint;
	ruler.font = font;
	const measure = (line: string) => ruler.measureText(line).width;
	const lines = wrapText(text, width - 1, measure);
	const widest = Math.min(width, Math.max(...lines.map(measure)) + 1);
	const height = size * 1.5;
	const out = [];
	for (const line of lines) {
		const { canvas, paint } = sheet(widest * scale, height * scale);
		paint.scale(scale, scale);
		paint.font = font;
		paint.fillStyle = color;
		paint.direction = rtl ? 'rtl' : 'ltr';
		paint.textAlign = rtl ? 'right' : 'left';
		paint.fillText(line, rtl ? widest - 0.5 : 0.5, height / 2 + size * 0.34);
		out.push({ data: await encode(canvas, 'image/png'), width: widest, height });
	}
	return out;
};

/** Unpacks the chat's pictures one at a time and makes them small enough for paper. */
export function pictureReader(zip: OpenZip, signal: AbortSignal) {
	const files = new Map(zip.files.map((file) => [unmarked(file.path.split('/').at(-1)!), file]));
	const seen = { shown: 0, missed: 0 };
	const read: ChatHelpers['picture'] = async (name) => {
		const file = files.get(name);
		if (!file || file.size > MAX_PICTURE_BYTES || seen.shown >= MAX_PICTURES) {
			seen.missed++;
			return null;
		}
		let bitmap: ImageBitmap;
		try {
			const data = await zip.read(file.path, signal);
			bitmap = await createImageBitmap(new Blob([u8Part(data)]), {
				imageOrientation: 'from-image'
			});
		} catch {
			signal.throwIfAborted();
			// Damaged, or a format this browser can't show: its name is listed instead.
			seen.missed++;
			return null;
		}
		const clear = /\.(png|webp|gif)$/i.test(name);
		const scale = Math.min(1, (clear ? 480 : 1000) / Math.max(bitmap.width, bitmap.height));
		const { canvas, paint } = sheet(bitmap.width * scale, bitmap.height * scale);
		const { width, height } = canvas;
		paint.imageSmoothingQuality = 'high';
		paint.drawImage(bitmap, 0, 0, width, height);
		bitmap.close();
		seen.shown++;
		const type = clear ? 'image/png' : 'image/jpeg';
		return { data: await encode(canvas, type), type, width, height };
	};
	return { read, seen };
}
