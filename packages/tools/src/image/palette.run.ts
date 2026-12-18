import { phrase, baseName, ToolError, type RunFn, type TFile } from '@tiffin/core';
import { readableOn } from '../lib/color';
import { createCanvas, ctx2d, decodeImage, samplePixels } from '../lib/image';
import { extractPalette, paletteAse, paletteCss, paletteGpl, paletteJson, toRgba, type Swatch } from '../lib/palette';
import { bool, makeFile, num, str, u8Part } from '../lib/util';

/** A swatch card: one column per colour with its hex code and share. */
export async function swatchPng(swatches: Swatch[]): Promise<Blob> {
	const col = 200;
	const canvas = createCanvas(col * swatches.length, 260);
	const g = ctx2d(canvas);
	g.fillStyle = '#ffffff';
	g.fillRect(0, 0, canvas.width, canvas.height);
	swatches.forEach((s, i) => {
		g.fillStyle = s.hex;
		g.fillRect(i * col, 0, col, 200);
		try {
			g.font = '600 22px ui-monospace, Menlo, Consolas, monospace';
			g.textAlign = 'center';
			g.fillStyle = '#16181d';
			g.fillText(s.hex.toUpperCase(), i * col + col / 2, 236);
			g.font = '500 16px ui-sans-serif, system-ui, sans-serif';
			g.fillStyle = readableOn(toRgba(s.rgb));
			g.fillText(`${Math.round(s.share * 100)}%`, i * col + col / 2, 186);
		} catch {
			// Some browsers can't draw text in background canvases; the colours still tell the story.
		}
	});
	return canvas.convertToBlob({ type: 'image/png' });
}

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const bitmap = await decodeImage(f, ctx.device);
	const { data } = samplePixels(bitmap);
	bitmap.close();
	const swatches = extractPalette(data, num(params.count, 6));
	if (!swatches.length) throw new ToolError(
		phrase('“{name}” is fully transparent — there are no colours to pick.', { name: f.name })
	);
	const base = `${baseName(f.name) || 'image'}-palette`;
	const want = str(params.export, 'all');
	const has = (k: string) => want === 'all' || want === k;
	const out: TFile[] = [];
	if (has('png')) out.push(makeFile(`${base}.png`, 'image/png', await swatchPng(swatches)));
	if (has('css')) out.push(makeFile(`${base}.css`, 'text/css', paletteCss(swatches)));
	if (has('json')) out.push(makeFile(`${base}.json`, 'application/json', paletteJson(swatches, f.name)));
	if (has('gpl')) out.push(makeFile(`${base}.gpl`, 'text/x-gimp-palette', paletteGpl(swatches, baseName(f.name) || 'Palette')));
	if (has('ase')) out.push(makeFile(`${base}.ase`, 'application/octet-stream', u8Part(paletteAse(swatches))));
	if (bool(params.keep)) out.push(f);
	ctx.log(`${f.name}: ${swatches.map((s) => s.hex).join(' ')}`);
	return out;
};
