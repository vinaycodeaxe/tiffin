/**
 * Recolours PDF pages for printing by changing the colours the page asks for, not by painting over it: text
 * stays text, and a greyscale page holds nothing but grey. Photos can be left alone.
 */
import { PDFArray, PDFBool, PDFDict, PDFHexString, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream, PDFString, type PDFContext, type PDFDocument, type PDFObject, type PDFPage } from '@cantoo/pdf-lib';
import { zlibSync } from 'fflate';
import { fromLinear, toLinear } from './color';
import { decodeStream, filtersOf, joinBytes, joinContents, parseObject, pdfNumber, readContent, type ContentOp } from './pdf-content';
import { around, areaOf, covers, ENDS_PATH, EVERYWHERE, FILLS, heightOf, holds, IDENTITY, matrixIn, meets, multiply, Pen, SHOWS_TEXT, UNIT, widthOf, within, type Box, type Matrix } from './pdf-drawing';
import { visiblePage } from './pdf-edit';
import { numbersIn, pdfFunction, type PdfFunction } from './pdf-functions';
import { enhance } from './scan';

const n = PDFName.of;

// ── Colours ────────────────────────────────────────────────────────────────

/** sRGB, 0 to 1. */
export type Rgb = [number, number, number];

const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const luminance = ([r, g, b]: Rgb) => 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);

/** A colour as light as `base` becomes white, and everything keeps its contrast (WCAG's ratio) with it. */
const swapped = (from: number, base: number) => clamp(((base + 0.05) * 1.05) / (from + 0.05) - 0.05);

/**
 * Light becomes dark and dark becomes light with the hue kept. `base` is the page's background: it turns white
 * instead of light grey, which would cover the whole sheet in dots. Plain inversion doesn't keep contrast:
 * yellow text on navy would turn into pale yellow on white.
 */
export function swapLight(rgb: Rgb, base = 0): Rgb {
	const linear = rgb.map((v) => toLinear(clamp(v)));
	const from = 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
	const to = swapped(from, base);
	const mapped = to <= from ? linear.map((v) => (v * to) / from) : linear.map((v) => v + ((1 - v) * (to - from)) / (1 - from));
	return mapped.map((v) => clamp(fromLinear(v))) as Rgb;
}

export const toGrey = (rgb: Rgb): number => clamp(fromLinear(luminance(rgb.map((v) => clamp(v)) as Rgb)));

/** Roughly how light a colour looks, 0 to 1. */
const lightness = (rgb: Rgb) => Math.cbrt(luminance(rgb));

const limitsOf = ({ size, limits }: Space) => limits ?? Array.from({ length: size }, () => [0, 1]).flat();

/** What cyan, magenta and yellow and their overprints look like on coated paper. */
const INKS: Rgb[] = [
	[1, 1, 1], [0, 0.682, 0.937], [0.925, 0, 0.549], [0.18, 0.192, 0.573],
	[1, 0.949, 0], [0, 0.651, 0.318], [0.929, 0.11, 0.141], [0.21, 0.2, 0.21]
];

function cmykToRgb([c = 0, m = 0, y = 0, k = 0]: number[]): Rgb {
	const out: Rgb = [0, 0, 0];
	for (const [i, ink] of INKS.entries()) {
		const weight = (i & 1 ? c : 1 - c) * (i & 2 ? m : 1 - m) * (i & 4 ? y : 1 - y) * (1 - k);
		for (let channel = 0; channel < 3; channel++) out[channel]! += ink[channel]! * weight;
	}
	return out;
}

interface Space {
	size: number;
	initial: number[];
	toRgb: (values: number[]) => Rgb;
	/** Lowest and highest value of each component, when that isn't 0 and 1. */
	limits?: number[];
	palette?: Rgb[];
	pattern?: { under?: Space };
	/** Separation /None: paints nothing. */
	none?: boolean;
}

const GREY: Space = { size: 1, initial: [0], toRgb: ([v = 0]) => [v, v, v] };
const RGB: Space = { size: 3, initial: [0, 0, 0], toRgb: ([r = 0, g = 0, b = 0]) => [r, g, b] };
const CMYK: Space = { size: 4, initial: [0, 0, 0, 1], toRgb: cmykToRgb };
const BY_SIZE: Record<number, Space> = { 1: GREY, 3: RGB, 4: CMYK };
const DEVICE: Record<string, Space> = {
	DeviceGray: GREY, CalGray: GREY, G: GREY, DeviceRGB: RGB, CalRGB: RGB, RGB, DeviceCMYK: CMYK, CMYK,
	Pattern: { size: 0, initial: [], toRgb: () => [0, 0, 0], pattern: {} }
};

function labSpace(range: number[]): Space {
	const curve = (t: number) => (t > 6 / 29 ? t ** 3 : (108 / 841) * (t - 4 / 29));
	const limits = [0, 100, range[0] ?? -100, range[1] ?? 100, range[2] ?? -100, range[3] ?? 100];
	return {
		size: 3,
		limits,
		initial: [0, clamp(0, limits[2], limits[3]), clamp(0, limits[4], limits[5])],
		toRgb: ([l = 0, a = 0, b = 0]) => {
			const fy = (l + 16) / 116;
			const x = 0.9642 * curve(fy + a / 500);
			const y = curve(fy);
			const z = 0.8249 * curve(fy - b / 200);
			return [3.1339 * x - 1.6169 * y - 0.4906 * z, -0.9788 * x + 1.9161 * y + 0.0335 * z, 0.0719 * x - 0.229 * y + 1.4052 * z].map((v) => clamp(fromLinear(v))) as Rgb;
		}
	};
}

/** Throws for colours it can't read, here or in `toRgb`. Whatever uses them keeps its colours then. */
function readSpace(item: PDFObject | undefined, resources: PDFDict | undefined, depth = 0): Space {
	if (depth > 8) throw new Error('Colour spaces nested too deeply');
	if (item instanceof PDFName) {
		const known = DEVICE[item.decodeText()];
		if (known) return known;
		const spaces = resources?.lookup(n('ColorSpace'));
		const named = spaces instanceof PDFDict ? spaces.lookup(item) : undefined;
		if (!named || named === item) throw new Error('Unknown colour space');
		return readSpace(named, resources, depth + 1);
	}
	if (!(item instanceof PDFArray)) throw new Error('Unreadable colour space');
	const family = item.lookup(0, PDFName).decodeText();
	const detail = item.lookup(1);
	if (family === 'Pattern') return detail ? { ...DEVICE.Pattern!, pattern: { under: readSpace(detail, resources, depth + 1) } } : DEVICE.Pattern!;
	if (DEVICE[family]) return DEVICE[family];
	if (family === 'Lab') return labSpace(detail instanceof PDFDict ? (numbersIn(detail.lookup(n('Range'))) ?? []) : []);
	if (family === 'ICCBased' && detail instanceof PDFStream) {
		const size = detail.dict.lookup(n('N'));
		const known = size instanceof PDFNumber ? BY_SIZE[size.asNumber()] : undefined;
		if (known) return known;
	}
	if (family === 'Indexed' || family === 'I') {
		const base = readSpace(detail, resources, depth + 1);
		const top = item.lookup(2, PDFNumber).asNumber();
		const table = item.lookup(3);
		const bytes = table instanceof PDFStream ? decodeStream(table)?.bytes : table instanceof PDFString || table instanceof PDFHexString ? table.asBytes() : undefined;
		if (!bytes || top > 255) throw new Error('Unreadable palette');
		const limits = limitsOf(base);
		const palette = Array.from({ length: top + 1 }, (_, i) =>
			base.toRgb(Array.from({ length: base.size }, (_, k) => limits[k * 2]! + ((bytes[i * base.size + k] ?? 0) / 255) * (limits[k * 2 + 1]! - limits[k * 2]!)))
		);
		return { size: 1, limits: [0, top], initial: [0], toRgb: ([i = 0]) => palette[Math.min(top, Math.max(0, Math.round(i)))]!, palette };
	}
	if (family === 'Separation' || family === 'DeviceN') {
		const names = detail instanceof PDFArray ? detail.asArray() : [detail];
		const alternate = readSpace(item.lookup(2), resources, depth + 1);
		const tint = pdfFunction(item.lookup(3));
		return { size: names.length, initial: names.map(() => 1), toRgb: (values) => alternate.toRgb(tint(values)), none: names.every((name) => name === n('None')) };
	}
	throw new Error('Unknown colour space');
}

// ── Recolouring ────────────────────────────────────────────────────────────

export type PrintMode = 'invert' | 'grey' | 'bw';

export interface Pixels {
	width: number;
	height: number;
	/** RGBA */
	data: Uint8ClampedArray;
}

/** Pictures in formats only a browser can read or write. */
export interface PictureCodec {
	open(pictures: PDFRawStream[]): Promise<{ read(index: number): Promise<Pixels | null>; close(): Promise<void> }>;
	jpeg(pixels: Pixels, grey: boolean): Promise<Uint8Array>;
}

export interface RecolourReport {
	/** Photos left as they were. */
	photos: number;
	/** Pictures that were recoloured. */
	pictures: number;
	/** Pictures, patterns or colours that couldn't be read, so they keep their colours. */
	unchanged: number;
}

interface Style extends Swap {
	/** Pictures that text sits on. They change with it, or it couldn't be read. */
	behindText: Set<PDFStream>;
	/** Those that lie behind the whole page. */
	backdrop: Set<PDFStream>;
	/** Pictures that fill the page on their own: scans, mostly. */
	fullPage: Set<PDFStream>;
	key: string;
}

/** Whether light and dark change places, and how light the background is that turns white. */
interface Swap {
	swap: boolean;
	base: number;
	/** So light that black text can be read on it. */
	faded?: boolean;
}

interface Paint {
	/** Undefined when it can't be read. Its values stay as they are then. */
	space?: Space;
	/** What the page calls the space, when it isn't a plain device one. */
	name?: string;
	/** Unknown for patterns. */
	rgb: Rgb | null;
}

/** Something painted, and its colour. Pictures and gradients have no single one. */
interface Shape {
	box: Box;
	rgb: Rgb | null;
}

/** What a form is drawn on. Forms on the same colour can share one new version, which `key` tells apart. */
interface Backdrop {
	key?: string;
	shapes: Shape[];
}

/** For notes and patterns, which can lie on anything. */
const ANYTHING: Backdrop = { key: 'any', shapes: [{ box: EVERYWHERE, rgb: null }] };

/** How dark black is in a faded picture, as linear light. */
const FADED = 0.5;

interface Job extends Swap {
	source: PDFStream;
	picture: PDFRawStream;
	target: PDFRef;
	/** The picture is the page. */
	whole: boolean;
}

const SWAPPED_BLENDS: Record<string, string> = { Multiply: 'Screen', Screen: 'Multiply', Darken: 'Lighten', Lighten: 'Darken', ColorDodge: 'ColorBurn', ColorBurn: 'ColorDodge' };
/** Everything else needs a browser's image decoders. */
const READABLE = new Set(['FlateDecode', 'LZWDecode', 'ASCII85Decode', 'ASCIIHexDecode', 'RunLengthDecode']);
const GREYS = new Set(['/DeviceGray', '/G', '/CalGray']);
const isPhotoFilter = (dict: PDFDict) => filtersOf(dict).some((filter) => filter === 'DCTDecode' || filter === 'JPXDecode');

export class PrintRecolourer {
	private readonly context: PDFContext;
	/** Only grey ink: pictures stay grey in black and white, as anything less makes them unreadable. */
	private readonly mono: boolean;
	private readonly done = new Map<string, PDFRef>();
	private readonly jobs: Job[] = [];
	private readonly photos = new Set<PDFStream>();
	private readonly pictures = new Set<PDFStream>();
	private readonly failed = new Set<unknown>();
	private readonly kinds = new Map<PDFStream, boolean>();
	private readonly spaces = new Map<PDFObject, Space>();
	/** What each new form paints and where it was drawn, for black and white. */
	private readonly painted = new Map<PDFRef, { matrix: Matrix; shapes: Shape[] }>();
	/** How many versions of a form there are, by what it is drawn on. */
	private readonly versions = new Map<PDFObject, number>();
	/** The pictures that a form or a pattern draws, itself or through others. */
	private readonly inside = new Map<PDFStream, Set<PDFStream>>();
	private readonly ids = new Map<PDFStream, number>();
	/** Fonts whose letters have colours of their own, so the text's colour says nothing. */
	private readonly coloured = new Set<PDFObject>();
	/** How many forms inside each other are being changed. */
	private depth = 0;

	constructor(
		doc: PDFDocument,
		private readonly mode: PrintMode,
		private readonly keepPhotos: boolean
	) {
		this.context = doc.context;
		this.mono = mode !== 'invert';
	}

	get report(): RecolourReport {
		return { photos: this.photos.size, pictures: this.pictures.size, unchanged: this.failed.size };
	}

	/** The new colour: one value for grey, or three. */
	private channels(rgb: Rgb, { swap, base, faded }: Swap): number[] {
		const turned = swap ? swapLight(rgb, base) : rgb;
		const next = faded ? turned.map((v) => fromLinear(FADED + (1 - FADED) * toLinear(clamp(v)))) as Rgb : turned;
		return this.mono ? [toGrey(next)] : next;
	}

	private get device() {
		return this.mono ? 'DeviceGray' : 'DeviceRGB';
	}

	/** The new colour as an operator: fill in lower case, stroke in upper. */
	private operator(rgb: Rgb, style: Swap, stroke: boolean): string {
		const values = this.channels(rgb, style);
		const grey = values.length === 1 || Math.max(...values) - Math.min(...values) < 0.002;
		const text = grey ? `${pdfNumber(values[0]!)} g` : `${values.map(pdfNumber).join(' ')} rg`;
		return stroke ? text.toUpperCase() : text;
	}

	private space(item: PDFObject | undefined, resources: PDFDict | undefined): Space {
		const known = item && this.spaces.get(item);
		if (known) return known;
		const space = readSpace(item, resources);
		// Names mean different things in different resources, so only cache the definitions.
		if (item && !(item instanceof PDFName)) this.spaces.set(item, space);
		return space;
	}

	// Pages

	/**
	 * `swap` turns light and dark around. `paper` also darkens the bare paper, for pages that are light.
	 * Throws before it changes anything when the page's size, content, resources or notes aren't what they should be.
	 */
	page(page: PDFPage, index: number, { swap, base = 0, paper = false }: { swap: boolean; base?: number; paper?: boolean }) {
		const { box } = visiblePage(page, index);
		const leaf = page.node;
		const { bytes, missing } = joinContents(leaf.Contents());
		if (missing) throw new Error('Unreadable content');
		const resources = leaf.Resources();
		const annots = leaf.Annots();
		const style: Style = { swap, base, behindText: new Set(), backdrop: new Set(), fullPage: new Set(), key: swap ? base.toFixed(3) : '' };
		this.survey(bytes, resources, box, style);
		const result = this.rewrite(bytes, resources, IDENTITY, style, box);
		const first = this.firstColours(swap);
		const sheet = paper ? `q 0 g ${[box.left, box.bottom, widthOf(box), heightOf(box)].map(pdfNumber).join(' ')} re f Q\n` : '';
		leaf.set(PDFName.Contents, this.context.register(this.flate(joinBytes([encode(sheet + first), result.bytes]))));
		leaf.set(PDFName.Resources, result.resources);
		this.greyGroup(leaf);
		for (let i = 0; i < (annots?.size() ?? 0); i++) {
			const annot = annots!.lookup(i);
			if (!(annot instanceof PDFDict)) continue;
			try {
				this.annotation(annot, style, box);
			} catch {
				this.failed.add(annot);
			}
		}
	}

	/** Content starts out drawing in black. */
	private firstColours(swap: boolean) {
		return this.mode === 'bw' ? '0 g 0 G\n' : swap ? '1 g 1 G\n' : '';
	}

	private annotation(annot: PDFDict, style: Style, box: Box) {
		this.annotationColours(annot, style, box);
		const appearance = annot.lookup(n('AP'));
		const normal = appearance instanceof PDFDict ? appearance.lookup(n('N')) : undefined;
		if (!(appearance instanceof PDFDict) || !normal) return;
		const recolour = (stream: PDFStream, ref: PDFObject | undefined) => this.form(stream, ref, undefined, IDENTITY, style, box, { alone: true });
		let next: PDFObject;
		if (normal instanceof PDFStream) next = recolour(normal, appearance.get(n('N')));
		else if (normal instanceof PDFDict) {
			next = this.copy(normal);
			for (const [state] of normal.entries()) {
				const stream = normal.lookup(state);
				if (stream instanceof PDFStream) (next as PDFDict).set(state, recolour(stream, normal.get(state)));
			}
		} else return;
		const copy = this.copy(appearance);
		copy.set(n('N'), next);
		annot.set(n('AP'), copy);
	}

	/** Colours a reader draws borders, notes and form fields with when they have no drawing of their own. */
	private annotationColours(annot: PDFDict, style: Style, box: Box) {
		// Readers multiply highlights over the text, so a dark one would hide it.
		const own = { swap: style.swap && annot.lookup(n('Subtype')) !== n('Highlight'), base: style.base };
		const change = (dict: PDFDict, key: string, inBlackAndWhite?: number) => {
			const values = numbersIn(dict.lookup(n(key)));
			const space = values && BY_SIZE[values.length];
			if (space) dict.set(n(key), this.context.obj(this.mode === 'bw' && inBlackAndWhite !== undefined ? [inBlackAndWhite] : this.channels(space.toRgb(values), own)));
		};
		change(annot, 'C', annot.lookup(n('Subtype')) === n('Highlight') ? undefined : 0);
		change(annot, 'IC', 1);
		const look = annot.lookup(n('MK'));
		if (look instanceof PDFDict) {
			const copy = this.copy(look);
			change(copy, 'BC', 0);
			change(copy, 'BG', 1);
			annot.set(n('MK'), copy);
		}
		const text = annot.lookup(n('DA'));
		if (text instanceof PDFString || text instanceof PDFHexString) annot.set(n('DA'), PDFString.of(this.firstColours(style.swap) + ascii(this.rewrite(text.asBytes(), undefined, IDENTITY, style, box).bytes)));
	}

	/** Mixes colours in grey only, unless coloured photos stay. */
	private greyGroup(dict: PDFDict) {
		const group = dict.lookup(n('Group'));
		if (!this.mono || this.keepPhotos || !(group instanceof PDFDict) || !group.has(n('CS'))) return;
		const copy = this.copy(group);
		copy.set(n('CS'), n('DeviceGray'));
		dict.set(n('Group'), copy);
	}

	private copy(dict: PDFDict | undefined): PDFDict {
		return PDFDict.fromMapWithContext(new Map(dict?.entries()), this.context);
	}

	private flate(bytes: Uint8Array): PDFRawStream {
		return PDFRawStream.of(this.context.obj({ Filter: 'FlateDecode' }), zlibSync(bytes, { level: 6 }));
	}

	/** The pictures that a form or a pattern draws. */
	private drawnBy(source: PDFStream, outer: PDFDict | undefined, depth = 0): Set<PDFStream> {
		const known = this.inside.get(source);
		if (known) return known;
		const found = new Set<PDFStream>();
		this.inside.set(source, found);
		const content = depth < 12 ? decodeStream(source) : null;
		const nested = source.dict.lookup(PDFName.Resources);
		const own = nested instanceof PDFDict ? nested : outer;
		if (content)
			readContent(content.bytes, ({ name, args }) => {
				const named = args.findLast((arg) => typeof arg === 'string');
				const object = named && (name === 'Do' ? lookupIn(own, 'XObject', named) : name === 'scn' ? lookupIn(own, 'Pattern', named) : undefined);
				if (!(object instanceof PDFStream)) return;
				if (object.dict.lookup(n('Subtype')) === n('Image')) found.add(object);
				else for (const picture of this.drawnBy(object, own, depth + 1)) found.add(picture);
			});
		return found;
	}

	/** Finds pictures with text on them, and pictures that are the whole page. */
	private survey(bytes: Uint8Array, resources: PDFDict | undefined, page: Box, style: Style) {
		const pictures: { stream: PDFStream; box: Box; order: number }[] = [];
		const texts: { x: number; y: number; order: number }[] = [];
		let order = 0;
		let visits = 0;
		const add = (stream: PDFStream, box: Box) => {
			if (stream.dict.lookup(n('ImageMask')) !== PDFBool.True) pictures.push({ stream, box, order });
		};
		const visit = (content: Uint8Array, own: PDFDict | undefined, matrix: Matrix, clip: Box, depth: number) => {
			// Forms that draw others many times over multiply quickly.
			if (++visits > 2000) return;
			const pen = new Pen(matrix, clip);
			let pattern: PDFStream | undefined;
			const saved: (typeof pattern)[] = [];
			readContent(content, (op) => {
				const { name } = op;
				pen.apply(op);
				order++;
				const named = op.args.findLast((arg) => typeof arg === 'string');
				if (name === 'q') saved.push(pattern);
				else if (name === 'Q') pattern = saved.pop();
				else if (/^(?:cs|sc|scn|g|rg|k)$/.test(name)) {
					const item = name === 'scn' && named ? lookupIn(own, 'Pattern', named) : undefined;
					pattern = item instanceof PDFStream ? item : undefined;
				} else if (FILLS.has(name) && pattern && pen.path) for (const picture of this.drawnBy(pattern, own)) add(picture, within(pen.path.box, pen.clip));
				if (ENDS_PATH.has(name)) pen.path = undefined;
				if (SHOWS_TEXT.has(name) && !pen.hidden && holds(pen.clip, ...pen.text) && !isBlank(content.subarray(op.start, op.end))) texts.push({ x: pen.text[0], y: pen.text[1], order });
				if (name !== 'Do' || !named) return;
				const object = lookupIn(own, 'XObject', named);
				if (!(object instanceof PDFStream)) return;
				if (object.dict.lookup(n('Subtype')) === n('Image')) add(object, within(around(UNIT, pen.matrix), pen.clip));
				else if (depth < 8) {
					const inner = decodeStream(object);
					const nested = object.dict.lookup(PDFName.Resources);
					if (inner) visit(inner.bytes, nested instanceof PDFDict ? nested : own, multiply(matrixIn(numbersIn(object.dict.lookup(n('Matrix')))) ?? IDENTITY, pen.matrix), within(this.areaOfForm(object, pen.matrix) ?? EVERYWHERE, pen.clip), depth + 1);
				}
			});
		};
		visit(bytes, resources, IDENTITY, page, 0);
		const whole = areaOf(page);
		const seen = pictures.map((picture) => {
			const box = within(picture.box, page);
			// Text right beside a small picture starts at its edge.
			const inset = Math.min(1, widthOf(box) / 10, heightOf(box) / 10);
			const text = texts.some(({ x, y, order: at }) => at > picture.order && holds({ left: box.left - 1, bottom: box.bottom - 1, right: box.right - inset, top: box.top - inset }, x, y));
			return { ...picture, area: areaOf(box), box, text };
		});
		// Exporters like to cut a background into strips.
		const strips = seen.filter((p) => widthOf(p.box) > widthOf(page) * 0.6 || heightOf(p.box) > heightOf(page) * 0.6);
		const covered = strips.reduce((sum, p) => sum + p.area, 0) > whole * 0.6;
		if (covered) for (const p of strips) (strips.some((s) => s.text) ? style.backdrop : style.fullPage).add(p.stream);
		for (const p of seen) if (p.text) style.behindText.add(p.stream);
	}

	// Content

	/** `into`: resources that were changed for other content using the same ones, to add to. */
	private rewrite(bytes: Uint8Array, resources: PDFDict | undefined, matrix: Matrix, style: Style, page: Box, { glyph = false, into, behind = [] }: { glyph?: boolean; into?: PDFDict; behind?: Shape[] } = {}): { bytes: Uint8Array; resources: PDFDict; shapes: Shape[] } {
		const { context } = this;
		const own = into ?? this.copy(resources);
		const parts: Uint8Array[] = [];
		const groups = new Map<string, PDFDict>();
		const pen = new Pen(matrix);
		const bw = this.mode === 'bw';
		let fill: Paint = { space: GREY, rgb: [0, 0, 0] };
		let stroke: Paint = fill;
		/** The font's letters have colours of their own. */
		let coloured = false;
		const saved: { fill: Paint; stroke: Paint; coloured: boolean }[] = [];
		/** What has been painted so far. */
		const shapes = [...behind];
		/** The version of a form each name stands for here. */
		const forms = new Map<string, PDFRef>();
		let last = 0;

		/** A resource group to change without touching the shared original. */
		const group = (kind: string) => {
			let dict = groups.get(kind);
			if (!dict) {
				const original = own.lookup(n(kind));
				dict = this.copy(original instanceof PDFDict ? original : undefined);
				groups.set(kind, dict);
				own.set(n(kind), dict);
			}
			return dict;
		};
		const replace = (from: number, to: number, text: string) => {
			parts.push(bytes.subarray(last, from), encode(text));
			last = to;
		};
		const under = (fits: (box: Box) => boolean): Rgb | null => {
			const shape = shapes.findLast(({ box }) => fits(box));
			return shape ? shape.rgb : [1, 1, 1];
		};
		/** What a form drawn over `box` has behind it. */
		const backdrop = (box: Box): Backdrop => {
			const shape = shapes.findLast((other) => meets(other.box, box));
			if (!shape) return { key: 'paper', shapes: [] };
			if (covers(shape.box, box)) return { key: shape.rgb ? shape.rgb.map((v) => v.toFixed(2)).join(' ') : 'any', shapes: [{ box: EVERYWHERE, rgb: shape.rgb }] };
			return { shapes };
		};
		/** 0 for the same colour, 1 for black on white. */
		const contrast = (a: Rgb | null, b: Rgb | null) => (a && b ? Math.abs(lightness(a) - lightness(b)) : 1);
		const set = (op: ContentOp, paint: Paint, upper: boolean) => {
			if (upper) stroke = paint;
			else fill = paint;
			if (bw) replace(op.start, op.end, '');
			else if (paint.rgb) replace(op.start, op.end, this.operator(paint.rgb, style, upper));
		};

		/** Black and white: text and lines in black, areas left white with a thin outline. */
		const area = (op: ContentOp) => {
			const path = pen.path;
			// Colours set in the middle of a path aren't allowed, though some files do it.
			if (!path || path.start < last) return;
			const { box } = path;
			const width = widthOf(box);
			const height = heightOf(box);
			const size = areaOf(box) / Math.max(1, areaOf(page));
			const back = under((other) => covers(other, box));
			// White on something unknown is most likely meant to look like paper.
			const seen = back ? contrast(fill.rgb, back) > 0.12 : !fill.rgb || lightness(fill.rgb) < 0.97;
			if (size > 0.0001) shapes.push({ box: within(box, pen.clip), rgb: fill.rgb });
			const [short, long] = [Math.min(width, height), Math.max(width, height)];
			const thin = short <= 2 || (short <= 6 && long / short >= 12);
			const dot = long <= 15;
			const drawing = path.steps >= 12 && size < 0.02;
			if (glyph || (seen && (thin || dot || drawing))) return;
			const outline = seen && size < 0.6 && !path.clips;
			const own = op.name.toLowerCase().startsWith('b');
			// Colours can't change between a path and its painting, so set them before it starts.
			const scaled = Math.sqrt(Math.abs(pen.matrix[0] * pen.matrix[3] - pen.matrix[1] * pen.matrix[2])) || 1;
			parts.push(bytes.subarray(last, path.start), encode(outline && !own ? `q 1 g ${pdfNumber(0.5 / scaled)} w ` : '1 g '), bytes.subarray(path.start, op.start));
			const even = op.name.endsWith('*') ? '*' : '';
			parts.push(encode(outline && !own ? `B${even} Q 0 g` : `${op.name} 0 g`));
			last = op.end;
		};

		readContent(bytes, (op) => {
			pen.apply(op);
			const { name, args } = op;
			const upper = name === name.toUpperCase();
			const values = args.filter((arg) => typeof arg === 'number');
			const named = args.find((arg) => typeof arg === 'string');
			try {
				if (name === 'q') saved.push({ fill, stroke, coloured });
				else if (name === 'Q') ({ fill, stroke, coloured } = saved.pop() ?? { fill, stroke, coloured });
				else if (name === 'g' || name === 'G') set(op, { space: GREY, rgb: GREY.toRgb(values) }, upper);
				else if (name === 'rg' || name === 'RG') set(op, { space: RGB, rgb: RGB.toRgb(values) }, upper);
				else if (name === 'k' || name === 'K') set(op, { space: CMYK, rgb: cmykToRgb(values) }, upper);
				else if ((name === 'cs' || name === 'CS') && named) {
					if (upper) stroke = { rgb: null };
					else fill = { rgb: null };
					if (bw) replace(op.start, op.end, '');
					const space = this.space(n(named.slice(1)), resources);
					const paint: Paint = { space, name: named, rgb: space.pattern || space.none ? null : space.toRgb(space.initial) };
					if (bw) {
						if (upper) stroke = paint;
						else fill = paint;
					} else if (space.pattern?.under) {
						if (upper) stroke = paint;
						else fill = paint;
						const key = group('ColorSpace').uniqueKey('TiPattern');
						group('ColorSpace').set(key, context.obj(['Pattern', this.device]));
						replace(op.start, op.end, `${key.toString()} ${name}`);
					} else set(op, paint, upper);
				} else if (/^(?:sc|scn|SC|SCN)$/.test(name)) {
					const { space, name: called } = upper ? stroke : fill;
					if (!space) {
						if (bw) replace(op.start, op.end, '');
						return;
					}
					if (space.none) return;
					if (!space.pattern) {
						let rgb: Rgb | undefined;
						try {
							rgb = space.toRgb(values);
						} finally {
							// The space's name gave way to a plain colour, so it has to come back for this one.
							if (!rgb) replace(op.start, op.end, bw ? '' : `${called ?? ''} ${upper ? 'CS' : 'cs'} ${ascii(bytes.subarray(op.start, op.end))}`);
						}
						set(op, { space, name: called, rgb }, upper);
					} else {
						set(op, { space, name: called, rgb: null }, upper);
						if (bw || !named) return;
						this.pattern(named, resources, group('Pattern'), style, page);
						if (!space.pattern.under || !values.length) return;
						const numbers = this.channels(space.pattern.under.toRgb(values), style);
						replace(op.start, op.end, `${numbers.map(pdfNumber).join(' ')} ${n(named.slice(1)).toString()} ${name}`);
					}
				} else if (name === 'sh' && named) {
					if (bw) {
						shapes.push({ box: within(page, pen.clip), rgb: null });
						replace(op.start, op.end, '');
					} else {
						const source = lookupIn(resources, 'Shading', named, true);
						group('Shading').set(n(named.slice(1)), this.shading(source, resources, style));
					}
				} else if (name === 'gs' && named && style.swap && !bw) {
					const state = lookupIn(resources, 'ExtGState', named);
					const blend = state instanceof PDFDict ? state.lookup(n('BM')) : undefined;
					const mode = blend instanceof PDFArray ? blend.lookup(0) : blend;
					const other = mode instanceof PDFName ? SWAPPED_BLENDS[mode.decodeText()] : undefined;
					if (other) {
						const copy = this.copy(state as PDFDict);
						copy.set(n('BM'), n(other));
						group('ExtGState').set(n(named.slice(1)), copy);
					}
				} else if (name === 'Tf' && named) {
					const font = lookupIn(resources, 'Font', named);
					const drawn = font instanceof PDFDict && font.lookup(n('Subtype')) === n('Type3');
					if (drawn) group('Font').set(n(named.slice(1)), this.drawnFont(font, lookupIn(resources, 'Font', named, true), resources, style, page));
					coloured = drawn && this.coloured.has(font);
				} else if (name === 'Do' && named) {
					const object = lookupIn(resources, 'XObject', named);
					const ref = lookupIn(resources, 'XObject', named, true);
					if (!(object instanceof PDFStream)) return;
					if (object.dict.lookup(n('Subtype')) === n('Image')) {
						const next = this.picture(object, ref, resources, style);
						if (next) group('XObject').set(n(named.slice(1)), next);
						else replace(op.start, op.end, '');
						if (bw) shapes.push({ box: within(around(UNIT, pen.matrix), pen.clip), rgb: null });
					} else {
						const area = within(this.areaOfForm(object, pen.matrix) ?? page, pen.clip);
						const next = this.form(object, ref, resources, pen.matrix, style, page, { behind: bw ? backdrop(area) : undefined, glyph });
						const before = forms.get(named);
						if (before && before !== next) {
							// Drawn earlier on another colour, so it needs a name of its own here.
							const key = group('XObject').uniqueKey('TiForm');
							group('XObject').set(key, next);
							replace(op.start, op.end, `${key.toString()} Do`);
						} else {
							forms.set(named, next);
							group('XObject').set(n(named.slice(1)), next);
						}
						if (bw) {
							const made = this.painted.get(next);
							const there = made?.matrix.every((v, i) => Math.abs(v - pen.matrix[i]!) < 0.01);
							for (const shape of there ? made!.shapes : [{ box: area, rgb: null }]) shapes.push(shape);
						}
					}
				} else if (name === 'BI' && op.image) {
					const picture = this.inlinePicture(bytes, op.image, resources);
					if (!picture || picture.dict.lookup(n('ImageMask')) === PDFBool.True) return;
					if (bw) shapes.push({ box: within(around(UNIT, pen.matrix), pen.clip), rgb: null });
					const next = this.picture(picture, undefined, resources, style);
					const key = group('XObject').uniqueKey('TiPicture');
					if (next) group('XObject').set(key, next);
					replace(op.start, op.end, next ? `${key.toString()} Do` : '');
				} else if (bw && SHOWS_TEXT.has(name) && !pen.hidden && fill.rgb && !coloured) {
					// Text in the colour of what is behind it was never meant to be seen.
					const [x, y] = pen.text;
					if (contrast(fill.rgb, under((box) => holds(box, x, y))) < 0.04) replace(op.start, op.end, `1 g ${ascii(bytes.subarray(op.start, op.end))} 0 g`);
				} else if (bw && FILLS.has(name)) area(op);
			} catch {
				// A colour that can't be read keeps its own.
				this.failed.add(named ?? op);
			} finally {
				if (ENDS_PATH.has(name)) pen.path = undefined;
			}
		});
		parts.push(bytes.subarray(last));
		// Device colours are meant as they are from here on.
		const spaces = own.lookup(n('ColorSpace'));
		if (spaces instanceof PDFDict && ['DefaultGray', 'DefaultRGB', 'DefaultCMYK'].some((key) => spaces.has(n(key))))
			for (const key of ['DefaultGray', 'DefaultRGB', 'DefaultCMYK']) group('ColorSpace').delete(n(key));
		return { bytes: joinBytes(parts), resources: own, shapes: shapes.slice(behind.length) };
	}

	private once(kind: string, source: PDFObject | undefined, style: Style, make: (target: PDFRef) => PDFObject | undefined): PDFRef {
		const key = source instanceof PDFRef ? `${kind} ${source.toString()} ${style.key}` : undefined;
		const known = key && this.done.get(key);
		if (known) return known;
		const target = this.context.nextRef();
		if (key) this.done.set(key, target);
		try {
			const made = make(target);
			if (made) this.context.assign(target, made);
		} catch (e) {
			// The next use must not point at something that was never made.
			if (key) this.done.delete(key);
			throw e;
		}
		return target;
	}

	/** Where a form can paint when it is drawn with this matrix. */
	private areaOfForm(form: PDFStream, matrix: Matrix): Box | undefined {
		const [a, b, c, d] = numbersIn(form.dict.lookup(n('BBox'))) ?? [];
		if (a === undefined || b === undefined || c === undefined || d === undefined) return undefined;
		return around([[a, b], [c, b], [a, d], [c, d]], multiply(matrixIn(numbersIn(form.dict.lookup(n('Matrix')))) ?? IDENTITY, matrix));
	}

	private form(form: PDFStream, ref: PDFObject | undefined, outer: PDFDict | undefined, matrix: Matrix, style: Style, page: Box, { alone = false, behind = this.mode === 'bw' ? ANYTHING : { key: '', shapes: [] }, glyph = false }: { alone?: boolean; behind?: Backdrop; glyph?: boolean } = {}): PDFRef {
		if (this.depth > 12) {
			this.failed.add(form);
			return ref instanceof PDFRef ? ref : this.context.register(form);
		}
		const count = this.versions.get(form) ?? 0;
		if (count >= 20) behind = ANYTHING;
		// The same design can have text on its picture on one page and not on another.
		const changed = [...this.drawnBy(form, outer)].filter((picture) => style.behindText.has(picture) || style.backdrop.has(picture) || style.fullPage.has(picture)).map((picture) => `${this.idOf(picture)}${style.backdrop.has(picture) ? 'b' : style.behindText.has(picture) ? 't' : 'f'}`);
		// In black and white, what is a line in a thumbnail is an area at full size.
		const size = this.mode === 'bw' ? Math.round(2 * Math.log2(Math.abs(matrix[0] * matrix[3] - matrix[1] * matrix[2]) || 1)) : '';
		return this.once(`${alone ? 'appearance' : glyph ? 'glyph' : 'form'} ${behind.key} ${size} ${changed.join()}`, behind.key === undefined ? undefined : ref, style, (target) => {
			const content = decodeStream(form);
			if (!content) return form;
			const own = form.dict.lookup(PDFName.Resources);
			const placed = multiply(matrixIn(numbersIn(form.dict.lookup(n('Matrix')))) ?? IDENTITY, matrix);
			this.versions.set(form, count + 1);
			this.depth++;
			try {
				const result = this.rewrite(content.bytes, own instanceof PDFDict ? own : outer, placed, style, page, { behind: behind.shapes, glyph });
				if (this.mode === 'bw' && !alone) this.painted.set(target, { matrix, shapes: result.shapes });
				return this.withContent(form, joinBytes([encode(alone ? this.firstColours(style.swap) : ''), result.bytes]), result.resources);
			} finally {
				this.depth--;
			}
		});
	}

	private idOf(picture: PDFStream): number {
		let id = this.ids.get(picture);
		if (id === undefined) this.ids.set(picture, (id = this.ids.size));
		return id;
	}

	private withContent(source: PDFStream, bytes: Uint8Array, resources?: PDFDict): PDFRawStream {
		const dict = this.copy(source.dict);
		dict.set(n('Filter'), n('FlateDecode'));
		dict.delete(n('DecodeParms'));
		if (resources) dict.set(PDFName.Resources, resources);
		this.greyGroup(dict);
		return PDFRawStream.of(dict, zlibSync(bytes, { level: 6 }));
	}

	/** Fonts whose glyphs are little drawings. Only those that set their own colours need changing. */
	private drawnFont(font: PDFDict, ref: PDFObject | undefined, outer: PDFDict | undefined, style: Style, page: Box): PDFRef {
		return this.once('font', ref, style, () => {
			const glyphs = font.lookup(n('CharProcs'));
			if (!(glyphs instanceof PDFDict)) return font;
			const own = font.lookup(PDFName.Resources);
			const resources = own instanceof PDFDict ? own : outer;
			const next = this.copy(font);
			const drawn = this.copy(glyphs);
			let merged: PDFDict | undefined;
			for (const [key] of glyphs.entries()) {
				const glyph = glyphs.lookup(key);
				const content = glyph instanceof PDFStream ? decodeStream(glyph) : null;
				let coloured = false;
				if (content) readContent(content.bytes.subarray(0, 400), (op) => (coloured ||= op.name === 'd0'));
				if (!coloured) continue;
				this.coloured.add(font);
				const result = this.rewrite(content!.bytes, resources, IDENTITY, style, page, { glyph: true, into: merged });
				merged = result.resources;
				drawn.set(key, this.context.register(this.withContent(glyph as PDFStream, result.bytes)));
			}
			next.set(n('CharProcs'), drawn);
			if (merged) next.set(PDFName.Resources, merged);
			return next;
		});
	}

	private pattern(name: string, resources: PDFDict | undefined, into: PDFDict, style: Style, page: Box) {
		const source = lookupIn(resources, 'Pattern', name, true);
		const pattern = this.context.lookup(source);
		if (pattern instanceof PDFStream) {
			const kind = pattern.dict.lookup(n('PaintType'));
			if (kind instanceof PDFNumber && kind.asNumber() === 2) return;
			into.set(n(name.slice(1)), this.form(pattern, source, resources, IDENTITY, style, page, { alone: true }));
		} else if (pattern instanceof PDFDict && pattern.has(n('Shading'))) {
			const copy = this.copy(pattern);
			copy.set(n('Shading'), this.shading(pattern.get(n('Shading')), resources, style));
			into.set(n(name.slice(1)), copy);
		}
	}

	/** Gradients: sample the colours they go through and store the recoloured samples. */
	private shading(source: PDFObject | undefined, resources: PDFDict | undefined, style: Style): PDFObject {
		const original = this.context.lookup(source);
		const dict = original instanceof PDFStream ? original.dict : original;
		if (!(dict instanceof PDFDict)) return source ?? this.context.obj(null);
		return this.once('shading', source, style, () => {
			const next = this.copy(dict);
			try {
				const space = this.space(dict.lookup(n('ColorSpace')), resources);
				const kind = dict.lookup(n('ShadingType'), PDFNumber).asNumber();
				const colour = (values: number[]) => this.channels(space.toRgb(values), style);
				const background = numbersIn(dict.lookup(n('Background')));
				if (background) next.set(n('Background'), this.context.obj(colour(background)));
				if (dict.has(n('Function'))) {
					const make: PdfFunction = pdfFunction(dict.lookup(n('Function')));
					const first = dict.lookup(n('Function'));
					const inner = first instanceof PDFArray ? first.lookup(0) : first;
					const own = inner instanceof PDFStream ? inner.dict : (inner as PDFDict);
					const domain = (kind === 1 ? (numbersIn(dict.lookup(n('Domain'))) ?? [0, 1, 0, 1]) : (numbersIn(own.lookup(n('Domain'))) ?? [0, 1])).slice(0, kind === 1 ? 4 : 2);
					next.set(n('Function'), this.samples(domain, kind === 1 ? [48, 48] : [256], (input) => colour(make(input))));
					next.set(n('ColorSpace'), n(this.device));
				} else {
					// Meshes carry a colour for every corner: map the whole colour space instead.
					if (space.size > 5) throw new Error('Too many inks to map');
					const steps = space.size === 1 ? 256 : space.size === 3 ? 17 : 9;
					const domain = limitsOf(space);
					const names = Array.from({ length: space.size }, (_, i) => `Channel${i + 1}`);
					next.set(n('ColorSpace'), this.context.obj(['DeviceN', names, this.device, this.samples(domain, Array.from({ length: space.size }, () => steps), colour)]));
				}
			} catch {
				this.failed.add(original);
				return original;
			}
			return original instanceof PDFStream ? PDFRawStream.of(next, original.getContents()) : next;
		});
	}

	private samples(domain: number[], size: number[], colour: (input: number[]) => number[]): PDFRef {
		const count = size.reduce((product, s) => product * s, 1);
		const outputs = this.mono ? 1 : 3;
		const data = new Uint8Array(count * outputs);
		for (let i = 0; i < count; i++) {
			let rest = i;
			const input = size.map((s, k) => {
				const step = rest % s;
				rest = Math.floor(rest / s);
				return domain[k * 2]! + (step / (s - 1)) * (domain[k * 2 + 1]! - domain[k * 2]!);
			});
			for (const [k, v] of colour(input).entries()) data[i * outputs + k] = Math.round(clamp(v) * 255);
		}
		const stream = this.flate(data);
		const range = Array.from({ length: outputs }, () => [0, 1]).flat();
		for (const [key, value] of Object.entries({ FunctionType: 0, Domain: domain, Range: range, Size: size, BitsPerSample: 8 })) stream.dict.set(n(key), this.context.obj(value as never));
		return this.context.register(stream);
	}

	// Pictures

	/** An inline picture as one of its own. Short names and names from the page's resources only work inline. */
	private inlinePicture(bytes: Uint8Array, image: NonNullable<ContentOp['image']>, resources: PDFDict | undefined): PDFRawStream | undefined {
		const entries: [string, string][] = [['BPC', 'BitsPerComponent'], ['CS', 'ColorSpace'], ['D', 'Decode'], ['DP', 'DecodeParms'], ['F', 'Filter'], ['H', 'Height'], ['IM', 'ImageMask'], ['W', 'Width'], ['I', 'Interpolate']];
		const parsed = parseDict(bytes.subarray(image.dict[0], image.dict[1]), this.context);
		if (!parsed) return undefined;
		for (const [short, long] of entries) {
			const value = parsed.get(n(short));
			if (!value) continue;
			parsed.set(n(long), value);
			parsed.delete(n(short));
		}
		const filters = filtersOf(parsed);
		if (filters.length) parsed.set(n('Filter'), this.context.obj(filters));
		const spelled = (item: PDFObject): PDFObject => {
			if (item instanceof PDFArray) return this.context.obj(item.asArray().map(spelled) as never);
			if (!(item instanceof PDFName)) return item;
			const text = item.decodeText();
			const long = { G: 'DeviceGray', RGB: 'DeviceRGB', CMYK: 'DeviceCMYK', I: 'Indexed' }[text];
			return long ? n(long) : (lookupIn(resources, 'ColorSpace', `/${text}`, true) ?? item);
		};
		const space = parsed.get(n('ColorSpace'));
		if (space) parsed.set(n('ColorSpace'), spelled(space));
		parsed.set(PDFName.Type, PDFName.XObject);
		parsed.set(n('Subtype'), n('Image'));
		return PDFRawStream.of(parsed, bytes.slice(image.data[0], image.data[1]));
	}

	/** Continuous tones, as opposed to a logo, a chart or a screenshot. */
	private isPhoto(picture: PDFStream, resources: PDFDict | undefined): boolean {
		let photo = this.kinds.get(picture);
		if (photo === undefined) {
			photo = isPhotoFilter(picture.dict);
			if (!photo && bitsOf(picture.dict) === 8) {
				const space = this.space(picture.dict.lookup(n('ColorSpace')), resources);
				const data = space.palette ? undefined : decodeStream(picture)?.bytes;
				if (data) {
					const seen = new Set<number>();
					const step = Math.max(1, Math.floor(data.length / space.size / 20_000)) * space.size;
					for (let i = 0; i + space.size <= data.length; i += step) {
						let key = 0;
						for (let k = 0; k < space.size; k++) key = key * 64 + (data[i + k]! >> 2);
						seen.add(key);
					}
					photo = seen.size > (space.size === 1 ? 40 : 400);
				}
			}
			this.kinds.set(picture, photo);
		}
		return photo;
	}

	/** The picture to show instead, or undefined to leave it out. */
	private picture(picture: PDFStream, ref: PDFObject | undefined, resources: PDFDict | undefined, page: Style): PDFObject | undefined {
		const { dict } = picture;
		const same = ref ?? picture;
		if (dict.lookup(n('ImageMask')) === PDFBool.True) return same;
		const behind = page.behindText.has(picture) || page.backdrop.has(picture);
		const whole = page.fullPage.has(picture);
		// A picture that is the page, like a slide saved as an image, isn't a photo on it.
		const photo = !behind && !whole && (this.keepPhotos || (this.mono && page.swap)) && this.isPhoto(picture, resources);
		if (photo && this.keepPhotos) {
			this.photos.add(picture);
			return ref ?? this.context.register(picture);
		}
		// Grey photos keep their light and dark, as a negative is no use to anyone.
		// In black and white, text is black whatever it was, so a picture behind it has to be light.
		const faded = this.mode === 'bw' && behind;
		if (faded && page.backdrop.has(picture)) return undefined;
		const style = photo ? { ...page, swap: false, key: '' } : { ...page, faded };
		if (this.mono && !style.swap && !whole && !faded && GREYS.has(String(dict.lookup(n('ColorSpace'))))) return ref ?? this.context.register(picture);
		return this.once(whole ? 'sheet' : faded ? 'faded' : 'picture', ref, style, (target) => {
			this.pictures.add(picture);
			try {
				const quick = whole && bitsOf(dict) > 1 ? undefined : this.withNewPalette(picture, resources, style);
				if (quick) return quick;
			} catch {
				// Try it as pixels.
			}
			if (picture instanceof PDFRawStream) this.jobs.push({ source: picture, picture: spelledOut(picture, resources, this.context), target, swap: style.swap, base: style.base, faded, whole });
			return picture;
		});
	}

	/** Palettes, grey and spot colours: change what each value means and keep the data as it is. */
	private withNewPalette(picture: PDFStream, resources: PDFDict | undefined, style: Swap): PDFObject | undefined {
		const { dict } = picture;
		const space = this.space(dict.lookup(n('ColorSpace')), resources);
		const bits = bitsOf(dict);
		if (space.size !== 1 || bits > 8 || isPhotoFilter(dict)) return undefined;
		const top = 2 ** bits - 1;
		const decode = numbersIn(dict.lookup(n('Decode')));
		const from = decode?.[0] ?? 0;
		const to = decode?.[1] ?? (space.palette ? top : 1);
		const colours = Array.from({ length: top + 1 }, (_, i) => this.channels(space.toRgb([from + (i / top) * (to - from)]), style)).flat();
		const next = this.copy(dict);
		next.set(n('ColorSpace'), this.context.obj(['Indexed', this.device, top, PDFHexString.of(colours.map((v) => Math.round(clamp(v) * 255).toString(16).padStart(2, '0')).join('')) as never]));
		next.delete(n('Decode'));
		return PDFRawStream.of(next, picture.getContents());
	}

	/** Recolours the pictures that have to be decoded. Call once, after the last page. `onPicture` can stop it by throwing. */
	async finish(codec?: PictureCodec, onPicture?: (index: number, count: number) => Promise<void> | void): Promise<void> {
		const { jobs } = this;
		const remote = jobs.filter(({ picture }) => filtersOf(picture.dict).some((filter) => !READABLE.has(filter)));
		const opened = codec && remote.length ? await codec.open(remote.map((job) => job.picture)) : undefined;
		try {
			for (const [i, job] of jobs.entries()) {
				await onPicture?.(i, jobs.length);
				const at = remote.indexOf(job);
				try {
					const pixels = at < 0 ? samplesOf(job.picture, (item) => this.space(item, undefined)) : await opened?.read(at);
					if (!pixels) this.failed.add(job.source);
					else if (this.keepPhotos && job.whole && !looksDrawn(pixels)) this.photos.add(job.source);
					else {
						this.context.assign(job.target, await this.recoloured(job, pixels, codec));
						continue;
					}
				} catch {
					// Damaged, or more than this device can hold. It keeps its colours.
					this.failed.add(job.source);
				}
				this.pictures.delete(job.source);
			}
		} finally {
			await opened?.close();
		}
	}

	private async recoloured({ picture, swap, base, faded, whole }: Job, pixels: Pixels, codec: PictureCodec | undefined): Promise<PDFRawStream> {
		const { width, height, data } = pixels;
		const count = width * height;
		const dict = this.context.obj({ Type: 'XObject', Subtype: 'Image', Width: width, Height: height });
		for (const key of ['SMask', 'Interpolate', 'Intent', 'OC']) {
			const value = picture.dict.get(n(key));
			if (value) dict.set(n(key), value);
		}
		const mask = picture.dict.lookup(n('Mask'));
		if (mask instanceof PDFStream) dict.set(n('Mask'), picture.dict.get(n('Mask'))!);
		else if (mask instanceof PDFArray) dict.set(n('SMask'), this.context.register(this.alpha(pixels)));
		dict.set(n('ColorSpace'), n(this.device));
		const finish = (bytes: Uint8Array, bits = 8, filter = 'FlateDecode') => {
			dict.set(n('BitsPerComponent'), PDFNumber.of(bits));
			dict.set(n('Filter'), n(filter));
			return PDFRawStream.of(dict, bytes);
		};
		if (this.mode === 'bw' && whole && paperShare(pixels) > 0.5) {
			enhance(data, width, height, 'bw');
			const row = Math.ceil(width / 8);
			const packed = new Uint8Array(row * height);
			for (let i = 0; i < count; i++) if (data[i * 4]!) packed[Math.floor(i / width) * row + ((i % width) >> 3)]! |= 0x80 >> (i % width & 7);
			return finish(zlibSync(packed, { level: 6 }), 1);
		}
		recolourPixels(data, swap ? base : null, this.mono, faded);
		if (codec && isPhotoFilter(picture.dict)) return finish(await codec.jpeg(pixels, this.mono), 8, 'DCTDecode');
		const size = this.mono ? 1 : 3;
		const out = new Uint8Array(count * size);
		for (let i = 0; i < count; i++) for (let k = 0; k < size; k++) out[i * size + k] = data[i * 4 + k]!;
		return finish(zlibSync(out, { level: 6 }));
	}

	private alpha({ width, height, data }: Pixels): PDFRawStream {
		const values = new Uint8Array(width * height);
		for (let i = 0; i < values.length; i++) values[i] = data[i * 4 + 3]!;
		const stream = this.flate(values);
		for (const [key, value] of Object.entries({ Type: 'XObject', Subtype: 'Image', Width: width, Height: height, ColorSpace: 'DeviceGray', BitsPerComponent: 8 })) stream.dict.set(n(key), this.context.obj(value as never));
		return stream;
	}
}

// ── Helpers ────────────────────────────────────────────────────────────────

const encode = (text: string) => new TextEncoder().encode(text);
/** Text of nothing but spaces, which exporters leave in empty boxes. In fonts numbered by glyph, 3 is the usual space. */
function isBlank(operator: Uint8Array): boolean {
	if (operator.length > 400) return false;
	return [...ascii(operator).matchAll(/\(((?:[^()\\]|\\[^])*)\)|<([\da-f\s]*)>/gi)].every(([, text, hex]) => (hex === undefined ? !text!.trim() : /^(?:0003|0020|20|\s)*$/i.test(hex)));
}
const ascii = (bytes: Uint8Array) => {
	let out = '';
	for (const byte of bytes) out += String.fromCharCode(byte);
	return out;
};

function lookupIn(resources: PDFDict | undefined, kind: string, name: string, raw = false): PDFObject | undefined {
	const group = resources?.lookup(n(kind));
	if (!(group instanceof PDFDict)) return undefined;
	return raw ? group.get(n(name.slice(1))) : group.lookup(n(name.slice(1)));
}

function bitsOf(dict: PDFDict): number {
	const bits = dict.lookup(n('BitsPerComponent'));
	return bits instanceof PDFNumber ? bits.asNumber() : 8;
}

/** With its colour space written into it, so that it can be read without its page. */
function spelledOut(picture: PDFRawStream, resources: PDFDict | undefined, context: PDFContext): PDFRawStream {
	const space = picture.dict.lookup(n('ColorSpace'));
	const named = space instanceof PDFName && !DEVICE[space.decodeText()] ? lookupIn(resources, 'ColorSpace', `/${space.decodeText()}`) : undefined;
	if (!named) return picture;
	const dict = PDFDict.fromMapWithContext(new Map(picture.dict.entries()), context);
	dict.set(n('ColorSpace'), named);
	return PDFRawStream.of(dict, picture.contents);
}

/** Pixels of a picture that isn't in a photo format. Null when it can't be read here. */
function samplesOf(picture: PDFRawStream, read: (item: PDFObject | undefined) => Space): Pixels | null {
	try {
		const { dict } = picture;
		const width = dict.lookup(n('Width'), PDFNumber).asNumber();
		const height = dict.lookup(n('Height'), PDFNumber).asNumber();
		const space = read(dict.lookup(n('ColorSpace')));
		const bits = bitsOf(dict);
		const decoded = decodeStream(picture);
		const row = Math.ceil((width * space.size * bits) / 8);
		if (!decoded || width * height > 100_000_000 || decoded.bytes.length < row * height) return null;
		const top = 2 ** bits - 1;
		// Palette numbers are stored as they are; everything else is spread over its range.
		const limits = numbersIn(dict.lookup(n('Decode'))) ?? (space.palette ? [0, top] : limitsOf(space));
		const mask = dict.lookup(n('Mask'));
		const key = mask instanceof PDFArray ? numbersIn(mask) : undefined;
		const data = new Uint8ClampedArray(width * height * 4);
		const cache = new Map<number, number>();
		const values = new Array<number>(space.size).fill(0);
		const { bytes } = decoded;
		for (let y = 0, i = 0; y < height; y++) {
			let bit = y * row * 8;
			for (let x = 0; x < width; x++, i += 4) {
				let packed = 0;
				let clear = !!key;
				for (let k = 0; k < space.size; k++, bit += bits) {
					const value = bits === 8 ? bytes[bit >> 3]! : bits === 16 ? bytes[bit >> 3]! * 256 + bytes[(bit >> 3) + 1]! : (bytes[bit >> 3]! >> (8 - (bit & 7) - bits)) & top;
					if (key && (value < key[k * 2]! || value > key[k * 2 + 1]!)) clear = false;
					packed = packed * 256 + (bits === 16 ? value >> 8 : value);
					values[k] = limits[k * 2]! + (value / top) * (limits[k * 2 + 1]! - limits[k * 2]!);
				}
				let colour = cache.get(packed);
				if (colour === undefined) {
					const [r, g, b] = space.toRgb(values);
					colour = (Math.round(clamp(r) * 255) << 16) | (Math.round(clamp(g) * 255) << 8) | Math.round(clamp(b) * 255);
					if (cache.size < 500_000) cache.set(packed, colour);
				}
				data[i] = colour >> 16;
				data[i + 1] = (colour >> 8) & 255;
				data[i + 2] = colour & 255;
				data[i + 3] = clear ? 0 : 255;
			}
		}
		return { width, height, data };
	} catch {
		return null;
	}
}

const LINEAR = Float64Array.from({ length: 256 }, (_, i) => toLinear(i / 255));
const STEPS = 4096;
const GAMMA = Uint8Array.from({ length: STEPS + 1 }, (_, i) => Math.round(fromLinear(i / STEPS) * 255));

/** The same change as for single colours, fast enough for photos. `base` is null when light and dark stay. */
export function recolourPixels(data: Uint8ClampedArray, base: number | null, grey: boolean, faded = false): void {
	for (let i = 0; i < data.length; i += 4) {
		let r = LINEAR[data[i]!]!;
		let g = LINEAR[data[i + 1]!]!;
		let b = LINEAR[data[i + 2]!]!;
		let y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
		if (base !== null) {
			const to = swapped(y, base);
			if (to <= y) {
				r = (r * to) / y;
				g = (g * to) / y;
				b = (b * to) / y;
			} else {
				const mix = (to - y) / (1 - y);
				r += (1 - r) * mix;
				g += (1 - g) * mix;
				b += (1 - b) * mix;
			}
			y = to;
		}
		if (faded) [r, g, b, y] = [r, g, b, y].map((v) => FADED + (1 - FADED) * v) as [number, number, number, number];
		data[i] = GAMMA[Math.round((grey ? y : r) * STEPS)]!;
		data[i + 1] = GAMMA[Math.round((grey ? y : g) * STEPS)]!;
		data[i + 2] = GAMMA[Math.round((grey ? y : b) * STEPS)]!;
	}
}

/** A slide or a page saved as a picture has large flat areas. Photos rarely do. */
export function looksDrawn({ width, height, data }: Pixels): boolean {
	const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 60_000)));
	const colours = new Map<number, number>();
	let count = 0;
	let flat = 0;
	for (let y = 0; y < height; y += step) {
		for (let x = 0; x + 1 < width; x += step) {
			const i = (y * width + x) * 4;
			const key = ((data[i]! >> 3) << 10) | ((data[i + 1]! >> 3) << 5) | (data[i + 2]! >> 3);
			colours.set(key, (colours.get(key) ?? 0) + 1);
			count++;
			if (Math.abs(data[i]! - data[i + 4]!) < 3 && Math.abs(data[i + 1]! - data[i + 5]!) < 3 && Math.abs(data[i + 2]! - data[i + 6]!) < 3) flat++;
		}
	}
	const common = [...colours.values()].sort((a, b) => b - a).slice(0, 3).reduce((sum, hits) => sum + hits, 0);
	return flat > count * 0.95 || (flat > count * 0.5 && common > count * 0.35);
}

/** How much of a picture is as light as paper. */
function paperShare({ data }: Pixels): number {
	let light = 0;
	let count = 0;
	for (let i = 0; i < data.length; i += 4 * 37) {
		count++;
		if (data[i]! + data[i + 1]! + data[i + 2]! > 540) light++;
	}
	return light / Math.max(1, count);
}

/** How much of a page is dark, 0 to 1, and how light its dark background is. More than half makes a dark page. */
export function pageTone(data: ArrayLike<number>): { dark: number; base: number } {
	const tones = [];
	for (let i = 0; i < data.length; i += 4) {
		const y = 0.2126 * LINEAR[data[i]!]! + 0.7152 * LINEAR[data[i + 1]!]! + 0.0722 * LINEAR[data[i + 2]!]!;
		if (y < 0.18) tones.push(y);
	}
	tones.sort((a, b) => a - b);
	return { dark: tones.length / Math.max(1, data.length / 4), base: tones[tones.length >> 1] ?? 0 };
}

function parseDict(bytes: Uint8Array, context: PDFContext): PDFDict | undefined {
	const parsed = parseObject(joinBytes([encode('<<'), bytes, encode('>>')]), context);
	return parsed instanceof PDFDict ? parsed : undefined;
}
