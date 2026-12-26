/** A resume as a Word file, in the same design as its pages. */
import type { IParagraphOptions, IRunOptions, Paragraph, Table } from 'docx';
import {
	halves, loadDocx, pageArt, pageNumbers, photoRun, sideBySide, singleLines, twips, wordColour, wordFile, wordRow, wordRuns, wordTab, type PaintPng, type WordPhoto
} from './document-docx';
import { INK, linked, SOFT, tint, type Point, type Prose } from './document-text';
import type { PrintedEntry, PrintedResume, PrintedSection, SectionKind } from './resume';
import { MUTED, pointIndent, RESUME_FACE, RESUME_PHOTO, resumeColumns, resumeSizes, type ResumeLook } from './resume-pages';
import type { Measure, PathMark, Span, Type } from './typeset';

export interface ResumeWord {
	look: ResumeLook;
	/** As in the laid out pages: 0 as designed, 1 as tight as stays readable. */
	tight: number;
	/** How many pages it took there. */
	pages: number;
	title: string;
	language: string;
	photo?: WordPhoto;
}

const NARROW: SectionKind[] = ['skills', 'languages', 'certificates'];

export async function resumeDocx(resume: PrintedResume, o: ResumeWord, fonts: Measure, paint: PaintPng): Promise<Blob> {
	const d = await loadDocx();
	const { look, tight, photo } = o;
	const { design, colour } = look;
	const sizes = resumeSizes(design, tight, look.tall);
	const { family } = RESUME_FACE[design];
	const classic = design === 'classic';
	const split = resumeColumns(look.width, tight);
	const wide = design === 'columns' ? split.width : look.width - sizes.left - sizes.right;
	const accent = wordColour(colour);
	const soft = wordColour(SOFT);
	const indent = sizes.body * 1.05;
	const body: Type = { size: sizes.body, colour: INK, lead: sizes.lead, family };
	const centre = classic && !photo ? d.AlignmentType.CENTER : undefined;

	type Extra = Partial<Pick<IParagraphOptions, 'heading' | 'keepNext' | 'alignment' | 'style'>> & { before?: number; after?: number; run?: IRunOptions; right?: Span; at?: number };
	const text = (spans: Span[], { before = 0, after = 0, run, right, at = wide, ...rest }: Extra = {}) =>
		new d.Paragraph({
			...rest,
			spacing: { before: twips(before), after: twips(after) },
			tabStops: right ? [{ type: d.TabStopType.RIGHT, position: twips(at) }] : undefined,
			children: [...wordRuns(d, spans, run), ...(right ? [wordTab(d), ...wordRuns(d, [right], run)] : [])]
		});
	/** A number stays text, as it may mean more than its place in the list. */
	const point = ({ text, number }: Point, at: number, before: number, run?: IRunOptions) =>
		new d.Paragraph({
			...(number ? { indent: { left: twips(at), hanging: twips(at) } } : { numbering: { reference: 'points', level: 0 } }),
			spacing: { before: twips(before) },
			children: [...(number ? [...wordRuns(d, [{ text: number }], run), wordTab(d)] : []), ...wordRuns(d, linked(text), run)]
		});
	const prose = (parts: Prose[], gap: number, run?: IRunOptions): Paragraph[] =>
		parts.flatMap((part) => {
			if (part.kind === 'text') return [text(linked(part.text), { before: gap, run })];
			const at = pointIndent(part.items, fonts, body);
			return part.items.map((item, i) => point(item, at, i ? sizes.point : gap, run));
		});
	const commas = (parts: (Span | undefined)[]): Span[] =>
		parts.filter((part): part is Span => !!part?.text).flatMap((part, i) => (i ? [{ text: ', ' }, part] : [part]));
	const link = (entry: PrintedEntry) => entry.link && { text: entry.link.text, href: entry.link.href };

	const entry = (e: PrintedEntry, kind: SectionKind, before: number): Paragraph[] => {
		const own = kind === 'projects' || kind === 'certificates';
		const orgLeads = classic && !!e.org && !(own && e.title);
		const lead = (orgLeads ? e.org : e.title || e.org) || e.place;
		const beside = classic && e.place && lead !== e.place ? [{ text: `, ${e.place}`, bold: false }] : [];
		const under = classic
			? commas([{ text: orgLeads ? e.title : e.title ? e.org : '', italic: true }, link(e)])
			: commas([{ text: e.title ? e.org : '' }, { text: lead === e.place ? '' : e.place }, link(e)]);
		const dates = e.dates ? { text: e.dates, bold: false, italic: classic, ...(classic ? {} : { size: sizes.body - 0.5, colour: MUTED }) } : undefined;
		return [
			...(lead || dates ? [text([{ text: lead }, ...beside], { heading: d.HeadingLevel.HEADING_2, before, right: dates, keepNext: under.length > 0 || e.body.length > 0 })] : []),
			...(under.length ? [text(under, { keepNext: e.body.length > 0, run: classic ? undefined : { color: soft } })] : []),
			...prose(e.body, sizes.text)
		];
	};

	/** For the narrow column, where dates have no room beside a name. */
	const stacked = (e: PrintedEntry, before: number): Paragraph[] => {
		const small: IRunOptions = { size: halves(sizes.contact - 0.6), color: soft };
		const own: IRunOptions = { size: halves(sizes.contact) };
		const lines = [commas([{ text: e.title ? e.org : '' }, { text: e.place }]), [{ text: e.dates }], commas([link(e)])].filter((spans) => spans.some((s) => s?.text));
		return [
			text([{ text: e.title || e.org }], { heading: d.HeadingLevel.HEADING_2, before, run: own, keepNext: lines.length > 0 }),
			...lines.map((spans) => text(spans, { run: small })),
			...prose(e.body, sizes.text, own)
		];
	};

	const section = (s: PrintedSection, narrow: boolean, first: boolean): Paragraph[] => {
		const out: Paragraph[] = [];
		if (s.heading) out.push(text([{ text: s.heading }], { heading: d.HeadingLevel.HEADING_1, before: first ? 0 : sizes.section, after: narrow ? 3 : sizes.text * 2 }));
		const run: IRunOptions | undefined = narrow ? { size: halves(sizes.contact) } : undefined;
		out.push(...prose(s.prose, 2, run));
		s.entries.forEach((e, i) => {
			const before = i || s.prose.length ? sizes.entry : 0;
			out.push(...(narrow ? stacked(e, before) : entry(e, s.kind, before)));
		});
		for (const group of s.items) {
			if (narrow && group.label) out.push(text([{ text: group.label, bold: true }], { before: 4, run, keepNext: true }), text([{ text: group.items.join(', ') }], { run }));
			else if (narrow && group.items.length <= 12) out.push(...group.items.map((item) => text([{ text: item }], { before: 2, run })));
			else if (s.kind === 'languages') out.push(new d.Paragraph({ spacing: { before: twips(2) }, children: wordRow(d, fonts, group.items.map((item) => ({ text: item })), body, '·', wide) }));
			else out.push(text([...(group.label ? [{ text: `${group.label}: `, bold: true }] : []), { text: group.items.join(', ') }], { before: 2, run }));
		}
		return out;
	};

	const name = resume.name ? [new d.Paragraph({ heading: d.HeadingLevel.TITLE, alignment: centre, children: wordRuns(d, [{ text: resume.name }]) })] : [];
	const headline = resume.headline ? [text([{ text: resume.headline, italic: classic }], { alignment: centre, run: { size: halves(sizes.headline), color: classic ? soft : accent } })] : [];
	const room = photo ? wide - RESUME_PHOTO.width - 14 : wide;
	const contacts = resume.contacts.length
		? [new d.Paragraph({
			spacing: { before: twips(5) }, alignment: centre,
			children: wordRow(d, fonts, resume.contacts, { ...body, size: sizes.contact }, classic ? '·' : '|', room, { size: halves(sizes.contact), ...(classic ? {} : { color: soft }) })
		})]
		: [];
	const picture = (scale = 1) => new d.Paragraph({ children: [photoRun(d, photo!.jpeg, RESUME_PHOTO.width * scale, RESUME_PHOTO.height * scale, photo!.alt)] });

	const children: (Paragraph | Table)[] = [];
	let art: PathMark[] = [];
	if (design === 'columns') {
		const left: Paragraph[] = photo ? [picture(1.15)] : [];
		if (resume.contacts.length) {
			if (look.contact) left.push(text([{ text: look.contact }], { heading: d.HeadingLevel.HEADING_1, before: photo ? 14 : 0, after: 3 }));
			left.push(...resume.contacts.map((c) => text([c], { before: 2, run: { size: halves(sizes.contact) } })));
		}
		const right = [...name, ...headline];
		for (const s of resume.sections) {
			const narrow = NARROW.includes(s.kind);
			(narrow ? left : right).push(...section(s, narrow, !(narrow ? left : right).length));
		}
		children.push(sideBySide(d, left, right, [split.wide - split.left, split.width], split.wide - split.left - split.narrow), new d.Paragraph({ spacing: { line: 20, lineRule: d.LineRuleType.EXACT }, children: [] }));
		art = [{ kind: 'path', path: [['M', 0, 0], ['L', split.end, 0], ['L', split.end, look.height], ['L', 0, look.height], ['Z']], fill: tint(colour, 0.09) }];
	} else {
		const head = [...name, ...headline, ...contacts];
		if (photo) children.push(sideBySide(d, head, [picture()], [wide - RESUME_PHOTO.width, RESUME_PHOTO.width], wide - RESUME_PHOTO.width - room));
		else children.push(...head);
		resume.sections.forEach((s, i) => children.push(...section(s, false, !i && !head.length)));
	}
	if (!children.length) children.push(new d.Paragraph({ children: [] }));

	const line = (hex: string, size: number, space: number) => ({ style: d.BorderStyle.SINGLE, size, color: wordColour(hex), space });
	return wordFile(d, {
		title: o.title, author: resume.name || 'Tiffin', language: o.language, width: look.width, height: look.height,
		margins: { left: sizes.left, right: sizes.right, top: sizes.top, bottom: sizes.bottom }, number: sizes.bottom - 26,
		family, body: sizes.body, lead: sizes.lead, indent,
		styles: {
			title: {
				run: { size: halves(sizes.name), bold: true, color: classic ? accent : undefined },
				paragraph: { spacing: { ...singleLines(d), after: twips(3) }, alignment: centre }
			},
			heading1: {
				run: { size: halves(sizes.heading), bold: true, color: accent },
				paragraph: {
					spacing: singleLines(d), alignment: classic ? d.AlignmentType.CENTER : undefined,
					...(design === 'columns' ? {} : { border: { bottom: line(tint(colour, 0.45), 6, 2) } })
				}
			},
			heading2: { run: { size: halves(sizes.body + (classic ? 0.3 : 0.5)), bold: true }, paragraph: {} }
		},
		section: {
			headers: art.length ? { default: new d.Header({ children: [await pageArt(d, art, look.width, look.height, paint)] }) } : undefined,
			footers: o.pages > 1 ? { default: pageNumbers(d, 8, MUTED, d.AlignmentType.RIGHT, { name: resume.name, left: design === 'columns' ? split.wide - split.left : 0, right: design === 'columns' ? split.wide - split.left + split.width : wide }) } : undefined,
			children
		},
		texts: [resume.name, resume.headline, ...resume.sections.flatMap((s) => [s.heading, ...s.prose.map((p) => (p.kind === 'text' ? p.text : p.items.map((item) => item.text).join(' '))), ...s.entries.map((e) => `${e.title} ${e.org}`)])]
	});
}
