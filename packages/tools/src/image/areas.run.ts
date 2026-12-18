import { phrase, renameFile, ToolError, type RunFn } from '@tiffin/core';
import { applyAreas, hasAreas, parseAreas, type AreaStyle } from '../lib/areas';
import { decodeImage, encodeImage, FORMAT_EXT, FORMAT_MIME, hasAlpha, keepFormat, toCanvas } from '../lib/image';
import { makeFile, num, str } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const areas = parseAreas(str(params.areas));
	if (!hasAreas(areas)) {
		throw new ToolError('Mark at least one area to hide.', 'Drag on the preview to draw a box, or switch to the brush and paint over it.');
	}
	const bitmap = await decodeImage(f, ctx.device);
	const canvas = toCanvas(bitmap);
	bitmap.close();
	const style = str(params.style, 'pixelate') as AreaStyle;
	applyAreas(canvas, areas, style, num(params.strength, 60), str(params.color, '#000000'));
	const format = keepFormat(f.type, hasAlpha(canvas, canvas.width, canvas.height));
	// Re-encoding flattens everything into plain pixels and drops metadata.
	const blob = await encodeImage(canvas, format, num(params.quality, 92));
	const n = areas.rects.length + areas.strokes.length;
	ctx.log(
		phrase(n === 1 ? '{name}: {count} area {value2}' : '{name}: {count} areas {value2}', {
			name: f.name,
			count: n,
			value2: style === 'solid' ? phrase('filled') : style === 'blur' ? phrase('blurred') : phrase('pixelated')
		})
	);
	return [makeFile(renameFile(f.name, { ext: FORMAT_EXT[format], suffix: 'hidden' }), FORMAT_MIME[format], blob)];
};
