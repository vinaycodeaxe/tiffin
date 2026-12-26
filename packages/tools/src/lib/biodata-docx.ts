/** A biodata as a Word file, in the same design as its pages. */
import type { IParagraphOptions, IRunOptions, Paragraph, Table } from 'docx';
import type { PrintedBiodata, PrintedRow } from './biodata';
import { borderArt } from './biodata-art';
import { archTop, biodataSizes, MUTED, RATIO, rowStyle, type BiodataLook } from './biodata-pages';
import {
	halves, loadDocx, pageArt, pageNumbers, photoRun, sideBySide, singleLines, twips, wordColour, wordFile, wordFont, wordRuns, wordTab, type PaintPng, type WordPhoto
} from './document-docx';
import { SOFT, tint } from './document-text';
import type { Measure } from './typeset';

export interface BiodataWord {
	look: BiodataLook;
	/** As in the laid out pages: 0 as designed, 1 as tight as stays readable. */
	tight: number;
	/** How many pages it took there. */
	pages: number;
	title: string;
	language: string;
	photo?: WordPhoto;
}

export async function biodataDocx(biodata: PrintedBiodata, o: BiodataWord, fonts: Measure, paint: PaintPng): Promise<Blob> {
	const d = await loadDocx();
	const { look, tight, photo } = o;
	const { design, colour } = look;
	const sizes = biodataSizes(design, tight, look.tall);
	const width = look.width - 2 * sizes.side;
	const accent = wordColour(colour);
	const serif = wordFont('cambria');
	const centred = design === 'leaves' || design === 'arch';
	const alignment = centred ? d.AlignmentType.CENTER : undefined;
	const { indent, end } = rowStyle(biodata, design, fonts, sizes.body, width);
	const line = (hex: string, size: number, space: number) => ({ style: d.BorderStyle.SINGLE, size, color: wordColour(hex), space });
	const plain = (text: string, run: IRunOptions, more: Partial<IParagraphOptions> = {}) => new d.Paragraph({ alignment, ...more, children: wordRuns(d, [{ text }], run) });

	const opening = biodata.opening ? [plain(biodata.opening, { font: serif, size: halves(sizes.opening), color: accent })] : [];
	const titles = [
		...(biodata.heading
			? [biodata.name
				? plain(biodata.heading, { font: serif, size: halves(sizes.opening), color: wordColour(SOFT) }, { spacing: { before: twips(5), after: twips(1) } })
				: plain(biodata.heading, {}, { heading: d.HeadingLevel.TITLE })]
			: []),
		...(biodata.name ? [plain(biodata.name, {}, { heading: d.HeadingLevel.TITLE })] : [])
	];
	const picture = (floating?: { left: number; top: number; gap: number }) => photoRun(d, photo!.jpeg, sizes.photo * RATIO, sizes.photo, photo!.alt, floating);

	const row = (r: PrintedRow, i: number, last: boolean): Paragraph =>
		new d.Paragraph({
			// Lines after the first start where the values do.
			indent: { left: twips(indent), hanging: twips(indent) },
			tabStops: [...(end === undefined ? [] : [{ type: d.TabStopType.RIGHT, position: twips(end) }]), { type: d.TabStopType.LEFT, position: twips(indent) }],
			spacing: { before: twips(i ? sizes.row : 0), after: design === 'weave' ? twips(sizes.row) : 0 },
			keepNext: !i && !last,
			border: design === 'weave' ? { between: line(tint(colour, 0.22), 4, 1) } : undefined,
			children: [
				...(end === undefined ? [] : [wordTab(d)]),
				...wordRuns(d, [{ text: r.label && `${r.label}:`, colour: MUTED }]),
				wordTab(d),
				...r.value.flatMap((text, k) => [...(k ? [new d.TextRun({ text: '', break: 1 })] : []), ...wordRuns(d, [{ text, href: k ? undefined : r.href }])])
			]
		});

	const children: (Paragraph | Table)[] = [];
	const beside = photo && !centred;
	if (beside) {
		// The photo stays at the right of the name, however long that is.
		const across = sizes.photo * RATIO;
		children.push(sideBySide(d, [...opening, ...titles], [new d.Paragraph({ children: [picture()] })], [width - across, across], 20, 'center'));
	} else {
		children.push(...opening);
		if (photo && design === 'arch') children.push(new d.Paragraph({ alignment, spacing: { before: twips(opening.length ? 6 : 0), after: twips(4) }, children: [picture()] }));
		children.push(...titles);
	}
	if (photo && design === 'leaves' && !biodata.groups.length) children.push(new d.Paragraph({ children: [picture({ left: width - sizes.photo * RATIO, top: 4, gap: 20 })] }));
	const top = children.length > 0;
	biodata.groups.forEach((group, g) => {
		// The photo floats at the right of the first rows.
		const floating = !g && photo && design === 'leaves' ? [picture({ left: width - sizes.photo * RATIO, top: 4, gap: 20 })] : [];
		if (group.heading || floating.length)
			children.push(new d.Paragraph({
				heading: d.HeadingLevel.HEADING_1, spacing: { before: twips(g || top ? sizes.group : 0), after: twips(sizes.row + 2) },
				children: [...floating, ...wordRuns(d, [{ text: group.heading }])]
			}));
		group.rows.forEach((r, i) => children.push(row(r, i, i === group.rows.length - 1)));
	});
	if (!children.length) children.push(new d.Paragraph({ children: [] }));

	const art = async (first: boolean) => {
		const marks = borderArt(design, look.width, look.height, colour, first);
		return marks.length ? pageArt(d, marks, look.width, look.height, paint) : undefined;
	};
	const [front, rest] = design === 'arch' ? await Promise.all([art(true), art(false)]) : [undefined, await art(true)];
	// Under the arch the text starts lower than on the other pages.
	if (front) children.unshift(new d.Paragraph({ spacing: { before: 0, after: 0, line: twips(archTop(biodata, look, fonts, tight) - sizes.next), lineRule: d.LineRuleType.EXACT }, children: [] }));
	return wordFile(d, {
		title: o.title, author: biodata.name || 'Tiffin', language: o.language, width: look.width, height: look.height,
		margins: { left: sizes.side, right: sizes.side, top: sizes.next, bottom: sizes.bottom }, number: 12,
		family: 'calibri', body: sizes.body, lead: sizes.lead, indent: sizes.body,
		styles: {
			title: { run: { size: halves(biodata.name ? sizes.name : sizes.name - 2), bold: true, color: accent, font: serif }, paragraph: { spacing: { ...singleLines(d), after: twips(3) }, alignment } },
			heading1: {
				run: { size: halves(sizes.heading), bold: true, color: accent, font: design === 'weave' ? undefined : serif },
				paragraph: {
					spacing: singleLines(d), alignment: design === 'arch' ? d.AlignmentType.CENTER : undefined,
					...(design === 'weave'
						? { shading: { type: d.ShadingType.CLEAR, color: 'auto', fill: wordColour(tint(colour, 0.1)) }, border: { left: line(colour, 24, 4) }, indent: { left: twips(7) } }
						: design === 'arch' ? {} : { border: { bottom: line(tint(colour, 0.42), 6, 2) } })
				}
			},
			heading2: { run: { bold: true }, paragraph: {} }
		},
		firstDiffers: !!front,
		section: {
			headers: front || rest ? { ...(front ? { first: new d.Header({ children: [front] }) } : {}), ...(rest ? { default: new d.Header({ children: [rest] }) } : {}) } : undefined,
			footers: o.pages > 1 ? { default: pageNumbers(d, 8, MUTED, d.AlignmentType.CENTER), ...(front ? { first: pageNumbers(d, 8, MUTED, d.AlignmentType.CENTER) } : {}) } : undefined,
			children
		},
		texts: [biodata.opening, biodata.name, ...biodata.groups.flatMap((g) => [g.heading, ...g.rows.flatMap((r) => [r.label, ...r.value])])]
	});
}
