/** Word files with Hindi in Kruti Dev. Text on its own is quick enough for the page. */
import type { TFile } from '@tiffin/core';
import { convertWord, type WordOptions } from '@tiffin/tools/lib/krutidev-word';

/** Has the worker loaded before there's a file for it. */
export const ready = () => undefined;

export async function word({
	file,
	...options
}: { file: TFile } & Omit<WordOptions, 'direction'> & Partial<WordOptions>) {
	return convertWord(new Uint8Array(await file.blob.arrayBuffer()), file.name, options);
}
