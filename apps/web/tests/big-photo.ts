/** One table of a JPEG: how many codes of each length, then their values. */
const table = (id: number, counts: number[], values: number[]) => [
	id,
	...counts,
	...Array<number>(16 - counts.length).fill(0),
	...values
];
const segment = (marker: number, bytes: number[]) => [
	0xff,
	marker,
	(bytes.length + 2) >> 8,
	(bytes.length + 2) & 255,
	...bytes
];

/**
 * A photo of any size in milliseconds, without a canvas: a grey JPEG in which each block of 8 × 8 pixels has one shade.
 * `sideways` stores it as phones store an upright photo, with a note to turn it (Exif orientation 6).
 */
export function bigPhoto(
	width: number,
	height: number,
	shade: (x: number, y: number) => number,
	sideways = false
) {
	const [columns, rows] = sideways ? [height, width] : [width, height];
	const both = (n: number) => [n >> 8, n & 255];
	const head = [
		0xff,
		0xd8,
		...(sideways
			? segment(0xe1, [
					...Buffer.from(
						'Exif\0\0MM\0*\0\0\0\b\0\x01\x01\x12\0\x03\0\0\0\x01\0\x06\0\0\0\0\0\0',
						'latin1'
					)
				])
			: []),
		...segment(0xdb, [0, ...Array<number>(64).fill(8)]),
		...segment(0xc0, [8, ...both(rows), ...both(columns), 1, 1, 0x11, 0]),
		...segment(0xc4, table(0, [0, 1, 5, 1, 1, 1], [0, 1, 2, 3, 4, 5, 6, 7, 8])),
		// The only code for the other 63 values of a block: there are none.
		...segment(0xc4, table(0x10, [1], [0])),
		...segment(0xda, [1, 1, 0, 0, 63, 0])
	];
	const [across, down] = [Math.ceil(columns / 8), Math.ceil(rows / 8)];
	const body = Buffer.alloc(across * down * 4 + 16);
	let [at, bits, count] = [0, 0, 0];
	const put = (value: number, length: number) => {
		bits = (bits << length) | value;
		count += length;
		while (count >= 8) {
			count -= 8;
			const byte = (bits >> count) & 255;
			body[at++] = byte;
			if (byte === 255) body[at++] = 0;
		}
		bits &= (1 << count) - 1;
	};
	const codes = [0, 2, 3, 4, 5, 6, 14, 30, 62].map((code, i) => [code, i ? Math.max(3, i - 2) : 2]);
	let last = 0;
	for (let y = 0; y < down; y++)
		for (let x = 0; x < across; x++) {
			const value = (sideways ? shade(width - 1 - y * 8, x * 8) : shade(x * 8, y * 8)) - 128;
			const step = value - last;
			last = value;
			const size = 32 - Math.clz32(Math.abs(step));
			put(codes[size]![0]!, codes[size]![1]!);
			if (size) put(step > 0 ? step : step + (1 << size) - 1, size);
			put(0, 1);
		}
	put(127, 7);
	return Buffer.concat([Buffer.from(head), body.subarray(0, at), Buffer.from([0xff, 0xd9])]);
}
