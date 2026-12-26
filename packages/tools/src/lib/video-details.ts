/**
 * What MP4, MOV, M4A and 3GP files say about a recording: where, when, with what device, and its title. Players don't need
 * any of it. It's blanked where it is, so nothing in the file moves and its picture and sound are found as before.
 */

interface Box {
	type: string;
	start: number;
	body: number;
	end: number;
}

const u32 = (b: Uint8Array, o: number) => ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0;
const latin1 = (b: Uint8Array) => new TextDecoder('latin1').decode(b);

function boxes(b: Uint8Array, from = 0, to = b.length): Box[] {
	const out: Box[] = [];
	for (let o = from; o + 8 <= to; ) {
		// 1: the length follows in 64 bits. 0: all the rest.
		const size = u32(b, o);
		const body = o + (size === 1 ? 16 : 8);
		const end = size === 1 ? o + u32(b, o + 8) * 2 ** 32 + u32(b, o + 12) : size ? o + size : to;
		if (!(end >= body && end <= to)) break;
		out.push({ type: latin1(b.subarray(o + 4, o + 8)), start: o, body, end });
		o = end;
	}
	return out;
}

const DETAILS = ['udta', 'meta', 'uuid'];

/** The boxes with details, of the whole film and of each of its tracks. */
function detailsOf(b: Uint8Array): Box[] {
	const all = boxes(b);
	const inside = all.filter(({ type }) => type === 'moov').flatMap(({ body, end }) => boxes(b, body, end));
	const tracks = inside.filter(({ type }) => type === 'trak').flatMap(({ body, end }) => boxes(b, body, end));
	return [...all, ...inside, ...tracks].filter(({ type, body, end }) => DETAILS.includes(type) && b.subarray(body, end).some((byte) => byte !== 0));
}

/** Whether a video or recording has such details, and whether they include a place. */
export function videoDetails(b: Uint8Array): { any: boolean; place: boolean } {
	const found = detailsOf(b);
	return { any: found.length > 0, place: found.some(({ body, end }) => /\xa9xyz|loci|ISO6709|GPSLatitude/.test(latin1(b.subarray(body, end)))) };
}

/** A copy without them. */
export function withoutVideoDetails(b: Uint8Array): Uint8Array {
	const out = b.slice();
	for (const { start, body, end } of detailsOf(b)) {
		// A box that players skip.
		out.set([0x66, 0x72, 0x65, 0x65], start + 4);
		out.fill(0, body, end);
	}
	return out;
}
