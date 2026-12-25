import { phrase, formatBytes, ToolError, uiLabel, type RunFn } from '@tiffin/core';
import { readMetadata, stripMetadata } from '../lib/exif';
import { bool, bytesOf, makeFile, u8Part } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const bytes = await bytesOf(f);
	const info = readMetadata(bytes);
	const clean = stripMetadata(bytes, bool(params.keepColor));
	if (!clean) throw new ToolError(
		phrase("“{name}” isn't a JPEG, PNG or WebP.", { name: f.name }),
		'Convert it first, which also removes metadata.'
	);
	const found = [
		info.gps && 'GPS location',
		info.camera && uiLabel('camera model'),
		info.date && uiLabel('date taken'),
		info.serial && uiLabel('serial number'),
		info.software && 'software',
		info.xmp && 'XMP',
		info.iptc && 'IPTC',
		info.after && uiLabel('data after the picture')
	].filter(Boolean);
	ctx.log(
		found.length
			? phrase('{name}: removed {value} ({count})', {
					name: f.name,
					value: found.join(', '),
					count: formatBytes(bytes.length - clean.length)
				})
			: phrase('{name}: no personal metadata found', { name: f.name })
	);
	return [makeFile(f.name, f.type, u8Part(clean))];
};
