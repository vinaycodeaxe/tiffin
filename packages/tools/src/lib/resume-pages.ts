/** The resume designs: from its text to pages (typeset.ts). */
import { INK, linked, SOFT, tint, type Point, type Prose } from './document-text';
import type { Face } from './document-pdf';
import type { PrintedEntry, PrintedResume, PrintedSection, ResumeDesign, SectionKind } from './resume';
import { between, Flow, ids, layOut, paginate, place, type Layout, type Mark, type Measure, type Placed, type SetPage, type Span, type Type } from './typeset';

export interface ResumeLook {
	design: ResumeDesign;
	/** #rrggbb */
	colour: string;
	width: number;
	height: number;
	/** The heading over phone, email and links where they're a list. */
	contact: string;
	photo: boolean;
	/** The text is mostly in an Indian script, whose letters look larger at the same size. */
	tall?: boolean;
}

/** What each design is set in. */
export const RESUME_FACE: Record<ResumeDesign, Face> = { plain: { family: 'calibri' }, classic: { family: 'cambria', italic: true }, columns: { family: 'calibri' } };

export const RESUME_PHOTO = { width: 78, height: 78 / (630 / 810) };
const PHOTO = RESUME_PHOTO;
export const MUTED = '#5d6570';

/** The measurements that the Word file shares with the pages. */
export interface ResumeSizes {
	body: number;
	lead: number;
	/** Margins. The design in two columns has its narrow one inside the left margin. */
	left: number;
	right: number;
	top: number;
	bottom: number;
	name: number;
	headline: number;
	contact: number;
	heading: number;
	/** Space over a heading, over an entry, over its text and between its points. */
	section: number;
	entry: number;
	text: number;
	point: number;
}

/** At a tightness from 0 (as designed) to 1, where the text is as small as stays easy to read. */
export function resumeSizes(design: ResumeDesign, tight = 0, tall = false): ResumeSizes {
	const at = (loose: number, close: number) => between(loose, close, tight);
	const [loose, close] = { plain: [10.6, 9.2], classic: [10.3, 9], columns: [10, 9] }[design] as [number, number];
	const body = at(tall ? loose - 0.4 : loose, close);
	const shared = { body, lead: at(1.34, 1.2), section: at(15, 8), entry: at(9, 4.5), text: at(3, 1.2), point: at(2.2, 0.8) };
	const side = design === 'classic' ? at(62, 48) : at(56, 44);
	if (design === 'columns')
		return { ...shared, left: at(28, 24), right: at(38, 32), top: at(46, 36), bottom: at(44, 36), name: at(26, 21), headline: at(13, 11.2), contact: body - 0.4, heading: at(12.4, 10.8) };
	return {
		...shared, left: side, right: side, top: at(50, 38), bottom: at(50, 38),
		...(design === 'classic'
			? { name: at(26, 21), headline: at(12.5, 11), contact: body - 0.4, heading: at(12.4, 10.8) }
			: { name: at(25, 20), headline: at(13, 11.2), contact: body - 0.5, heading: at(12.6, 10.8) })
	};
}

/** The narrow column of the design with two: where its text and the wide column are. */
export function resumeColumns(width: number, tight = 0) {
	const at = (loose: number, close: number) => between(loose, close, tight);
	const { left, right } = resumeSizes('columns', tight);
	const narrow = width * 0.27;
	const end = left + narrow + at(18, 14);
	const wide = end + at(24, 20);
	return { left, narrow, end, wide, width: width - wide - right };
}

/** Every measurement of a design at one tightness. */
interface Setting {
	flow: (width: number) => Flow;
	fonts: Measure;
	look: ResumeLook;
	sizes: ResumeSizes;
	body: Type;
	at: (loose: number, tight: number) => number;
}

/** Where the text of a list starts: after its bullets, or after the widest number. */
export const pointIndent = (items: Point[], fonts: Measure, type: Type): number =>
	Math.max(type.size * 1.05, ...items.map(({ number }) => (number ? fonts.measure(number, type.size, type) + type.size * 0.4 : 0)));

/** Paragraphs and lists. */
function setProse(flow: Flow, prose: Prose[], { body, fonts, sizes }: Setting, gap: number): void {
	for (const part of prose) {
		if (part.kind === 'text') {
			flow.space(gap);
			flow.text('P', linked(part.text), body);
			continue;
		}
		const last = part.items.length - 1;
		const indent = pointIndent(part.items, fonts, body);
		flow.list();
		part.items.forEach(({ text, number }, i) => {
			flow.space(i ? sizes.point : gap);
			// No page starts or ends with a single point of a longer list.
			flow.text('LI', linked(text), body, { indent, marker: [number ? { text: number } : { text: '•', colour: SOFT }], keep: i < last && (!i || i === last - 1) });
		});
	}
}

const MARK = '#8b929c';

/** Skills and languages in a full column: a line for each named group, and a row of languages. */
function setItems(flow: Flow, section: PrintedSection, { body, at }: Setting): void {
	for (const group of section.items) {
		flow.space(at(3, 1.5));
		if (section.kind === 'languages') flow.row(group.items.map((text) => ({ text })), body, { text: '·', colour: MARK });
		else flow.text('P', [...(group.label ? [{ text: `${group.label}: `, bold: true }] : []), { text: group.items.join(', ') }], body);
	}
}

/** What comes after the main name of an entry: who with, where, and its web address. */
function beside(parts: (Span | undefined)[]): Span[] {
	const shown = parts.filter((part): part is Span => !!part?.text);
	return shown.flatMap((part, i) => (i ? [{ text: ', ' }, part] : [part]));
}

const linkSpan = (entry: PrintedEntry): Span | undefined => entry.link && { text: entry.link.text, href: entry.link.href };

type SetEntry = (flow: Flow, entry: PrintedEntry, kind: SectionKind, setting: Setting) => void;

/** The job or degree first, and the employer or school below it. */
const titleFirst: SetEntry = (flow, entry, _, setting) => {
	const { body, sizes } = setting;
	const [first, ...rest] = [entry.title, entry.org, entry.place].filter(Boolean);
	const link = linkSpan(entry);
	const second = beside([...(entry.title ? [entry.org, entry.place] : rest).map((text) => ({ text: text ?? '' })), link]);
	const more = entry.body.length > 0;
	if (first || entry.dates)
		flow.text('H3', [{ text: first ?? '' }], { ...body, size: body.size + 0.5, bold: true }, {
			keep: second.length > 0 || more,
			right: entry.dates ? [{ text: entry.dates, bold: false, size: body.size - 0.5, colour: MUTED }] : undefined
		});
	if (second.length) flow.text('P', second, { ...body, colour: SOFT }, { keep: more });
	setProse(flow, entry.body, setting, sizes.text);
};

/** The employer or school first with its place, and the job or degree in italics below. */
const orgFirst: SetEntry = (flow, entry, kind, setting) => {
	const { body, sizes } = setting;
	// A project or a certificate is known by its own name.
	const own = kind === 'projects' || kind === 'certificates';
	const [lead, under] = (own && entry.title) || !entry.org ? [entry.title, entry.org] : [entry.org, entry.title];
	const more = entry.body.length > 0;
	const heading: Span[] = [{ text: lead, bold: true }, ...(entry.place ? [{ text: lead ? `, ${entry.place}` : entry.place }] : [])];
	const second = beside([{ text: under, italic: true }, linkSpan(entry)]);
	if (lead || entry.place || entry.dates)
		flow.text('H3', heading, { ...body, size: body.size + 0.3 }, {
			keep: second.length > 0 || more,
			right: entry.dates ? [{ text: entry.dates, italic: true, size: body.size }] : undefined
		});
	if (second.length) flow.text('P', second, body, { keep: more });
	setProse(flow, entry.body, setting, sizes.text);
};

/** For a narrow column: everything on lines of its own. */
const stacked: SetEntry = (flow, entry, _, setting) => {
	const { body, at } = setting;
	const small: Type = { ...body, size: body.size - 0.6, colour: SOFT };
	const more = entry.body.length > 0;
	const lines: [Span[], Type][] = [
		[[{ text: entry.title || entry.org }], { ...body, bold: true }],
		[beside([{ text: entry.title ? entry.org : '' }, { text: entry.place }]), small],
		[[{ text: entry.dates }], small],
		[beside([linkSpan(entry)]), small]
	];
	const shown = lines.filter(([spans]) => spans.some((s) => s.text));
	shown.forEach(([spans, type], i) => flow.text(i ? 'P' : 'H3', spans, type, { keep: i < shown.length - 1 || more }));
	setProse(flow, entry.body, { ...setting, body: { ...body, size: body.size - 0.3 } }, at(2.5, 1));
};

type SetHeading = (flow: Flow, heading: string, setting: Setting) => void;

function setSection(flow: Flow, section: PrintedSection, setting: Setting, heading: SetHeading, entry: SetEntry, items = setItems): void {
	const { at, sizes } = setting;
	flow.space(sizes.section);
	if (section.heading) heading(flow, section.heading, setting);
	setProse(flow, section.prose, setting, at(4, 2));
	section.entries.forEach((each, i) => {
		flow.space(i || section.prose.length ? sizes.entry : 0);
		entry(flow, each, section.kind, setting);
	});
	items(flow, section, setting);
}

/** Page numbers, once there's more than one page. */
function number(pages: SetPage[], name: string, setting: Setting, left: number, right: number, id: () => number): void {
	if (pages.length < 2) return;
	const { fonts, look, body } = setting;
	const type: Type = { ...body, size: 8, colour: MUTED, bold: false, lead: 1.2 };
	pages.forEach((page, i) => {
		const y = look.height - 26;
		const put = (text: string, x: number, width: number): Mark => ({ kind: 'text', text, x, y, width, size: type.size, colour: type.colour, family: type.family });
		const count = `${i + 1} / ${pages.length}`;
		const wide = fonts.measure(count, type.size, type);
		const marks = [put(count, right - wide, wide)];
		const tall = name && fonts.measure(name, type.size, type);
		if (tall && tall < right - left - wide - 20) marks.unshift(put(name, left, tall));
		page.groups.push({ role: 'Artifact', id: id(), marks });
	});
}

const photoMark = (x: number, y: number, scale = 1, radius = 3): Mark => ({ kind: 'photo', x, y, width: PHOTO.width * scale, height: PHOTO.height * scale, radius });

/** A short column that goes on one page, whatever its height. */
const whole = (flow: Flow): Placed[] => paginate(flow.strips, () => Infinity)[0] ?? [];

/** One column from the top of the first page, under its header. */
function oneColumn(resume: PrintedResume, setting: Setting, o: {
	id: () => number; header: (flow: Flow) => void; under: number; heading: SetHeading; entry: SetEntry;
}): SetPage[] {
	const { look, sizes } = setting;
	const { id } = o;
	const { left: side, top } = sizes;
	const width = look.width - 2 * side;
	const bottom = look.height - top;
	const title = setting.flow(look.photo ? width - PHOTO.width - 18 : width);
	o.header(title);
	const tall = Math.max(title.height, look.photo ? PHOTO.height : 0);
	const flow = setting.flow(width);
	for (const section of resume.sections) setSection(flow, section, setting, o.heading, o.entry);
	const start = top + (tall ? tall + o.under : 0);
	const columns = paginate(flow.strips, (page) => bottom - (page ? top : start));
	const pages = Array.from({ length: Math.max(1, columns.length) }, (): SetPage => ({ width: look.width, height: look.height, groups: [] }));
	place(pages[0]!, whole(title), side, top);
	if (look.photo) pages[0]!.groups.push({ role: 'Figure', id: id(), marks: [photoMark(look.width - side - PHOTO.width, top)] });
	columns.forEach((column, i) => place(pages[i]!, column, side, i ? top : start));
	number(pages, resume.name, setting, side, look.width - side, id);
	return pages;
}

const plain = (resume: PrintedResume, setting: Setting, id: () => number): SetPage[] => {
	const { look, at, body, sizes } = setting;
	const { colour } = look;
	return oneColumn(resume, setting, {
		id, under: at(17, 9),
		header: (flow) => {
			if (resume.name) flow.text('H1', [{ text: resume.name }], { ...body, size: sizes.name, lead: 1.15, bold: true });
			flow.space(at(1, 0));
			if (resume.headline) flow.text('P', [{ text: resume.headline }], { ...body, size: sizes.headline, colour });
			flow.space(at(5, 3));
			flow.row(resume.contacts, { ...body, size: sizes.contact, colour: SOFT }, { text: '|', colour: MARK });
		},
		heading: (flow, heading) => {
			flow.text('H2', [{ text: heading }], { ...body, size: sizes.heading, colour, bold: true, lead: 1.2 }, { keep: true });
			flow.space(at(2, 1));
			flow.rule(tint(colour, 0.45), 0.8, { keep: true });
			flow.space(at(6, 3.2));
		},
		entry: titleFirst
	});
};

const classic = (resume: PrintedResume, setting: Setting, id: () => number): SetPage[] => {
	const { look, at, body, sizes } = setting;
	const { colour } = look;
	const align = look.photo ? 'left' : 'center';
	return oneColumn(resume, setting, {
		id, under: at(14, 7.5),
		header: (flow) => {
			if (resume.name) flow.text('H1', [{ text: resume.name }], { ...body, size: sizes.name, lead: 1.15, bold: true, colour }, { align });
			flow.space(at(1, 0));
			if (resume.headline) flow.text('P', [{ text: resume.headline }], { ...body, size: sizes.headline, italic: true, colour: SOFT }, { align });
			flow.space(at(5, 3));
			flow.row(resume.contacts, { ...body, size: sizes.contact }, { text: '·', colour: MARK }, { align });
			if (look.photo) return;
			flow.space(at(9, 6));
			flow.rule(colour, 1.6);
			flow.space(1.6);
			flow.rule(colour, 0.5);
		},
		// The heading stands in the middle of a line across the page.
		heading: (flow, heading) => {
			const type: Type = { ...body, size: sizes.heading, colour, bold: true, lead: 1.25 };
			const wide = Math.min(flow.width * 0.8, setting.fonts.measure(heading, type.size, type));
			flow.text('H2', [{ text: heading }], type, {
				keep: true, align: 'center',
				behind: (width, height) => {
					const y = height / 2 + 0.6;
					const end = (width - wide) / 2 - 10;
					return end < 12 ? [] : [{ kind: 'path', path: [['M', 0, y], ['L', end, y], ['M', width - end, y], ['L', width, y]], stroke: tint(colour, 0.5), width: 0.7 }];
				}
			});
			flow.space(at(5, 2.6));
		},
		entry: orgFirst
	});
};

/** Sections that suit the narrow column. The others go in the wide one, all in the order the person gave them. */
const NARROW: SectionKind[] = ['skills', 'languages', 'certificates'];

const columns = (resume: PrintedResume, setting: Setting, id: () => number, tight: number): SetPage[] => {
	const { look, at, body, sizes } = setting;
	const { colour } = look;
	const { top } = sizes;
	const bottom = look.height - sizes.bottom;
	const column = resumeColumns(look.width, tight);
	const small: Setting = { ...setting, body: { ...body, size: sizes.contact } };

	const heading: SetHeading = (flow, text) => {
		flow.text('H2', [{ text }], { ...body, size: sizes.heading, colour, bold: true, lead: 1.2 }, { keep: true });
		flow.space(at(5, 2.6));
	};
	/** A short mark over each heading in the narrow column, where a line across would only add clutter. */
	const marked: SetHeading = (flow, text, s) => {
		flow.rule(colour, 1.6, { keep: true, width: 18 });
		flow.space(at(5, 3));
		heading(flow, text, s);
	};
	const items = (flow: Flow, section: PrintedSection, s: Setting) => {
		for (const group of section.items) {
			if (group.label) {
				flow.space(at(6, 3.5));
				flow.text('P', [{ text: group.label }], { ...s.body, bold: true }, { keep: true });
				flow.space(at(1, 0));
				flow.text('P', [{ text: group.items.join(', ') }], s.body);
				continue;
			}
			// A few on lines of their own, but not a column full of them.
			if (group.items.length > 12) {
				flow.text('P', [{ text: group.items.join(', ') }], s.body);
				continue;
			}
			flow.list();
			for (const item of group.items) {
				flow.space(at(2.5, 1));
				flow.text('LI', [{ text: item }], s.body);
			}
		}
	};

	const main = setting.flow(column.width);
	if (resume.name) main.text('H1', [{ text: resume.name }], { ...body, size: sizes.name, lead: 1.12, bold: true });
	main.space(at(1, 0));
	if (resume.headline) main.text('P', [{ text: resume.headline }], { ...body, size: sizes.headline, colour });
	const intro = main.strips.length;
	const contacts = setting.flow(column.narrow);
	if (resume.contacts.length) {
		if (look.contact) marked(contacts, look.contact, small);
		for (const c of resume.contacts) {
			contacts.space(at(3, 1.5));
			contacts.text('P', [{ text: c.text, href: c.href }], small.body);
		}
	}
	// Contact details are read right after the name, wherever they stand.
	const first = top + (look.photo ? PHOTO.height * 1.15 + at(18, 12) : 0);
	// A list of them that's longer than the page goes on like any other section.
	const long = contacts.height > bottom - first;
	const under = first + (contacts.height && !long ? contacts.height + at(16, 9) : 0);
	const side = long ? contacts : setting.flow(column.narrow);
	for (const section of resume.sections)
		if (NARROW.includes(section.kind)) setSection(side, section, small, marked, stacked, items);
		else setSection(main, section, setting, heading, titleFirst);

	const mains = paginate(main.strips, () => bottom - top);
	const sides = paginate(side.strips, (page) => bottom - (page ? top : under));
	const count = Math.max(1, mains.length, sides.length);
	const pages = Array.from({ length: count }, (_, i): SetPage => {
		const page: SetPage = { width: look.width, height: look.height, groups: [] };
		page.groups.push({ role: 'Artifact', id: id(), marks: [{ kind: 'path', path: [['M', 0, 0], ['L', column.end, 0], ['L', column.end, look.height], ['L', 0, look.height], ['Z']], fill: tint(colour, 0.09) }] });
		const all = mains[i] ?? [];
		const start = i ? 0 : Math.min(intro, all.length);
		place(page, all.slice(0, start), column.wide, top);
		if (!i) {
			if (look.photo) page.groups.push({ role: 'Figure', id: id(), marks: [photoMark(column.left, top, 1.15, 5)] });
			if (!long) place(page, whole(contacts), column.left, first);
		}
		place(page, all.slice(start), column.wide, top);
		place(page, sides[i] ?? [], column.left, i ? top : under);
		return page;
	});
	number(pages, resume.name, setting, column.wide, look.width - sizes.right, id);
	return pages;
};

const DESIGNS = { plain, classic, columns };

/** The pages at one tightness, from 0 (as designed) to 1. */
export function resumePages(resume: PrintedResume, look: ResumeLook, fonts: Measure, tight = 0): SetPage[] {
	const at = (loose: number, close: number) => between(loose, close, tight);
	const id = ids();
	const sizes = resumeSizes(look.design, tight, look.tall);
	const body: Type = { size: sizes.body, colour: INK, lead: sizes.lead, family: RESUME_FACE[look.design].family };
	return DESIGNS[look.design](resume, { fonts, look, sizes, body, at, flow: (width) => new Flow(fonts, width, id) }, id, tight);
}

export const layoutResume = (resume: PrintedResume, look: ResumeLook, fonts: Measure, onePage: boolean): Layout =>
	layOut((tight) => resumePages(resume, look, fonts, tight), onePage);
