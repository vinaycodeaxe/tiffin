import { formatBytes, ToolError, type RunFn } from '@tiffin/core';
import { readMetadata, stripMetadata } from '../lib/exif';
import { bool, bytesOf, makeFile, u8Part } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const bytes = await bytesOf(f);
	const info = readMetadata(bytes);
	const clean = stripMetadata(bytes, bool(params.keepColor));
	if (!clean) throw new ToolError(`“${f.name}” isn't a JPEG, PNG or WebP.`, 'Convert it first, which also removes metadata.');
	const found = [
		info.gps && 'GPS location',
		info.camera && 'camera model',
		info.date && 'date taken',
		info.serial && 'serial number',
		info.software && 'software',
		info.xmp && 'XMP',
		info.iptc && 'IPTC'
	].filter(Boolean);
	ctx.log(
		found.length
			? `${f.name}: removed ${found.join(', ')} (${formatBytes(bytes.length - clean.length)})`
			: `${f.name}: no personal metadata found`
	);
	return [makeFile(f.name, f.type, u8Part(clean))];
};
