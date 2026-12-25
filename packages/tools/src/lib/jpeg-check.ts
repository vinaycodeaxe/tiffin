/**
 * Reads the compressed data of a JPEG without drawing it, to tell whether the whole picture is there. JPEG has no
 * checksum, but damaged data soon makes no sense, or holds more or fewer blocks than the picture has.
 */

/** 'unknown' is a rare kind of JPEG (lossless, arithmetic) that isn't read here. */
export type JpegState = 'whole' | 'damaged' | 'unknown';

interface Codes {
	/** By the next 9 bits: the code's length with the bits that belong to it, times 256, plus its symbol. 0 for longer codes. */
	fast: Uint16Array;
	/** For each length: the first code, how many there are, and where their symbols start. */
	first: number[];
	count: Uint8Array;
	at: number[];
	symbols: Uint8Array;
}

interface Part {
	id: number;
	h: number;
	v: number;
	/** Blocks across and down that hold the picture, and across with the padding of whole units. */
	width: number;
	height: number;
	stride: number;
	/** Progressive only: which coefficients of each block aren't zero, 64 bits a block. */
	marks: Uint32Array;
	/** Progressive only: how many bits of each coefficient are still to come. */
	missing: Uint8Array;
}

function readCodes(count: Uint8Array, symbols: Uint8Array): Codes {
	const fast = new Uint16Array(512);
	const first: number[] = [0];
	const at: number[] = [0];
	let code = 0;
	let next = 0;
	for (let length = 1; length <= 16; length++) {
		first.push(code);
		at.push(next);
		for (let i = 0; i < count[length - 1]!; i++, code++, next++)
			if (length <= 9) fast.fill(((length + (symbols[next]! & 15)) << 8) | symbols[next]!, code << (9 - length), (code + 1) << (9 - length));
		code <<= 1;
	}
	return { fast, first, count, at, symbols };
}

/** Thrown inside only. */
class Damage extends Error {}

/** Bytes that belong to nothing, which writers leave between the parts of a picture without harm. */
const SPARE = 16;

export function checkJpeg(data: Uint8Array): JpegState {
	try {
		return read(data);
	} catch (error) {
		if (error instanceof Damage || error instanceof RangeError) return 'damaged';
		throw error;
	}
}

function read(data: Uint8Array): JpegState {
	const start = data.indexOf(0xff);
	if (start < 0 || start > 16 || data[start + 1] !== 0xd8) return 'damaged';
	const codes: (Codes | undefined)[] = [];
	const u16 = (at: number) => data[at]! * 256 + data[at + 1]!;
	let parts: Part[] | undefined;
	let progressive = false;
	let units: [across: number, down: number] = [0, 0];
	let restart = 0;
	const drawn = new Set<Part>();

	// The bits read ahead: the last `bits` of `hold`. Below 0, that many more are skipped. After the data ends they
	// are zeros, and `made` of them are.
	let at = start + 2;
	let hold = 0;
	let bits = 0;
	let made = 0;
	let ended = false;
	let run = 0;

	function fill() {
		while (bits <= 24) {
			let byte = 0;
			if (!ended) {
				byte = data[at]!;
				if (at >= data.length || (byte === 0xff && data[at + 1] !== 0)) ended = true;
				else at += byte === 0xff ? 2 : 1;
			}
			if (ended) {
				byte = 0;
				made += 8;
			}
			hold = (hold << 8) | byte;
			bits += 8;
		}
	}
	function take(count: number): number {
		if (bits < count) fill();
		bits -= count;
		return (hold >>> bits) & ((1 << count) - 1);
	}
	/** The next symbol. The bits that belong to it, its last four bits of them, are skipped. */
	function symbol(codes: Codes): number {
		if (bits < 16) fill();
		const entry = codes.fast[(hold >>> (bits - 9)) & 511]!;
		if (entry) {
			bits -= entry >> 8;
			return entry & 255;
		}
		return longSymbol(codes);
	}
	function longSymbol({ first, count, at: from, symbols }: Codes): number {
		for (let length = 10; length <= 16; length++) {
			const index = ((hold >>> (bits - length)) & ((1 << length) - 1)) - first[length]!;
			if (index >= 0 && index < count[length - 1]!) {
				const found = symbols[from[length]! + index]!;
				bits -= length + (found & 15);
				return found;
			}
		}
		throw new Damage();
	}
	/** Every block, or every few when there are restart marks, begins at a byte. What is left before it is counted. */
	function settle(): number {
		let left = Math.max(0, bits - made) >> 3;
		while (at < data.length && !(data[at] === 0xff && data[at + 1] !== 0 && data[at + 1] !== 0xff)) {
			if (data[at] !== 0xff || data[at + 1] === 0) left++;
			at += data[at] === 0xff && data[at + 1] === 0 ? 2 : 1;
		}
		hold = bits = made = run = 0;
		ended = false;
		return left;
	}

	/** One block. This is nearly all of the work, so it keeps what it needs at hand. */
	function sequential(dc: Codes, ac: Codes) {
		symbol(dc);
		const { fast } = ac;
		for (let k = 1; k < 64; k++) {
			while (bits < 16) {
				const byte = data[at]!;
				// Two at a time, as long as nothing special comes.
				if (byte === 0xff || at + 1 >= data.length || data[at + 1] === 0xff || ended) fill();
				else {
					hold = (hold << 16) | (byte << 8) | data[at + 1]!;
					at += 2;
					bits += 16;
				}
			}
			const entry = fast[(hold >>> (bits - 9)) & 511]!;
			let s = entry & 255;
			if (entry) bits -= entry >> 8;
			else s = longSymbol(ac);
			if (s & 15) {
				k += s >> 4;
				if (k > 63) throw new Damage();
			} else if (s === 0xf0) k += 15;
			else break;
		}
	}
	function refine(ac: Codes, marks: Uint32Array, block: number, from: number, to: number, bit: boolean) {
		const isSet = (k: number) => (marks[block * 2 + (k >> 5)]! >>> (k & 31)) & 1;
		const set = (k: number) => (marks[block * 2 + (k >> 5)]! |= 1 << (k & 31));
		let k = from;
		if (!bit) {
			if (run) return void run--;
			for (; k <= to; k++) {
				const s = symbol(ac);
				if (s & 15) {
					k += s >> 4;
					if (k > to) throw new Damage();
					set(k);
				} else if (s === 0xf0) k += 15;
				else {
					run = (1 << (s >> 4)) - 1 + (s >> 4 ? take(s >> 4) : 0);
					break;
				}
			}
			return;
		}
		if (!run)
			for (; k <= to; k++) {
				const s = symbol(ac);
				let zeros = s >> 4;
				if ((s & 15) > 1) throw new Damage();
				if (!(s & 15) && zeros !== 15) {
					run = (1 << zeros) + (zeros ? take(zeros) : 0);
					break;
				}
				for (; k <= to; k++) {
					if (isSet(k)) bits--;
					else if (--zeros < 0) break;
				}
				if (s & 15) {
					if (k > to) throw new Damage();
					set(k);
				}
			}
		if (run) {
			for (; k <= to; k++) if (isSet(k)) bits--;
			run--;
		}
	}

	function scan(header: number, length: number) {
		const count = data[header]!;
		if (!parts || !count || count > 4 || length < 6 + 2 * count) throw new Damage();
		const [from, to, steps] = [data[header + 1 + 2 * count]!, data[header + 2 + 2 * count]!, data[header + 3 + 2 * count]!];
		const again = steps >> 4 > 0;
		const inside = Array.from({ length: count }, (_, i) => {
			const part = parts!.find(({ id }) => id === data[header + 1 + 2 * i]);
			const tables = data[header + 2 + 2 * i]!;
			if (!part) throw new Damage();
			drawn.add(part);
			return { part, dc: codes[tables >> 4], ac: codes[4 + (tables & 15)] };
		});
		if (progressive) {
			if (from > to || to > 63 || (from && count > 1)) throw new Damage();
			for (const { part } of inside) part.missing.fill(steps & 15, from, to + 1);
		}
		const single = count === 1 ? inside[0]! : undefined;
		const [across, down] = single ? [single.part.width, single.part.height] : units;
		const block = ({ part, dc, ac }: (typeof inside)[number], x: number, y: number) => {
			if (!progressive) {
				if (!dc || !ac) throw new Damage();
				sequential(dc, ac);
			} else if (from) {
				if (!ac) throw new Damage();
				refine(ac, part.marks, y * part.stride + x, from, to, again);
			} else if (again) bits--;
			else if (dc) symbol(dc);
			else throw new Damage();
		};
		at = header + length - 2;
		hold = bits = made = run = 0;
		ended = false;
		const total = across * down;
		for (let unit = 0; unit < total; unit++) {
			if (restart && unit && unit % restart === 0) {
				if (settle() > SPARE || data[at + 1] !== 0xd0 + ((unit / restart - 1) & 7)) throw new Damage();
				at += 2;
			}
			const x = unit % across;
			const y = (unit - x) / across;
			if (single) block(single, x, y);
			else for (const item of inside) for (let v = 0; v < item.part.v; v++) for (let h = 0; h < item.part.h; h++) block(item, x * item.part.h + h, y * item.part.v + v);
			if (bits < 0) fill();
			// Zeros were made up to finish it.
			if (bits < made) throw new Damage();
		}
		if (settle() > SPARE) throw new Damage();
		while (data[at + 1]! >= 0xd0 && data[at + 1]! <= 0xd7) {
			at += 2;
			if (settle() > SPARE) throw new Damage();
		}
	}

	for (;;) {
		const next = data.indexOf(0xff, at);
		const kind = data[next + 1];
		if (next < 0 || kind === undefined || kind === 0xd9) {
			const whole = parts?.every((part) => drawn.has(part) && !part.missing.some((bits) => bits));
			return whole ? 'whole' : 'damaged';
		}
		if (next - at > SPARE) throw new Damage();
		at = next;
		if (kind === 0xff) {
			at++;
			continue;
		}
		at += 2;
		if (kind === 0 || kind === 1 || (kind >= 0xd0 && kind <= 0xd8)) continue;
		const length = u16(at);
		if (!(length >= 2) || at + length > data.length) throw new Damage();
		const body = at + 2;
		if (kind === 0xc4)
			for (let i = body; i + 17 <= at + length; ) {
				const count = data.subarray(i + 1, i + 17);
				const size = count.reduce((sum, n) => sum + n, 0);
				codes[(data[i]! >> 4) * 4 + (data[i]! & 15)] = readCodes(count, data.subarray(i + 17, i + 17 + size));
				i += 17 + size;
			}
		else if (kind === 0xdd) restart = u16(body);
		else if (kind >= 0xc0 && kind <= 0xcf && kind !== 0xc8 && kind !== 0xcc) {
			if (kind > 0xc2) return 'unknown';
			progressive = kind === 0xc2;
			const [height, width, count] = [u16(body + 1), u16(body + 3), data[body + 5]!];
			// A height of 0 is only given after the picture.
			if (!height) return 'unknown';
			if (!width || !count || count > 4 || length < 8 + 3 * count) throw new Damage();
			const shapes = Array.from({ length: count }, (_, i) => ({ id: data[body + 6 + 3 * i]!, h: data[body + 7 + 3 * i]! >> 4, v: data[body + 7 + 3 * i]! & 15 }));
			if (shapes.some(({ h, v }) => !h || !v || h > 4 || v > 4)) throw new Damage();
			const [most, tall] = [Math.max(...shapes.map(({ h }) => h)), Math.max(...shapes.map(({ v }) => v))];
			units = [Math.ceil(width / (8 * most)), Math.ceil(height / (8 * tall))];
			parts = shapes.map((shape) => ({
				...shape,
				width: Math.ceil(Math.ceil((width * shape.h) / most) / 8),
				height: Math.ceil(Math.ceil((height * shape.v) / tall) / 8),
				stride: units[0] * shape.h,
				marks: new Uint32Array(progressive ? units[0] * shape.h * units[1] * shape.v * 2 : 0),
				missing: new Uint8Array(64).fill(progressive ? 16 : 0)
			}));
		} else if (kind === 0xda) {
			scan(body, length);
			continue;
		}
		at += length;
	}
}
