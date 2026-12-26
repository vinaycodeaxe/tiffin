/**
 * What MP4, MOV, M4A and 3GP files say about a recording: where, when, with what device, and its title. Players don't need
 * any of it. It's blanked where it is, so nothing in the file moves and its picture and sound are found as before.
 *
 * Cameras also record beside the picture: where they were, how they moved. There are many ways (ExifTool's QuickTimeStream.pl
 * knows most), so this goes by what a player shows: all media data that no picture, sound or caption uses is blanked.
 */

interface Box {
	type: string;
	start: number;
	body: number;
	end: number;
}
type Range = readonly [from: number, to: number];

/** No real video comes near these. A file made to use up memory or time does. */
const MAX_BOXES = 1_000_000;
const MAX_SAMPLES = 1_000_000;
/** What is left of them for the file that is being read. All of its tracks together can't use much more than its bytes. */
const left = { boxes: 0, samples: 0, bytes: 0 };

const u16 = (b: Uint8Array, o: number) => (b[o]! << 8) | b[o + 1]!;
const u32 = (b: Uint8Array, o: number) => ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0;
/** One letter for each byte. The browser's own “latin1” has other ones for 0x80 to 0x9F, but none of the words here do. */
const latin1 = (b: Uint8Array) => new TextDecoder('latin1').decode(b);

function boxes(b: Uint8Array, from = 0, to = b.length): Box[] {
	const out: Box[] = [];
	for (let o = from; o + 8 <= to; ) {
		// 1: the length follows in 64 bits. 0: all the rest.
		const size = u32(b, o);
		const body = o + (size === 1 ? 16 : 8);
		const end = size === 1 ? o + u32(b, o + 8) * 2 ** 32 + u32(b, o + 12) : size ? o + size : to;
		if (!(end >= body && end <= to)) break;
		if (--left.boxes < 0) throw new RangeError();
		out.push({ type: latin1(b.subarray(o + 4, o + 8)), start: o, body, end });
		o = end;
	}
	return out;
}
const within = (b: Uint8Array, outer: readonly Box[], name: string) => outer.filter(({ type }) => type === name).flatMap(({ body, end }) => boxes(b, body, end));

function isEmpty(b: Uint8Array, [from, to]: Range): boolean {
	for (let i = from; i < to; i++) if (b[i]) return false;
	return true;
}

/** Whether something short is in there. Looked for in pieces, because there can be more than fits into one text. */
function has(b: Uint8Array, [from, to]: Range, pattern: RegExp): boolean {
	for (let at = from; at < to; at += 65_536) if (pattern.test(latin1(b.subarray(at, Math.min(to, at + 65_600))))) return true;
	return false;
}

/** What players need of a file and of its index. They skip all boxes that they don't know, so everything else there can go. */
const FILE = ['ftyp', 'styp', 'pdin', 'moov', 'moof', 'mdat', 'imda', 'mfra', 'sidx', 'ssix', 'wide'];
const FILM = ['mvhd', 'trak', 'mvex', 'iods', 'pssh', 'cmov', 'rmra', 'clip', 'ctab', 'prfl'];
/** Boxes with nothing else in them. */
const DETAILS = ['udta', 'meta', 'uuid', 'free', 'skip'];
/** Headers that begin with when something was made and changed, after a byte for the version and three for flags. */
const HEADERS = ['mvhd', 'tkhd', 'mdhd'];
const PLACE = /\xa9xyz|loci|ISO6709|GPS[LFPU\d]|freeGPS /;

// ── Tracks ─────────────────────────────────────────────────────────────────

/** Tracks that people see or hear, or that help to play them. */
const SHOWN = ['vide', 'auxv', 'pict', 'soun', 'musi', 'text', 'sbtl', 'subt', 'subp', 'clcp', 'hint', 'odsm', 'sdsm'];
const CAPTIONS = ['text', 'sbtl', 'subt'];
/** Some cameras write captions with where they are: GPS (12.9716, 77.5946, 16), HOME(W: 77.5946, N: 12.9716), Lat:12.9716, 1258.2960,N,07735.6760,E, N12.9716-E77.5946 */
const COORDINATES = /(?:GPS|HOME) ?\( ?(?:[NSEW]: ?)?[-+]?\d{1,3}\.\d+ ?,|\b(?:LAT|[Ll]at(?:itude)?) ?[:=] ?[-+]?\d{1,3}\.\d{3}|\d\.\d+,[NS],\d{2,5}\.\d+,[EW]\b|[NS]\d+\.\d+-[EW]\d+\.\d/;
/** Or with when, or with what isn't even text: NMEA without a place, 2026-12-20 10:28:07, Garmin, Ambarella, Roadhawk */
const MEASURED = /[A-Z]{2}(?:GGA|RMC),|\d{4}[-/.:]\d\d[-/.:]\d\d[ T]\d\d:\d\d:\d\d|^[\s\S]{0,4}PNDM|^[\s\S]{2}(?:\xaa{4}|\xf2\xe1\xf0\xee)TT|\*[\dA-F]{2}~$/;

/** How long a sample of plain sound is, by its kind. 0: its description says how many bits. */
const PLAIN: Record<string, number> = { 'raw ': 0, NONE: 0, twos: 0, sowt: 0, lpcm: 0, ulaw: 1, alaw: 1, in24: 3, in32: 4, fl32: 4, fl64: 8 };

/**
 * How long each moment of a sound is, if all are as long as its table says. QuickTime only says “1” there for plain sound.
 * The real length follows from its description, and players go by that.
 */
function momentSize(b: Uint8Array, tables: readonly Box[], said: number): number | undefined {
	const table = tables.find(({ type }) => type === 'stsd');
	const [sound] = table ? boxes(b, table.body + 8, table.end) : [];
	if (!sound || sound.end - sound.body < 28) return undefined;
	const size = PLAIN[sound.type];
	if (said > 1 && size === undefined) return said;
	const at = (o: number) => u32(b, sound.body + o);
	const version = u16(b, sound.body + 8);
	const real = version === 1 ? at(36) / at(28) : version === 2 ? at(56) / at(60) : size === undefined ? undefined : u16(b, sound.body + 16) * (size || Math.ceil(u16(b, sound.body + 18) / 8));
	return said > 1 && said !== real ? undefined : real;
}

interface Track {
	box: Box;
	handler: string;
	/** Where its data is in the file. Nothing if its tables don't clearly say so. */
	samples?: Range[];
}

function readTrack(b: Uint8Array, box: Box): Track {
	const media = within(b, boxes(b, box.body, box.end), 'mdia');
	const info = within(b, media, 'minf');
	const kind = media.find(({ type }) => type === 'hdlr');
	// Picture and sound have a header of their own, too.
	const handler = info.some(({ type }) => type === 'vmhd') ? 'vide' : info.some(({ type }) => type === 'smhd') ? 'soun' : kind ? latin1(b.subarray(kind.body + 8, kind.body + 12)) : '';
	return { box, handler, samples: readSamples(b, info, handler) };
}

/** Piece by piece for captions, and otherwise as they lie together. */
function readSamples(b: Uint8Array, info: readonly Box[], handler: string): Range[] | undefined {
	const tables = within(b, info, 'stbl');
	const table = (name: string) => {
		const box = tables.find(({ type }) => type === name);
		return box && new DataView(b.buffer, b.byteOffset + box.body, box.end - box.body);
	};
	const [sizes, groups, short, long] = [table('stsz'), table('stsc'), table('stco'), table('co64')];
	const offsets = short ?? long;
	// The last flag says that the samples are in this file, not in another one.
	const elsewhere = within(b, info, 'dinf').some(({ type, body, end }) => type === 'dref' && boxes(b, body + 8, end).some((source) => !(b[source.body + 3]! & 1)));
	// “saio” points at more data for them, as in films with copy protection.
	if (!sizes || !groups || !offsets || elsewhere || tables.some(({ type }) => type === 'saio')) return undefined;
	const each = CAPTIONS.includes(handler);
	try {
		const count = sizes.getUint32(8);
		const chunks = offsets.getUint32(4);
		const said = sizes.getUint32(4);
		const same = said && handler === 'soun' ? momentSize(b, tables, said) : said;
		if (same === undefined || (left.samples -= each ? count : chunks) < 0) return undefined;
		const samples: Range[] = [];
		let done = 0;
		for (let chunk = 0, group = 0; chunk < chunks; chunk++) {
			// Each group says from which chunk on there are how many samples.
			while (group + 1 < groups.getUint32(4) && groups.getUint32(8 + 12 * (group + 1)) <= chunk + 1) group++;
			const number = Math.min(groups.getUint32(12 + 12 * group), count - done);
			const from = short ? short.getUint32(8 + 4 * chunk) : Number(offsets.getBigUint64(8 + 8 * chunk));
			let to = from + same * number;
			if (!same)
				for (let i = 0; i < number; i++) {
					const start = to;
					to += sizes.getUint32(12 + 4 * (done + i));
					if (each) samples.push([start, to]);
				}
			if (same || !each) samples.push([from, to]);
			done += number;
			if (!(to <= b.length && (left.bytes -= to - from) >= 0 && Number.isInteger(to))) return undefined;
		}
		return done === count ? samples : undefined;
	} catch {
		// A table that ends too early.
		return undefined;
	}
}

/** Whether the tables make sense: each piece is in one of these areas, and none is in another one's place. */
function isOrderly(samples: readonly Range[], areas: readonly Box[]): boolean {
	let area = 0;
	let reach = 0;
	return samples.every(([from, to]) => {
		if (from === to) return true;
		while (area < areas.length && areas[area]!.end <= from) area++;
		const around = areas[area];
		const fits = !!around && from >= Math.max(around.body, reach) && to <= around.end;
		reach = to;
		return fits;
	});
}

/** Captions that a camera wrote, not a person: nearly all of them say where or when it was. */
function isWritten(b: Uint8Array, { handler, samples }: Track): 'where' | 'when' | undefined {
	if (!CAPTIONS.includes(handler) || !samples) return undefined;
	// Between two captions there's an empty one.
	const texts = samples.filter(([from, to]) => to - from > 2 && !isEmpty(b, [from, to]));
	const where = texts.filter((range) => has(b, range, COORDINATES)).length;
	const when = texts.filter((range) => has(b, range, MEASURED)).length;
	return Math.max(where, when) <= texts.length / 2 ? undefined : where ? 'where' : 'when';
}

// ── All of it ──────────────────────────────────────────────────────────────

interface Found {
	/** Boxes that are no use without their content. */
	whole: Box[];
	parts: Range[];
	place: boolean;
	/** There is more, but taking it out could damage the video. */
	stays: boolean;
	/** There could be more: its captions weren't read, or its index doesn't make sense and has nothing about some of its data. */
	unsure: boolean;
}

const CAMCORDER_ID = [0x17, 0xee, 0x8c, 0x60, 0xf8, 0x4d, 0x11, 0xd9, 0x8c, 0xd6, 0x08, 0x00, 0x20, 0x0c, 0x9a, 0x66];
/** Words in media data, and whether what's around them is right. */
const WORDS: Record<string, (b: Uint8Array, at: number) => boolean> = {
	// A camcorder: when, where, and with what settings.
	MDPM: (b, at) => CAMCORDER_ID.every((byte, i) => b[at - 16 + i] === byte),
	// A Tesla: where, and how fast. It's a note in the picture: its length, 6, 5, the length of what it says, and a few B.
	Bi: (b, at) => {
		for (let first = at; b[first] === 0x42; first--) {
			const more = u32(b, first - 7) - b[first - 1]!;
			if ((b[first - 3]! & 0x1f) === 6 && b[first - 2] === 5 && more > 0 && more < 64) return true;
		}
		return false;
	},
	// Many dashboard cameras.
	'freeGPS ': () => true,
	// The index that Apple's recorders leave there when they're done.
	hoov: (b, at) => latin1(b.subarray(at + 8, at + 12)) === 'mvhd'
};
/** These are in the picture itself. */
const IN_PICTURE = ['MDPM', 'Bi'];

/** Which of these words are really in some media data. */
function search(b: Uint8Array, media: readonly Box[], words: readonly string[]): Set<string> {
	const found = new Set<string>();
	for (const { body, end } of media)
		for (let from = body; from < end; from += 65_536) {
			const text = latin1(b.subarray(from, Math.min(end, from + 65_600)));
			for (const word of words) for (let o = text.indexOf(word); o >= 0 && !found.has(word); o = text.indexOf(word, o + 1)) if (WORDS[word]!(b, from + o)) found.add(word);
		}
	return found;
}

function findDetails(b: Uint8Array): Found | undefined {
	Object.assign(left, { boxes: MAX_BOXES, samples: MAX_SAMPLES, bytes: 4 * b.length });
	const all = boxes(b);
	const film = within(b, all, 'moov');
	// A moving AVIF picture has a film, too, but needs its other boxes.
	if (!film.length || all.some(({ type, body, end }) => type === 'meta' && boxes(b, body + 4, end).some((box) => box.type === 'pitm'))) return undefined;
	const tracks = film.filter(({ type }) => type === 'trak');
	const inside = tracks.flatMap(({ body, end }) => boxes(b, body, end));
	const about = within(b, inside, 'mdia');
	// A track's name can be that of the file it was made from.
	const names = [...about, ...within(b, about, 'minf')].filter(({ type }) => type === 'hdlr').map(({ body, end }): Range => [body + 24, end]);
	const read = tracks.map((track) => readTrack(b, track));
	const written = read.map((track) => isWritten(b, track));
	const shown = read.filter(({ handler }, i) => SHOWN.includes(handler) && !written[i]);
	const samples = shown.flatMap((track) => track.samples ?? []).sort((x, y) => x[0] - y[0]);

	const whole = [...film.filter(({ type }) => !FILM.includes(type)), ...[...inside, ...about].filter(({ type }) => DETAILS.includes(type))].filter(({ body, end }) => !isEmpty(b, [body, end]));
	const dates = [...film, ...inside, ...about].filter(({ type }) => HEADERS.includes(type)).map(({ body, end }): Range => [body + 4, Math.min(end, body + (b[body] === 1 ? 20 : 12))]);
	const parts = [...dates, ...names].filter((range) => !isEmpty(b, range));
	// An index that is packed, or that breaks off, can have more tracks than these.
	const isComplete = all.every(({ type, body, end }) => type !== 'moov' || isEmpty(b, [boxes(b, body, end).at(-1)?.end ?? body, end])) && !film.some(({ type }) => type === 'cmov');
	const found: Found = { whole, parts, place: written.includes('where'), stays: !isComplete, unsure: false };

	// What follows the last box is no part of the video, unless that is where the file breaks off.
	const rest = all.at(-1)!.end;
	const kind = latin1(b.subarray(rest + 4, rest + 8));
	const areas = isEmpty(b, [rest, b.length]) ? all : [...all, { type: kind === 'mdat' || kind === 'moof' ? kind : '', start: rest, body: /mdat|moof/.test(kind) ? Math.min(rest + 8, b.length) : rest, end: b.length }];
	const media = areas.filter(({ type }) => type === 'mdat');
	// In a file written in fragments, the tables have only a part of it. Without any picture or sound, something is wrong.
	const isWhole = !areas.some(({ type }) => type === 'moof');
	const isClear =
		isWhole &&
		isComplete &&
		samples.length > 0 &&
		read.every(({ handler, samples }) => (samples || !SHOWN.includes(handler)) && /^[\w ]{4}$/.test(handler)) &&
		isOrderly(samples, areas.filter(({ type }) => type === 'mdat' || !FILE.includes(type)));

	// Where the captions of a film in fragments are isn't read here.
	found.unsure = !isWhole && shown.some(({ handler }) => CAPTIONS.includes(handler));

	/** What no picture, sound or caption uses in there. */
	let next = 0;
	let reach = 0;
	const unused = ({ body, end }: Box): Range[] => {
		const gaps: Range[] = [];
		let from = Math.max(body, reach);
		while (next < samples.length && samples[next]![0] < end) {
			const [start, to] = samples[next]!;
			if (start > from) gaps.push([from, start]);
			from = reach = Math.max(from, to);
			next++;
		}
		if (from < end) gaps.push([from, end]);
		return gaps.filter((range) => !isEmpty(b, range));
	};
	for (const area of areas) {
		const { type, body, end } = area;
		if (type !== 'mdat' && FILE.includes(type)) continue;
		const gaps = unused(area);
		if (type === 'mdat' && !isClear) {
			found.unsure ||= isWhole && gaps.length > 0;
			continue;
		}
		if (type && type !== 'mdat' && gaps.length === 1 && gaps[0]![0] === body && gaps[0]![1] === end) whole.push(area);
		else for (const gap of gaps) parts.push(gap);
	}
	for (const [i, track] of read.entries()) {
		if (SHOWN.includes(track.handler) && !written[i]) continue;
		if (!isClear) {
			if (track.handler !== 'tmcd' || !track.samples?.every((range) => isEmpty(b, range))) found.stays = true;
			found.place ||= !!track.samples?.some((range) => has(b, range, PLACE));
		} else if (track.handler !== 'tmcd') whole.push(track.box);
	}
	// Players may look for a time code, so its track stays and starts at zero. It can have the name of the tape, which has a date.
	// A song from a shop has its buyer's name.
	for (const { box, handler } of read) {
		if (handler !== 'tmcd' && handler !== 'soun') continue;
		for (const { body, end } of within(b, within(b, within(b, boxes(b, box.body, box.end), 'mdia'), 'minf'), 'stbl').filter(({ type }) => type === 'stsd'))
			for (const entry of boxes(b, body + 8, end)) {
				const more = handler === 'tmcd' ? 26 : 28 + ([0, 16, 36][u16(b, entry.body + 8)] ?? 0);
				for (const extra of boxes(b, entry.body + more, entry.end)) if ((handler === 'tmcd' || extra.type === 'pinf') && !isEmpty(b, [extra.body, extra.end])) whole.push(extra);
			}
	}
	const amid = search(b, media, isClear ? IN_PICTURE : Object.keys(WORDS));
	if (amid.size) found.stays = true;
	found.unsure &&= !found.stays;
	found.place ||= amid.has('freeGPS ') || amid.has('Bi') || whole.some(({ body, end }) => has(b, [body, end], PLACE)) || parts.some((range) => has(b, range, PLACE));
	return found;
}

function detailsOf(b: Uint8Array): Found | undefined {
	try {
		return findDetails(b);
	} catch (error) {
		if (error instanceof RangeError) return undefined;
		throw error;
	}
}

/** Whether a video or recording has such details, whether they include a place, and whether there could be more. Nothing if it can't be read. */
export function videoDetails(b: Uint8Array): { any: boolean; place: boolean; unsure: boolean } | undefined {
	const found = detailsOf(b);
	return found && { any: found.stays || found.whole.length + found.parts.length > 0, place: found.place, unsure: found.unsure };
}

/** A copy without them. What can't be taken out without damage stays, and videoDetails() still finds it. */
export function withoutVideoDetails(b: Uint8Array): Uint8Array {
	const found = detailsOf(b);
	const out = new Uint8Array(b);
	if (!found) return out;
	// “free” is a box that players skip.
	for (const { start } of found.whole) out.set([0x66, 0x72, 0x65, 0x65], start + 4);
	for (const { body, end } of found.whole) out.fill(0, body, end);
	for (const [from, to] of found.parts) out.fill(0, from, to);
	return out;
}
