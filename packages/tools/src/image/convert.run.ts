import { renameFile, type RunFn } from '@tiffin/core';
import { decodeImage, encodeImage, FORMAT_EXT, FORMAT_MIME, toCanvas, type ImageFormat } from '../lib/image';
import { makeFile, num, str } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const bitmap = await decodeImage(f, ctx.device);
	const canvas = toCanvas(bitmap);
	bitmap.close();
	const format = str(params.format, 'jpeg') as ImageFormat;
	const blob = await encodeImage(canvas, format, num(params.quality, 90), str(params.background, '#ffffff'));
	ctx.log(`${f.name} → ${FORMAT_EXT[format].toUpperCase()}`);
	return [makeFile(renameFile(f.name, { ext: FORMAT_EXT[format] }), FORMAT_MIME[format], blob)];
};
