/**
 * Writes PowerPoint presentations (.pptx): slides of text boxes and pictures placed to the point. A PPTX is a ZIP
 * of XML parts that point at each other; PowerPoint offers to "repair" a file when any part, ID or link is out
 * of place, so this writes the few parts every presentation needs, in the order the format lists them.
 * All measures are in points from the slide's top left corner.
 */
import { strToU8, zipSync, type Zippable } from 'fflate';

export const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

export interface SlideImage {
	data: Uint8Array;
	type: 'image/png' | 'image/jpeg';
}

export interface SlideRun {
	text: string;
	/** Points. */
	size: number;
	font: string;
	/** What to use instead when the font is missing: 'serif', 'sans-serif' or 'monospace'. */
	generic?: string;
	/** Font for complex scripts, such as Devanagari or Arabic. */
	complexFont?: string;
	/** '#rrggbb' */
	color: string;
	/** 0–1 */
	opacity?: number;
	bold?: boolean;
	italic?: boolean;
	underline?: boolean;
	/** Raised or lowered by this share of the size, and set smaller. */
	shift?: number;
	/** Extra space between letters. */
	spacing?: number;
	link?: string;
}

export interface SlideParagraph {
	runs: SlideRun[];
	align?: 'left' | 'center' | 'right' | 'justify';
	rtl?: boolean;
	/** Baseline to baseline. */
	lineHeight?: number;
	/** Space above. */
	before?: number;
	/** Where text starts, and where its first line does. */
	indent?: number;
	firstLine?: number;
	bullet?: { char: string; color?: string };
}

export interface SlideText {
	kind: 'text';
	x: number;
	y: number;
	w: number;
	h: number;
	/** Degrees, clockwise about the middle. */
	rotate?: number;
	paragraphs: SlideParagraph[];
	/** Colour behind the text. */
	fill?: string;
	/** The slide's title, for the outline and for screen readers. */
	title?: boolean;
}

export interface SlidePicture {
	kind: 'picture';
	x: number;
	y: number;
	w: number;
	h: number;
	image: SlideImage;
	/** What it shows. Leave it out for decoration. */
	alt?: string;
	/** Stays put until someone unlocks it. */
	locked?: boolean;
}

export interface Slide {
	background?: { color: string } | { image: SlideImage };
	items: (SlideText | SlidePicture)[];
}

export interface Deck {
	width: number;
	height: number;
	title?: string;
	slides: Slide[];
}

const EMU = 12_700;
/** PowerPoint's limits for a slide's sides: 1 to 56 inches. */
const MIN_SIDE = 72;
const MAX_SIDE = 56 * 72;

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006';

/** Text as XML, without the characters XML can't hold (they'd make the part unreadable). */
function xml(text: string): string {
	return text
		// eslint-disable-next-line no-control-regex
		.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

const emu = (points: number) => Math.round(points * EMU);
const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));
const rgb = (color: string) => `<a:srgbClr val="${/^#[0-9a-f]{6}$/i.test(color) ? color.slice(1).toUpperCase() : '000000'}"/>`;

interface Relationship {
	type: string;
	target: string;
	external?: boolean;
}

/** One part's links to others; each gets an ID the part's XML refers to. */
class Links {
	private readonly list: Relationship[] = [];

	add(type: string, target: string, external = false): string {
		const at = this.list.findIndex((r) => r.type === type && r.target === target);
		return `rId${(at < 0 ? this.list.push({ type, target, external }) - 1 : at) + 1}`;
	}

	toString(): string {
		return `${HEAD}<Relationships xmlns="${PKG}/relationships">${this.list
			.map((r, i) => `<Relationship Id="rId${i + 1}" Type="${r.type}" Target="${xml(r.target)}"${r.external ? ' TargetMode="External"' : ''}/>`)
			.join('')}</Relationships>`;
	}
}

/** Pictures by content, so a logo or background on every slide is stored once. */
class Media {
	readonly files: { name: string; data: Uint8Array }[] = [];
	private readonly known = new Map<string, number[]>();

	add(image: SlideImage): string {
		let hash = 2166136261;
		for (const byte of image.data) hash = Math.imul(hash ^ byte, 16777619);
		const key = `${image.type} ${image.data.length} ${hash}`;
		const same = this.known.get(key) ?? [];
		const match = same.find((i) => this.files[i]!.data.every((byte, k) => byte === image.data[k]));
		if (match !== undefined) return this.files[match]!.name;
		const name = `image${this.files.length + 1}.${image.type === 'image/png' ? 'png' : 'jpeg'}`;
		this.known.set(key, [...same, this.files.push({ name, data: image.data }) - 1]);
		return name;
	}
}

function runXml(run: SlideRun, links: Links): string {
	const alpha = run.opacity !== undefined && run.opacity < 1 ? `<a:alpha val="${Math.round(clamp(run.opacity, 0, 1) * 100_000)}"/>` : '';
	const color = alpha ? rgb(run.color).replace('/>', `>${alpha}</a:srgbClr>`) : rgb(run.color);
	const attrs = [
		`sz="${Math.round(clamp(run.size, 1, 4000) * 100)}"`,
		run.bold ? 'b="1"' : 'b="0"',
		run.italic ? 'i="1"' : 'i="0"',
		run.underline ? 'u="sng"' : '',
		run.spacing ? `spc="${Math.round(clamp(run.spacing, -40, 400) * 100)}"` : '',
		run.shift ? `baseline="${Math.round(run.shift * 100_000)}"` : ''
	];
	const font = xml(run.font);
	// Windows' codes for a font's kind: with or without serifs, or every letter equally wide.
	const kind = { serif: 18, 'sans-serif': 34, monospace: 49 }[run.generic ?? ''];
	const typeface = `typeface="${font}"${kind ? ` pitchFamily="${kind}" charset="0"` : ''}`;
	const link =
		run.link && /^(https?:|mailto:)/i.test(run.link)
			? // Keep the text's own colour instead of the theme's link colour.
				`<a:hlinkClick r:id="${links.add(`${REL}/hyperlink`, run.link, true)}"><a:extLst><a:ext uri="{A12FA001-AC4F-418D-AE19-62706E023703}"><ahyp:hlinkClr xmlns:ahyp="http://schemas.microsoft.com/office/drawing/2018/hyperlinkcolor" val="tx"/></a:ext></a:extLst></a:hlinkClick>`
			: '';
	return `<a:r><a:rPr lang="en-US" ${attrs.filter(Boolean).join(' ')} dirty="0"><a:solidFill>${color}</a:solidFill><a:latin ${typeface}/><a:ea typeface="${font}"/><a:cs typeface="${xml(run.complexFont ?? run.font)}"/>${link}</a:rPr><a:t>${xml(run.text)}</a:t></a:r>`;
}

function paragraphXml(p: SlideParagraph, links: Links): string {
	const start = Math.max(0, p.indent ?? 0);
	const attrs = [
		`marL="${clamp(emu(start), 0, 51_206_400)}"`,
		`indent="${clamp(emu(Math.max(0, p.firstLine ?? start) - start), -51_206_400, 51_206_400)}"`,
		`algn="${{ left: 'l', center: 'ctr', right: 'r', justify: 'just' }[p.align ?? 'left']}"`,
		p.rtl ? 'rtl="1"' : ''
	];
	const height = p.lineHeight ? `<a:lnSpc><a:spcPts val="${Math.round(clamp(p.lineHeight, 0, 1584) * 100)}"/></a:lnSpc>` : '';
	const before = `<a:spcBef><a:spcPts val="${Math.round(clamp(p.before ?? 0, 0, 1584) * 100)}"/></a:spcBef>`;
	const bullet = p.bullet
		? `${p.bullet.color ? `<a:buClr>${rgb(p.bullet.color)}</a:buClr>` : ''}<a:buFont typeface="Arial"/><a:buChar char="${xml(p.bullet.char)}"/>`
		: '<a:buNone/>';
	return `<a:p><a:pPr ${attrs.filter(Boolean).join(' ')}>${height}${before}${bullet}</a:pPr>${p.runs.map((r) => runXml(r, links)).join('')}</a:p>`;
}

const frame = (o: { x: number; y: number; w: number; h: number; rotate?: number }) => {
	const turn = Math.round((((o.rotate ?? 0) % 360) + 360) % 360 * 60_000) % 21_600_000;
	return `<a:xfrm${turn ? ` rot="${turn}"` : ''}><a:off x="${emu(o.x)}" y="${emu(o.y)}"/><a:ext cx="${Math.max(1, emu(o.w))}" cy="${Math.max(1, emu(o.h))}"/></a:xfrm>`;
};
const RECT = '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>';

function textXml(item: SlideText, id: number, links: Links): string {
	const [name, kind, holder] = item.title ? [`Title ${id - 1}`, '<p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr>', '<p:nvPr><p:ph type="title"/></p:nvPr>'] : [`TextBox ${id - 1}`, '<p:cNvSpPr txBox="1"/>', '<p:nvPr/>'];
	const paragraphs = item.paragraphs.length ? item.paragraphs.map((p) => paragraphXml(p, links)).join('') : '<a:p/>';
	return (
		`<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/>${kind}${holder}</p:nvSpPr>` +
		`<p:spPr>${frame(item)}${RECT}${item.fill ? `<a:solidFill>${rgb(item.fill)}</a:solidFill>` : '<a:noFill/>'}</p:spPr>` +
		`<p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" rtlCol="0" anchor="t"><a:spAutoFit/></a:bodyPr><a:lstStyle/>${paragraphs}</p:txBody></p:sp>`
	);
}

const blip = (rel: string) => `<a:blip r:embed="${rel}"/>`;

function pictureXml(item: SlidePicture, id: number, rel: string): string {
	const about =
		item.alt === undefined
			? '><a:extLst><a:ext uri="{C183D7F6-B498-43B3-948B-1728B52AA6E4}"><adec:decorative xmlns:adec="http://schemas.microsoft.com/office/drawing/2017/decorative" val="1"/></a:ext></a:extLst></p:cNvPr>'
			: ` descr="${xml(item.alt)}"/>`;
	const locks = item.locked ? 'noGrp="1" noRot="1" noChangeAspect="1" noMove="1" noResize="1" noEditPoints="1" noAdjustHandles="1" noChangeArrowheads="1" noChangeShapeType="1"' : 'noChangeAspect="1"';
	return (
		`<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="${item.locked ? 'Background' : 'Picture'} ${id - 1}"${about}<p:cNvPicPr><a:picLocks ${locks}/></p:cNvPicPr><p:nvPr/></p:nvPicPr>` +
		`<p:blipFill>${blip(rel)}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${frame(item)}${RECT}</p:spPr></p:pic>`
	);
}

const TREE = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';

function slideXml(slide: Slide, links: Links, media: Media): string {
	const picture = (image: SlideImage) => links.add(`${REL}/image`, `../media/${media.add(image)}`);
	const bg = slide.background;
	const background = !bg
		? ''
		: `<p:bg><p:bgPr>${'color' in bg ? `<a:solidFill>${rgb(bg.color)}</a:solidFill>` : `<a:blipFill dpi="0" rotWithShape="1">${blip(picture(bg.image))}<a:srcRect/><a:stretch><a:fillRect/></a:stretch></a:blipFill>`}<a:effectLst/></p:bgPr></p:bg>`;
	const items = slide.items.map((item, i) => (item.kind === 'text' ? textXml(item, i + 2, links) : pictureXml(item, i + 2, picture(item.image))));
	return `${HEAD}<p:sld ${NS}><p:cSld>${background}<p:spTree>${TREE}${items.join('')}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}

/** An empty title: PowerPoint shows it on the layout, and slides take their title's role from it. */
const titleHolder = (place: string, text: string) =>
	`<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr>${place}</p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>${text}</a:t></a:r><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>`;

function masterXml(width: number, height: number): string {
	const place = `${frame({ x: width * 0.07, y: height * 0.05, w: width * 0.86, h: height * 0.19 })}${RECT}`;
	const style = (size: number) =>
		`<a:lvl1pPr marL="0" algn="l" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:defRPr sz="${size}" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl1pPr>`;
	return (
		`${HEAD}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${TREE}${titleHolder(place, 'Click to edit Master title style')}</p:spTree></p:cSld>` +
		'<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>' +
		'<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>' +
		`<p:txStyles><p:titleStyle>${style(4400)}</p:titleStyle><p:bodyStyle>${style(2800)}</p:bodyStyle><p:otherStyle>${style(1800)}</p:otherStyle></p:txStyles></p:sldMaster>`
	);
}

const layoutXml = `${HEAD}<p:sldLayout ${NS} type="titleOnly" preserve="1"><p:cSld name="Title Only"><p:spTree>${TREE}${titleHolder('', 'Click to edit Master title style')}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;

const themeXml = (() => {
	const srgb = (name: string, value: string) => `<a:${name}><a:srgbClr val="${value}"/></a:${name}>`;
	const accents = ['4472C4', 'ED7D31', 'A5A5A5', 'FFC000', '5B9BD5', '70AD47'].map((c, i) => srgb(`accent${i + 1}`, c)).join('');
	const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
	const line = (w: number) => `<a:ln w="${w}" cap="flat" cmpd="sng" algn="ctr">${fill}<a:prstDash val="solid"/><a:miter lim="800000"/></a:ln>`;
	const fonts = '<a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/>';
	return (
		`${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Tiffin"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>${srgb('dk2', '44546A')}${srgb('lt2', 'E7E6E6')}${accents}${srgb('hlink', '0563C1')}${srgb('folHlink', '954F72')}</a:clrScheme>` +
		`<a:fontScheme name="Office"><a:majorFont>${fonts}</a:majorFont><a:minorFont>${fonts}</a:minorFont></a:fontScheme>` +
		`<a:fmtScheme name="Office"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${line(6350)}${line(12700)}${line(19050)}</a:lnStyleLst><a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`
	);
})();

/** How much to scale points by so both sides are within PowerPoint's limits. */
export function slideScale(width: number, height: number): number {
	const grow = MIN_SIDE / Math.min(width, height);
	return Math.min(Math.max(1, grow), MAX_SIDE / Math.max(width, height));
}

/** Slides the shape most pages have, and the pages with another shape. */
export function slideSize(pages: { width: number; height: number }[]): { width: number; height: number; others: number[] } {
	const key = (p: { width: number; height: number }) => `${Math.round(p.width)}×${Math.round(p.height)}`;
	const counts = new Map<string, number>();
	for (const p of pages) counts.set(key(p), (counts.get(key(p)) ?? 0) + 1);
	const most = Math.max(...counts.values());
	const { width, height } = pages.find((p) => counts.get(key(p)) === most)!;
	const scale = slideScale(width, height);
	return { width: width * scale, height: height * scale, others: pages.flatMap((p, i) => (Math.abs((p.width * height) / (p.height * width) - 1) > 0.01 ? [i] : [])) };
}

/** @returns the .pptx file. Slides larger or smaller than PowerPoint allows must be scaled first (slideScale). */
export function writePptx(deck: Deck): Uint8Array {
	const side = (points: number) => clamp(emu(points), emu(MIN_SIDE), emu(MAX_SIDE));
	const media = new Media();
	const files: Record<string, string> = {};
	// Quick Look on Macs and iPhones mixes up background images and pictures in presentations that have both.
	// There, backgrounds are pictures too: at the bottom, and locked in place.
	const mixed = deck.slides.some((s) => s.items.some((i) => i.kind === 'picture'));
	const settled = (slide: Slide): Slide =>
		mixed && slide.background && 'image' in slide.background
			? { items: [{ kind: 'picture', x: 0, y: 0, w: deck.width, h: deck.height, image: slide.background.image, locked: true }, ...slide.items] }
			: slide;
	const presentation = new Links();
	const master = presentation.add(`${REL}/slideMaster`, 'slideMasters/slideMaster1.xml');
	const slides = deck.slides.map((slide, i) => {
		const links = new Links();
		links.add(`${REL}/slideLayout`, '../slideLayouts/slideLayout1.xml');
		files[`ppt/slides/slide${i + 1}.xml`] = slideXml(settled(slide), links, media);
		files[`ppt/slides/_rels/slide${i + 1}.xml.rels`] = String(links);
		return presentation.add(`${REL}/slide`, `slides/slide${i + 1}.xml`);
	});
	presentation.add(`${REL}/theme`, 'theme/theme1.xml');

	const root = new Links();
	root.add(`${REL}/officeDocument`, 'ppt/presentation.xml');
	root.add(`${PKG}/relationships/metadata/core-properties`, 'docProps/core.xml');
	root.add(`${REL}/extended-properties`, 'docProps/app.xml');
	const one = (type: string, target: string) => {
		const links = new Links();
		links.add(`${REL}/${type}`, target);
		return links;
	};
	const layout = one('slideLayout', '../slideLayouts/slideLayout1.xml');
	layout.add(`${REL}/theme`, '../theme/theme1.xml');

	const part = (name: string, type: string) => `<Override PartName="/${name}" ContentType="application/vnd.openxmlformats-${type}+xml"/>`;
	const office = (name: string, type: string) => part(name, `officedocument.${type}`);
	const parts: Record<string, string> = {
		'[Content_Types].xml':
			`${HEAD}<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/>` +
			office('ppt/presentation.xml', 'presentationml.presentation.main') +
			office('ppt/slideMasters/slideMaster1.xml', 'presentationml.slideMaster') +
			office('ppt/slideLayouts/slideLayout1.xml', 'presentationml.slideLayout') +
			deck.slides.map((_, i) => office(`ppt/slides/slide${i + 1}.xml`, 'presentationml.slide')).join('') +
			office('ppt/theme/theme1.xml', 'theme') +
			part('docProps/core.xml', 'package.core-properties') +
			office('docProps/app.xml', 'extended-properties') +
			'</Types>',
		'_rels/.rels': String(root),
		'docProps/app.xml': `${HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Tiffin</Application><Slides>${slides.length}</Slides></Properties>`,
		'docProps/core.xml': `${HEAD}<cp:coreProperties xmlns:cp="${PKG}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xml(deck.title ?? '')}</dc:title></cp:coreProperties>`,
		'ppt/presentation.xml': `${HEAD}<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="${master}"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((id, i) => `<p:sldId id="${256 + i}" r:id="${id}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${side(deck.width)}" cy="${side(deck.height)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
		'ppt/_rels/presentation.xml.rels': String(presentation),
		'ppt/slideMasters/slideMaster1.xml': masterXml(deck.width, deck.height),
		'ppt/slideMasters/_rels/slideMaster1.xml.rels': String(layout),
		'ppt/slideLayouts/slideLayout1.xml': layoutXml,
		'ppt/slideLayouts/_rels/slideLayout1.xml.rels': String(one('slideMaster', '../slideMasters/slideMaster1.xml')),
		'ppt/theme/theme1.xml': themeXml,
		...files
	};
	const zip: Zippable = {};
	for (const [name, text] of Object.entries(parts)) zip[name] = [strToU8(text), { level: 6 }];
	// PNG and JPEG are compressed already.
	for (const { name, data } of media.files) zip[`ppt/media/${name}`] = [data, { level: 0 }];
	return zipSync(zip, { mtime: new Date(1980, 0, 1, 12) });
}
