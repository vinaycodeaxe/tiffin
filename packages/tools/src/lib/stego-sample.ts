/** A picture to practise with. Four things are hidden in it, each in a way of its own. */
import { strToU8 } from 'fflate';
import { crc32 } from './office-package';
import { joinBytes, writePng, type Raster } from './png-raw';
import { hide } from './stego';

const big = (value: number) => Uint8Array.from([value >>> 24, value >>> 16, value >>> 8, value]);

export async function withSecrets(raster: Raster): Promise<Uint8Array<ArrayBuffer>> {
	await hide(raster, { text: 'This text is in the lowest bits of the colours. Three more things are hidden here.' });
	const bytes = await writePng(raster);
	// The header says that there are fewer rows, so viewers leave out the last ones.
	bytes.set(big(raster.height - 70), 20);
	bytes.set(big(crc32(bytes.subarray(12, 29))), 29);
	const note = strToU8('tEXtComment\0This is a comment. Most viewers never show it.');
	return joinBytes([bytes.subarray(0, 33), big(note.length - 4), note, big(crc32(note)), bytes.subarray(33), strToU8('And this text comes after the end of the picture.')]);
}
