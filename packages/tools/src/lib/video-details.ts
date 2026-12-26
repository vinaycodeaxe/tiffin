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

/** Boxes with nothing else in them. */
const DETAILS = ['udta', 'meta', 'uuid'];
/** Headers that begin with when something was made and changed, after a byte for the version and three for flags. */
const HEADERS = ['mvhd', 'tkhd', 'mdhd'];

/** What to blank, for the whole film, each of its tracks and their media. `whole`: the box is no use without it. */
function detailsOf(b: Uint8Array): { whole: boolean; start: number; from: number; to: number }[] {
	const within = (outer: Box[], name: string) => outer.filter(({ type }) => type === name).flatMap(({ body, end }) => boxes(b, body, end));
	const all = boxes(b);
	const film = within(all, 'moov');
	const tracks = within(film, 'trak');
	return [...all, ...film, ...tracks, ...within(tracks, 'mdia')]
		.flatMap(({ type, start, body, end }) => {
			if (DETAILS.includes(type)) return [{ whole: true, start, from: body, to: end }];
			if (HEADERS.includes(type)) return [{ whole: false, start, from: body + 4, to: Math.min(end, body + (b[body] === 1 ? 20 : 12)) }];
			return [];
		})
		.filter(({ from, to }) => b.subarray(from, to).some((byte) => byte !== 0));
}

/** Whether a video or recording has such details, and whether they include a place. */
export function videoDetails(b: Uint8Array): { any: boolean; place: boolean } {
	const found = detailsOf(b);
	return { any: found.length > 0, place: found.some(({ whole, from, to }) => whole && /\xa9xyz|loci|ISO6709|GPSLatitude/.test(latin1(b.subarray(from, to)))) };
}

/** A copy without them. */
export function withoutVideoDetails(b: Uint8Array): Uint8Array {
	const out = b.slice();
	for (const { whole, start, from, to } of detailsOf(b)) {
		// “free” is a box that players skip.
		if (whole) out.set([0x66, 0x72, 0x65, 0x65], start + 4);
		out.fill(0, from, to);
	}
	return out;
}
