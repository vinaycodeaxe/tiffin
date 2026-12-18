import { phrase, renameFile, ToolError, type RunFn } from '@tiffin/core';
import { bool, makeFile, num } from '../lib/util';

/**
 * Rasterise SVG via <img>: browsers render SVG images in a restricted mode where scripts never run
 * and external resources are not loaded.
 */
export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const width = Math.round(num(params.width, 1024));
	const url = URL.createObjectURL(new Blob([await f.blob.arrayBuffer()], { type: 'image/svg+xml' }));
	try {
		const img = new Image();
		img.decoding = 'async';
		img.src = url;
		await img.decode().catch(() => {
			throw new ToolError(phrase("Couldn't render “{name}”.", { name: f.name }), 'The SVG may be invalid.');
		});
		const ratio = img.naturalHeight && img.naturalWidth ? img.naturalHeight / img.naturalWidth : 1;
		const canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = Math.max(1, Math.round(width * ratio));
		const g = canvas.getContext('2d')!;
		if (!bool(params.background)) {
			g.fillStyle = '#ffffff';
			g.fillRect(0, 0, canvas.width, canvas.height);
		}
		g.drawImage(img, 0, 0, canvas.width, canvas.height);
		const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new ToolError('Encoding failed.'))), 'image/png'));
		ctx.log(phrase('{name} → {width}×{height} PNG', { name: f.name, width: canvas.width, height: canvas.height }));
		return [makeFile(renameFile(f.name, { ext: 'png' }), 'image/png', blob)];
	} finally {
		URL.revokeObjectURL(url);
	}
};
