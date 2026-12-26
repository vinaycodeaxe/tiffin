/** The biodata designs: from its text to pages (typeset.ts), inside a border from biodata-art.ts. */
import type { BiodataDesign, PrintedBiodata, PrintedRow } from './biodata';
import { ARCH, archSide, borderArt, flourish, WEAVE } from './biodata-art';
import { INK, SOFT, tint } from './document-text';
import type { Face } from './document-pdf';
import { between, Flow, ids, layOut, paginate, place, type Layout, type Mark, type Measure, type Placed, type SetPage, type Type } from './typeset';

export interface BiodataLook {
	design: BiodataDesign;
	/** #rrggbb */
	colour: string;
	width: number;
	height: number;
	photo: boolean;
	/** The text is mostly in an Indian script, whose letters look larger at the same size. */
	tall?: boolean;
}

/** Names and headings are in a typeface with serifs, and the rest is not. */
export const BIODATA_FACES: Face[] = [{ family: 'calibri' }, { family: 'cambria' }];

export const RATIO = 630 / 810;
export const MUTED = '#5d6570';

/** The measurements that the Word file shares with the pages. */
export interface BiodataSizes {
	body: number;
	lead: number;
	side: number;
	/** The top margin on the first page, and on the others. */
	top: number;
	next: number;
	bottom: number;
	opening: number;
	name: number;
	heading: number;
	/** The photo's height. */
	photo: number;
	/** Space over a heading, and over a row. */
	group: number;
	row: number;
}

/** At a tightness from 0 (as designed) to 1, where the text is as small as stays easy to read. */
export function biodataSizes(design: BiodataDesign, tight = 0, tall = false): BiodataSizes {
	const at = (loose: number, close: number) => between(loose, close, tight);
	const shared = { body: at(tall ? 10.4 : 10.9, 9.2), lead: at(1.32, 1.2), opening: at(13, 11.5), name: at(26, 21), heading: at(13.4, 11.8), group: at(14, 7.5), row: at(3.4, 1.2) };
	const edge = WEAVE.edge + WEAVE.tall;
	switch (design) {
		case 'leaves':
			return { ...shared, side: at(68, 60), top: at(66, 58), next: at(68, 60), bottom: at(62, 54), photo: at(124, 106) };
		case 'arch':
			return { ...shared, side: at(76, 68), top: ARCH.top + at(38, 32), next: ARCH.side + at(30, 24), bottom: ARCH.side + at(28, 22), photo: at(112, 96) };
		case 'weave':
			return { ...shared, heading: at(12, 10.8), side: WEAVE.side + at(30, 24), top: edge + at(28, 22), next: edge + at(28, 22), bottom: edge + at(26, 22), photo: at(116, 98) };
		case 'plain':
			return { ...shared, side: at(58, 48), top: at(52, 42), next: at(52, 42), bottom: at(52, 44), photo: at(116, 98) };
	}
}

interface Setting {
	look: BiodataLook;
	sizes: BiodataSizes;
	fonts: Measure;
	body: Type;
	/** For the name and the headings. */
	title: Type;
	at: (loose: number, tight: number) => number;
	flow: (width: number) => Flow;
	id: () => number;
}

function settingOf(look: BiodataLook, fonts: Measure, tight: number): Setting {
	const id = ids();
	const sizes = biodataSizes(look.design, tight, look.tall);
	const body: Type = { size: sizes.body, colour: INK, lead: sizes.lead, family: 'calibri' };
	return {
		look, sizes, fonts, body, title: { ...body, family: 'cambria', lead: 1.25 }, id,
		at: (loose, close) => between(loose, close, tight), flow: (width) => new Flow(fonts, width, id)
	};
}

export interface RowStyle {
	/** Where the values start. */
	indent: number;
	/** Where the labels end, when they're set towards the middle. */
	end?: number;
	keep?: boolean;
}

/** Where labels and values go, `width` being the room for both. A very long label doesn't push all the values aside. */
export function rowStyle(biodata: PrintedBiodata, design: BiodataDesign, fonts: Measure, size: number, width: number): RowStyle {
	const [most, gap] = { leaves: [0.36, 14], arch: [0.42, 14], weave: [0.38, 26], plain: [0.36, 16] }[design] as [number, number];
	const widths = biodata.groups.flatMap((g) => g.rows.map((r) => (r.label ? fonts.measure(`${r.label}:`, size, { family: 'calibri' }) : 0)));
	const room = Math.max(0, ...widths.filter((w) => w <= most * width));
	if (design !== 'arch') return { indent: room + gap };
	// Labels end and values start on either side of one line down the page.
	const end = Math.max(width * 0.3, room);
	return { indent: end + gap, end };
}

function setRow(flow: Flow, row: PrintedRow, { fonts, body, at }: Setting, { indent, end, keep }: RowStyle): void {
	const label = row.label ? [{ text: `${row.label}:`, colour: MUTED }] : undefined;
	const room = end ?? indent - 6;
	const long = !!label && fonts.measure(label[0]!.text, body.size, body) > room + 0.5;
	// A label that is too long for its column gets a line of its own.
	if (long) flow.text('P', label, body, { keep: true });
	row.value.forEach((text, i) => {
		if (i) flow.space(at(1, 0));
		const last = i === row.value.length - 1;
		flow.text('P', [{ text, href: i ? undefined : row.href }], body, {
			indent, keep: last ? keep : i === 0, ...(i || long ? {} : { marker: label, markerEnd: end })
		});
	});
}

type SetHeading = (flow: Flow, heading: string) => void;

function setGroups(flow: Flow, biodata: PrintedBiodata, s: Setting, heading: SetHeading, style: RowStyle, ruled = false): void {
	const { at, look, sizes } = s;
	biodata.groups.forEach((group, g) => {
		if (g) flow.space(sizes.group);
		if (group.heading) heading(flow, group.heading);
		const last = group.rows.length - 1;
		group.rows.forEach((row, i) => {
			const line = ruled && i < last;
			// No page starts or ends with a single row of a longer group.
			const together = i < last && (!i || i === last - 1);
			flow.space(i ? sizes.row : 0);
			setRow(flow, row, s, { ...style, keep: line || together });
			if (!line) return;
			flow.space(at(2.6, 1));
			flow.rule(tint(look.colour, 0.22), 0.5, { keep: together });
			flow.space(at(3, 1.2));
		});
	});
}

const whole = (flow: Flow): Placed[] => paginate(flow.strips, () => Infinity)[0] ?? [];

/** The header and the groups, one below the other on as many pages as they need. */
function assemble(s: Setting, header: (page: SetPage) => number, groups: (flow: Flow) => void): SetPage[] {
	const { look, id, sizes: frame } = s;
	const blank = (first: boolean): SetPage => {
		const art = borderArt(look.design, look.width, look.height, look.colour, first);
		return { width: look.width, height: look.height, groups: art.length ? [{ role: 'Artifact', id: id(), marks: art }] : [] };
	};
	const first = blank(true);
	const top = header(first);
	const flow = s.flow(look.width - 2 * frame.side);
	groups(flow);
	const columns = paginate(flow.strips, (page) => look.height - frame.bottom - (page ? frame.next : top));
	const pages = [first, ...columns.slice(1).map(() => blank(false))];
	columns.forEach((column, i) => place(pages[i]!, column, frame.side, i ? frame.next : top));
	if (pages.length > 1) pages.forEach((page, i) => {
		const text = `${i + 1} / ${pages.length}`;
		const width = s.fonts.measure(text, 8, s.body);
		page.groups.push({ role: 'Artifact', id: id(), marks: [{ kind: 'text', text, x: (look.width - width) / 2, y: look.height - frame.bottom + 12, width, size: 8, colour: MUTED, family: s.body.family }] });
	});
	return pages;
}

const photo = (page: SetPage, id: () => number, x: number, y: number, height: number, radius: number, frame?: Mark[]) => {
	if (frame) page.groups.push({ role: 'Artifact', id: id(), marks: frame });
	page.groups.push({ role: 'Figure', id: id(), marks: [{ kind: 'photo', x, y, width: height * RATIO, height, radius }] });
};

/** A thin line around a photo, a little away from it. */
const around = (x: number, y: number, height: number, colour: string, gap = 3.5): Mark[] => {
	const [l, t, r, b] = [x - gap, y - gap, x + height * RATIO + gap, y + height + gap];
	return [{ kind: 'path', path: [['M', l, t], ['L', r, t], ['L', r, b], ['L', l, b], ['Z']], stroke: colour, width: 0.8 }];
};

/** Opening words, the title and the name, one below the other. */
function setTitles(flow: Flow, biodata: PrintedBiodata, { title, look, at, sizes }: Setting, align: 'left' | 'center', part: 'opening' | 'rest' | 'all' = 'all'): void {
	if (part !== 'rest' && biodata.opening) flow.text('P', [{ text: biodata.opening }], { ...title, size: sizes.opening, colour: look.colour, bold: false }, { align });
	if (part === 'opening') return;
	flow.space(at(6, 3));
	// Without a name, the title is the page's main heading.
	if (biodata.heading) flow.text(biodata.name ? 'P' : 'H1', [{ text: biodata.heading }], { ...title, size: biodata.name ? at(13.5, 12) : at(24, 20), colour: biodata.name ? SOFT : look.colour, bold: !biodata.name }, { align });
	flow.space(at(2, 0));
	if (biodata.name) flow.text('H1', [{ text: biodata.name }], { ...title, size: sizes.name, colour: look.colour, bold: true, lead: 1.2 }, { align });
}

const leaves = (biodata: PrintedBiodata, s: Setting): SetPage[] => {
	const { look, at, title, id, sizes: frame } = s;
	const width = look.width - 2 * frame.side;
	const tall = frame.photo;
	return assemble(s, (page) => {
		const flow = s.flow(width);
		setTitles(flow, biodata, s, 'center');
		place(page, whole(flow), frame.side, frame.top);
		let top = frame.top;
		if (flow.height) {
			top += flow.height + at(11, 8);
			page.groups.push({ role: 'Artifact', id: id(), marks: flourish(look.width / 2, top, 20, look.colour) });
			top += at(17, 11);
		}
		if (look.photo) {
			const x = look.width - frame.side - tall * RATIO - 4;
			photo(page, id, x, top + 4, tall, 2, around(x, top + 4, tall, tint(look.colour, 0.6)));
		}
		return top;
	}, (flow) => {
		// The first rows stand beside the photo.
		if (look.photo) flow.beside(tall + 12, tall * RATIO + 26);
		setGroups(flow, biodata, s, (f, text) => {
			f.text('H2', [{ text }], { ...title, size: s.sizes.heading, colour: look.colour, bold: true, lead: 1.25 }, { keep: true });
			f.space(at(3, 1.5));
			f.rule(tint(look.colour, 0.4), 0.7, { keep: true });
			f.space(at(6, 3.2));
		}, rowStyle(biodata, look.design, s.fonts, s.body.size, width));
	});
};

/** The words, the photo and the name under the arch, from the top of the first. */
function archHeader(biodata: PrintedBiodata, s: Setting) {
	const { look, at, sizes: frame } = s;
	const width = look.width - 2 * frame.side;
	const words = s.flow(width);
	setTitles(words, biodata, s, 'center', 'opening');
	const photo = words.height && words.height + at(9, 6);
	const under = photo + (look.photo ? frame.photo + at(9, 6) : 0);
	const titles = s.flow(width);
	setTitles(titles, biodata, s, 'center', 'rest');
	const lines = [...whole(words), ...whole(titles).map(({ strip, y }) => ({ strip, y: y + under }))];
	return { lines, photo, height: under + (titles.height ? titles.height + at(12, 7) : 0) };
}

const archGroups = (biodata: PrintedBiodata, s: Setting) => (flow: Flow) => {
	const { look, at, title, sizes: frame } = s;
	setGroups(flow, biodata, s, (f, text) => {
		const type: Type = { ...title, size: frame.heading, colour: look.colour, bold: true, lead: 1.3 };
		const wide = Math.min(f.width * 0.8, s.fonts.measure(text, type.size, type));
		f.text('H2', [{ text }], type, {
			keep: true, align: 'center',
			behind: (w, h) => [...flourish((w - wide) / 2 - 24, h / 2, 13, look.colour), ...flourish((w + wide) / 2 + 24, h / 2, 13, look.colour)]
		});
		f.space(at(5, 2.6));
	}, rowStyle(biodata, look.design, s.fonts, s.body.size, flow.width));
};

/** Where the text starts under the arch: lower when a line is longer than there's room for near the point. */
function topUnderArch(biodata: PrintedBiodata, s: Setting): number {
	const { look, sizes: { side, top: usual } } = s;
	const width = look.width - 2 * side;
	const { lines, height } = archHeader(biodata, s);
	const groups = s.flow(width);
	archGroups(biodata, s)(groups);
	const all = [...lines, ...whole(groups).map(({ strip, y }) => ({ strip, y: y + height }))].flatMap(({ strip, y }) =>
		strip.marks.map((mark) => {
			const across = mark.kind === 'path' ? mark.path.flatMap(([, ...at]) => (at as number[]).filter((_, i) => i % 2 === 0)) : [mark.x, mark.x + mark.width];
			return { y, room: side + Math.min(...across, ...across.map((x) => width - x)) };
		})
	);
	let top = usual;
	// At its foot the arch leaves the whole width.
	while (top < ARCH.spring && all.some(({ y, room }) => room < archSide(look.width, top + y))) top++;
	return top;
}
export const archTop = (biodata: PrintedBiodata, look: BiodataLook, fonts: Measure, tight: number) => topUnderArch(biodata, settingOf(look, fonts, tight));

const arch = (biodata: PrintedBiodata, s: Setting): SetPage[] => {
	const { look, id, sizes: frame } = s;
	return assemble(s, (page) => {
		const { lines, photo: down, height } = archHeader(biodata, s);
		const top = topUnderArch(biodata, s);
		const y = top + down;
		place(page, lines.filter((line) => line.y < down), frame.side, top);
		if (look.photo) {
			const tall = frame.photo;
			const x = (look.width - tall * RATIO) / 2;
			photo(page, id, x, y, tall, 2, around(x, y, tall, tint(look.colour, 0.6)));
		}
		place(page, lines.filter((line) => line.y >= down), frame.side, top);
		return top + height;
	}, archGroups(biodata, s));
};

/** Name and photo beside each other at the top, for the designs that aren't centred. */
function sideBySide(biodata: PrintedBiodata, s: Setting, page: SetPage): number {
	const { look, at, id, sizes: frame } = s;
	const width = look.width - 2 * frame.side;
	const tall = frame.photo;
	const flow = s.flow(look.photo ? width - tall * RATIO - 24 : width);
	setTitles(flow, biodata, s, 'left');
	const room = Math.max(flow.height, look.photo ? tall : 0);
	place(page, whole(flow), frame.side, frame.top + (room - flow.height) / 2);
	if (look.photo) photo(page, id, look.width - frame.side - tall * RATIO, frame.top, tall, 3);
	return frame.top + (room ? room + at(16, 9) : 0);
}

const weave = (biodata: PrintedBiodata, s: Setting): SetPage[] => {
	const { look, at, body, sizes } = s;
	const width = look.width - 2 * sizes.side;
	return assemble(s, (page) => sideBySide(biodata, s, page), (flow) => {
		setGroups(flow, biodata, s, (f, text) => {
			const type: Type = { ...body, size: sizes.heading, colour: look.colour, bold: true, lead: 1.3 };
			const pad = at(4, 2.6);
			f.add({ height: pad, marks: [], keep: true });
			f.text('H2', [{ text }], type, {
				keep: true, indent: 10,
				behind: (w, h) => [
					{ kind: 'path', path: [['M', 0, -pad], ['L', w, -pad], ['L', w, h + pad], ['L', 0, h + pad], ['Z']], fill: tint(look.colour, 0.1) },
					{ kind: 'path', path: [['M', 0, -pad], ['L', 3, -pad], ['L', 3, h + pad], ['L', 0, h + pad], ['Z']], fill: look.colour }
				]
			});
			f.space(pad + at(5.5, 3));
		}, rowStyle(biodata, look.design, s.fonts, body.size, width), true);
	});
};

const plain = (biodata: PrintedBiodata, s: Setting): SetPage[] => {
	const { look, at, title, sizes } = s;
	const width = look.width - 2 * sizes.side;
	return assemble(s, (page) => sideBySide(biodata, s, page), (flow) => {
		setGroups(flow, biodata, s, (f, text) => {
			f.text('H2', [{ text }], { ...title, size: s.sizes.heading, colour: look.colour, bold: true, lead: 1.25 }, { keep: true });
			f.space(at(2, 1));
			f.rule(tint(look.colour, 0.45), 0.8, { keep: true });
			f.space(at(6, 3.2));
		}, rowStyle(biodata, look.design, s.fonts, s.body.size, width));
	});
};

const DESIGNS = { leaves, arch, weave, plain };

/** The pages at one tightness, from 0 (as designed) to 1. */
export const biodataPages = (biodata: PrintedBiodata, look: BiodataLook, fonts: Measure, tight = 0): SetPage[] =>
	DESIGNS[look.design](biodata, settingOf(look, fonts, tight));

export const layoutBiodata = (biodata: PrintedBiodata, look: BiodataLook, fonts: Measure, onePage: boolean): Layout =>
	layOut((tight) => biodataPages(biodata, look, fonts, tight), onePage);
