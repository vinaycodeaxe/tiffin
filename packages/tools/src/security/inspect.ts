import { extOf, mimeFromName, sniffMime, uiLabel, type TFile } from '@tiffin/core';
import { imageSizeFromHeader } from '../lib/imagesize';

function specific(type: string) {
	const mime = type.split(';', 1)[0]!.trim().toLowerCase();
	if (!mime || mime === 'application/octet-stream' || mime === 'binary/octet-stream') return null;
	if (mime === 'image/jpg') return 'image/jpeg';
	if (mime === 'audio/x-wav') return 'audio/wav';
	return mime;
}

/** Treat formats that share a container or have only a text heuristic as hints, not exact matches. */
function evidence(head: Uint8Array) {
	const type = sniffMime(head);
	const signature = String.fromCharCode(...head.subarray(0, 12));
	if (head.length === 0) return { hint: 'Empty file', unknown: true };
	if (signature.startsWith('\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1')) return { hint: 'OLE compound file (including some protected Office files)' };
	if (type === 'application/octet-stream') return { hint: 'No recognised signature', unknown: true };
	if (type === 'application/zip') return { hint: 'ZIP container (also used by Office and other formats)' };
	if (signature.slice(4, 8) === 'ftyp') return { hint: `ISO media container (possibly ${type})` };
	if (type === 'video/webm') return { hint: 'EBML container (WebM or Matroska)' };
	if (type === 'audio/ogg') return { hint: 'Ogg container' };
	if (type === 'audio/mpeg') return { hint: 'Possible MPEG audio or ID3 tag' };
	if (type === 'text/plain') return { hint: 'Text-like bytes, format unknown', unknown: true };
	if (type === 'application/json' || type === 'image/svg+xml') return { hint: `Text resembling ${type}` };
	if (
		(type === 'image/png' && !signature.startsWith('\x89PNG\r\n\x1a\n')) ||
		(type === 'image/gif' && !/^GIF8[79]a/.test(signature)) ||
		(type === 'application/pdf' && !/^%PDF-\d\.\d/.test(signature))
	) return { hint: 'Incomplete or unrecognised header', unknown: true };
	return { hint: type, type };
}

export async function inspectFile({ name, blob }: Pick<TFile, 'name' | 'blob'>) {
	const head = new Uint8Array(await blob.slice(0, 128 * 1024).arrayBuffer());
	const bytes = evidence(head.subarray(0, 512));
	const extension = extOf(name);
	const mapped = mimeFromName(name);
	const expected = typeof mapped === 'string' ? specific(mapped) : null;
	// TFile.type is inferred during Magic Drop. Only the original blob carries the declaration.
	const declared = specific(blob.type);
	const conflicts: string[] = [];
	if (bytes.type && expected && expected !== bytes.type) conflicts.push(uiLabel('extension'));
	if (bytes.type && declared && declared !== bytes.type) conflicts.push(uiLabel('declared type'));
	const status = bytes.unknown ? uiLabel('Unknown') : !bytes.type ? uiLabel('Ambiguous') : conflicts.length ? uiLabel('Mismatch') :
		expected || declared ? uiLabel('No mismatch found') : uiLabel('Signature only');
	const dimensions = bytes.type?.startsWith('image/') ? imageSizeFromHeader(head) : null;
	return {
		name, size: blob.size, extension, expected, declared: blob.type, evidence: bytes.hint, status, conflicts,
		labelsDiffer: !!expected && !!declared && expected !== declared,
		dimensions: dimensions?.width && dimensions.height ? dimensions : null,
		pdfVersion: bytes.type === 'application/pdf' ? new TextDecoder().decode(head.subarray(5, 8)) : null
	};
}
