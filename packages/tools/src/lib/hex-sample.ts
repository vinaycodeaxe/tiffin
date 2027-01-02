/** A small file with something for every part of the hex editor to show: text, numbers, dates, a picture, an archive, empty and packed bytes. */
import { strToU8, zipSync, zlibSync } from 'fflate';
import { numberBytes } from './hex-values';
import { crc32 } from './office-package';

const join = (parts: Uint8Array[]) => {
	const out = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0));
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return out;
};
const big = (value: number) => Uint8Array.from([value >>> 24, value >>> 16, value >>> 8, value]);
const utf16 = (text: string) => new Uint8Array(Uint16Array.from(text, (char) => char.charCodeAt(0)).buffer);

/** A tiffin box of 32 by 32 dots. */
function picture(): Uint8Array {
	const rows = Uint8Array.from({ length: 32 * 33 }, (_, i) => {
		const [x, y] = [(i % 33) - 1, Math.floor(i / 33)];
		if (x < 0) return 0;
		const handle = y < 8 && (x === 8 || x === 23 || (y === 3 && x > 8 && x < 23)) && y > 2;
		const box = x > 3 && x < 28 && y > 7 && y < 29;
		return handle || (box && (x === 4 || x === 27 || [8, 14, 21, 28].includes(y))) ? 1 : box ? 2 : 0;
	});
	const chunk = (type: string, data: Uint8Array) => {
		const body = join([strToU8(type), data]);
		return join([big(data.length), body, big(crc32(body))]);
	};
	return join([
		Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', Uint8Array.from([0, 0, 0, 32, 0, 0, 0, 32, 8, 3, 0, 0, 0])),
		chunk('PLTE', Uint8Array.from([247, 248, 250, 14, 15, 18, 198, 244, 50])), chunk('IDAT', zlibSync(rows, { level: 9 })), chunk('IEND', new Uint8Array(0))
	]);
}

const STORY =
	'This is an example file. It was made on your device, and nothing in it is real.\nClick a byte to see what it can mean: a number, a date, a letter or an ID.\nChange it, take it back, and save a copy. The file you open is never changed.\n';

export function hexSample(): Uint8Array<ArrayBuffer> {
	const out = new Uint8Array(24_576);
	const put = (at: number, ...parts: (Uint8Array | string)[]) => out.set(join(parts.map((part) => (typeof part === 'string' ? strToU8(part) : part))), at);
	put(0, 'EXAMPLE\0', numberBytes('1', 'int32', true)!, numberBytes(String(out.length), 'int32', true)!);
	// A date as Unix and as Windows count it, two fractions and an ID.
	put(0x10, numberBytes('1798848000', 'int32', true)!, numberBytes('3.14159', 'float32', true)!, numberBytes('134433216000000000', 'int64', true)!);
	put(0x20, numberBytes('2.718281828459045', 'float64', true)!, numberBytes('-273.15', 'float64', false)!);
	put(0x30, Uint8Array.from([0x12, 0x3e, 0x45, 0x67, 0xe8, 0x9b, 0x42, 0xd3, 0xa4, 0x56, 0x42, 0x66, 0x14, 0x17, 0x9c, 0xe1]));
	put(0x40, utf16('Text in UTF-16\0'), 'Grüße, नमस्ते, こんにちは\0');
	put(0x100, STORY.repeat(6));
	// A table of numbers, in which a picture hides.
	out.set(new Uint8Array(Uint32Array.from({ length: 800 }, (_, i) => i * i).buffer), 0x0800);
	put(0x1480, picture());
	const poem = Array.from({ length: 400 }, (_, i) => `Box ${i + 1}: ${['rice', 'dal', 'roti', 'sabzi', 'curd', 'salad'][(i * 7 + (i >> 2)) % 6]}, packed at ${6 + (i % 3)}:${String((i * 13) % 60).padStart(2, '0')}`).join('\n');
	put(0x1800, zipSync({ 'lunch.txt': [strToU8(poem), { level: 9, mtime: new Date(2027, 0, 2, 9, 30) }] }));
	// Bytes as an encrypted file has them: a simple row of numbers that looks like chance.
	for (let i = 0x3000, seed = 2027; i < 0x5000; i++) {
		seed = (seed * 48_271) % 2_147_483_647;
		out[i] = seed >> 11;
	}
	put(0x5f00, 'The end.\0');
	return out;
}
