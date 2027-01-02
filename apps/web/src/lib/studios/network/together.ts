import type { TFile } from '@tiffin/core';

const PIECE = 65_536;
const pieceOf = async (blob: Blob, at: number) =>
	new Uint8Array(await blob.slice(at, at + PIECE).arrayBuffer());

/** Logs of two computers often have the same name and size. Only what's in them says whether it's one file. */
async function isSame(a: TFile, b: TFile): Promise<boolean> {
	const { size } = a.blob;
	if (a.name !== b.name || size !== b.blob.size) return false;
	if (a.blob === b.blob) return true;
	for (const at of [0, Math.floor(size / 2), Math.max(0, size - PIECE)]) {
		const [x, y] = await Promise.all([pieceOf(a.blob, at), pieceOf(b.blob, at)]);
		if (x.some((byte, i) => byte !== y[i])) return false;
	}
	return true;
}

/** The files that are open together with others, without those that were chosen twice. */
export async function together(open: readonly TFile[], more: readonly TFile[]): Promise<TFile[]> {
	const files = [...open];
	for (const file of more) {
		// One that can't be read any more is kept, so that reading it says why.
		const known = await Promise.all(files.map((one) => isSame(one, file).catch(() => false)));
		if (!known.includes(true)) files.push(file);
	}
	return files;
}
