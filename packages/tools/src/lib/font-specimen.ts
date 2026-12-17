import { ToolError } from '@tiffin/core';
import { wrapText } from './wrap';

export const fontBytes = 8_000_000;
export const specimenWidth = 960;

/** Bound the declared expansion of web fonts before asking the browser's font loader to decode. */
export function checkFont(data: ArrayBuffer) {
	const bad = () => new ToolError('Choose a valid TTF, OTF, WOFF or WOFF2 font, up to 8 MB.');
	if (data.byteLength < 12 || data.byteLength > fontBytes) throw bad();
	const view = new DataView(data);
	const signature = view.getUint32(0);
	if (signature === 0x774f4646 || signature === 0x774f4632) {
		if (data.byteLength < 44 || view.getUint32(8) !== data.byteLength || !view.getUint16(12) ||
			!view.getUint32(16) || view.getUint32(16) > 24_000_000) throw bad();
	} else {
		if (signature !== 0x00010000 && signature !== 0x4f54544f) throw bad();
		const tables = view.getUint16(4);
		if (!tables || tables > 256 || 12 + 16 * tables > data.byteLength) throw bad();
		for (let i=0; i<tables; i++) {
			const pos = 12 + i * 16;
			if (view.getUint32(pos + 8) + view.getUint32(pos + 12) > data.byteLength) throw bad();
		}
	}
}

export function specimenLines(
	g: CanvasRenderingContext2D, families: string[], text: string, size: number, rtl: boolean
) {
	if (!text.trim()) throw new ToolError('Enter a sample for both fonts.');
	const rows: { font:string; text:string; x:number; y:number; heading:boolean }[] = [];
	const margin = 40;
	g.textRendering = 'geometricPrecision';
	g.direction = rtl ? 'rtl' : 'ltr';
	g.textAlign = rtl ? 'right' : 'left';
	let y = 0;
	for (const [i, family] of families.entries()) {
		rows.push({ heading:true, font:'600 20px system-ui', text:`Font ${i ? 'B' : 'A'} · ${size} px`, x:margin,y:y+36 });
		y += 56;
		const font = `${size}px "${family}", system-ui`;
		g.font = font;
		const lines = wrapText(text, specimenWidth-2*margin, s => g.measureText(s).width);
		for (const line of lines) {
			const metrics = g.measureText(line);
			const x = rtl ? specimenWidth-margin : margin;
			if (x - metrics.actualBoundingBoxLeft < 0 || x + metrics.actualBoundingBoxRight > specimenWidth)
				throw new ToolError('The sample is too wide. Try a smaller type size.');
			y += Math.ceil(Math.max(metrics.actualBoundingBoxAscent, size * 0.9));
			rows.push({ font, text:line, x, y, heading:false });
			y += Math.ceil(Math.max(metrics.actualBoundingBoxDescent,size*0.25) + size*0.25);
		}
		y += 20;
		if (y > 1800) throw new ToolError('The specimen is too tall. Use less text or a smaller type size.');
	}
	return { rows, height:y };
}
