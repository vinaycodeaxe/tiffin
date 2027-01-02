/** Recordings of a browser's network traffic for the Security headers checker. They can be too large for the page. */
import type { TFile } from '@tiffin/core';
import { ToolError } from '@tiffin/core';
import { HAR_LIMIT, tooLarge } from '@tiffin/tools/security/har';
import { readHeaders } from '@tiffin/tools/security/headers/read';

export async function read({ file }: { file: TFile }) {
	if (file.blob.size > HAR_LIMIT) throw tooLarge();
	const text = await file.blob.text();
	if (text.includes('\0')) throw new ToolError('This isn’t a text file.');
	return readHeaders(text);
}
