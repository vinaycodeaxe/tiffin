import { phrase, ToolError } from '@tiffin/core';

/** Refuse lossy decoding: a replacement character could change the data being reviewed. */
export async function readUtf8(blob: Blob, limit: number): Promise<string> {
	if (blob.size > limit) throw new ToolError(phrase('Choose a file no larger than {value} KiB.', { value: limit / 1024 }));
	const bytes = await blob.arrayBuffer();
	if (bytes.byteLength !== blob.size) throw new ToolError('The file could not be read in full.');
	let text;
	try {
		text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		throw new ToolError('Choose a UTF-8 text file.');
	}
	if (text.includes('\0')) throw new ToolError('Binary data is not supported. Choose a UTF-8 text file.');
	return text;
}
