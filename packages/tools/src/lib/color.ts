/**
 * Colour parsing, conversion and WCAG contrast — framework-free and exact enough for design work.
 * Channels are kept as floats (sRGB 0–1) so conversions round-trip without drift.
 */

export interface Rgba {
	/** sRGB channels, 0–1 (may fall outside for out-of-gamut colours before clipping). */
	r: number;
	g: number;
	b: number;
	/** 0–1 */
	alpha: number;
}

export interface Oklch {
	l: number;
	c: number;
	h: number;
}

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const round = (v: number, digits = 0) => {
	const f = 10 ** digits;
	const r = Math.round(v * f) / f;
	return Object.is(r, -0) ? 0 : r;
};
const mod = (a: number, n: number) => ((a % n) + n) % n;

// ── sRGB ⇄ linear ⇄ OKLab ───────────────────────────────────────────

export const toLinear = (c: number) => {
	const a = Math.abs(c);
	return Math.sign(c) * (a <= 0.04045 ? a / 12.92 : ((a + 0.055) / 1.055) ** 2.4);
};
export const fromLinear = (c: number) => {
	const a = Math.abs(c);
	return Math.sign(c) * (a <= 0.0031308 ? a * 12.92 : 1.055 * a ** (1 / 2.4) - 0.055);
};

export function rgbToOklab({ r, g, b }: Rgba): { l: number; a: number; b: number } {
	const lr = toLinear(r);
	const lg = toLinear(g);
	const lb = toLinear(b);
	const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
	const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
	const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
	return {
		l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
		a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
		b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
	};
}

export function oklabToRgb(L: number, A: number, B: number, alpha = 1): Rgba {
	const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
	const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
	const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
	return {
		r: fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
		g: fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
		b: fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
		alpha
	};
}

export function rgbToOklch(c: Rgba): Oklch {
	const { l, a, b } = rgbToOklab(c);
	const chroma = Math.hypot(a, b);
	return { l, c: chroma, h: chroma < 1e-4 ? 0 : mod((Math.atan2(b, a) * 180) / Math.PI, 360) };
}

export function oklchToRgb(l: number, c: number, h: number, alpha = 1): Rgba {
	const rad = (h * Math.PI) / 180;
	return oklabToRgb(l, c * Math.cos(rad), c * Math.sin(rad), alpha);
}

export function inGamut(c: Rgba, eps = 1e-4): boolean {
	return [c.r, c.g, c.b].every((v) => v >= -eps && v <= 1 + eps);
}

export function clip(c: Rgba): Rgba {
	return { r: clamp(c.r), g: clamp(c.g), b: clamp(c.b), alpha: clamp(c.alpha) };
}

/** Bring an OKLCH colour into sRGB by lowering chroma (keeps lightness and hue, like CSS Color 4). */
export function oklchToRgbInGamut(l: number, c: number, h: number, alpha = 1): Rgba {
	const L = clamp(l);
	let rgb = oklchToRgb(L, c, h, alpha);
	if (inGamut(rgb)) return clip(rgb);
	let lo = 0;
	let hi = c;
	for (let i = 0; i < 24; i++) {
		const mid = (lo + hi) / 2;
		if (inGamut(oklchToRgb(L, mid, h, alpha))) lo = mid;
		else hi = mid;
	}
	rgb = oklchToRgb(L, lo, h, alpha);
	return clip(rgb);
}

// ── HSL / HWB / CMYK ───────────────────────────────────────────────

export function rgbToHsl({ r, g, b }: Rgba): { h: number; s: number; l: number } {
	const max = Math.max(r, g, b);
	const min = Math.min(r, g, b);
	const l = (max + min) / 2;
	const d = max - min;
	if (d < 1e-9) return { h: 0, s: 0, l };
	const s = d / (1 - Math.abs(2 * l - 1));
	let h: number;
	if (max === r) h = mod((g - b) / d, 6);
	else if (max === g) h = (b - r) / d + 2;
	else h = (r - g) / d + 4;
	return { h: h * 60, s, l };
}

export function hslToRgb(h: number, s: number, l: number, alpha = 1): Rgba {
	const f = (n: number) => {
		const k = mod(n + h / 30, 12);
		const a = s * Math.min(l, 1 - l);
		return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
	};
	return { r: f(0), g: f(8), b: f(4), alpha };
}

export function rgbToHwb(c: Rgba): { h: number; w: number; b: number } {
	const { h } = rgbToHsl(c);
	return { h, w: Math.min(c.r, c.g, c.b), b: 1 - Math.max(c.r, c.g, c.b) };
}

export function hwbToRgb(h: number, w: number, b: number, alpha = 1): Rgba {
	if (w + b >= 1) {
		const gray = w / (w + b);
		return { r: gray, g: gray, b: gray, alpha };
	}
	const pure = hslToRgb(h, 1, 0.5);
	const k = 1 - w - b;
	return { r: pure.r * k + w, g: pure.g * k + w, b: pure.b * k + w, alpha };
}

/** Naive, profile-free CMYK (good enough for a starting point; printers use ICC profiles). */
export function rgbToCmyk({ r, g, b }: Rgba): { c: number; m: number; y: number; k: number } {
	const k = 1 - Math.max(r, g, b);
	if (k >= 1 - 1e-9) return { c: 0, m: 0, y: 0, k: 1 };
	return { c: (1 - r - k) / (1 - k), m: (1 - g - k) / (1 - k), y: (1 - b - k) / (1 - k), k };
}

export function cmykToRgb(c: number, m: number, y: number, k: number, alpha = 1): Rgba {
	return { r: (1 - c) * (1 - k), g: (1 - m) * (1 - k), b: (1 - y) * (1 - k), alpha };
}

// ── Parsing ────────────────────────────────────────────────────────

const NAMED: Record<string, number> = {
	aliceblue: 0xf0f8ff, antiquewhite: 0xfaebd7, aqua: 0x00ffff, aquamarine: 0x7fffd4, azure: 0xf0ffff, beige: 0xf5f5dc,
	bisque: 0xffe4c4, black: 0x000000, blanchedalmond: 0xffebcd, blue: 0x0000ff, blueviolet: 0x8a2be2, brown: 0xa52a2a,
	burlywood: 0xdeb887, cadetblue: 0x5f9ea0, chartreuse: 0x7fff00, chocolate: 0xd2691e, coral: 0xff7f50,
	cornflowerblue: 0x6495ed, cornsilk: 0xfff8dc, crimson: 0xdc143c, cyan: 0x00ffff, darkblue: 0x00008b, darkcyan: 0x008b8b,
	darkgoldenrod: 0xb8860b, darkgray: 0xa9a9a9, darkgreen: 0x006400, darkgrey: 0xa9a9a9, darkkhaki: 0xbdb76b,
	darkmagenta: 0x8b008b, darkolivegreen: 0x556b2f, darkorange: 0xff8c00, darkorchid: 0x9932cc, darkred: 0x8b0000,
	darksalmon: 0xe9967a, darkseagreen: 0x8fbc8f, darkslateblue: 0x483d8b, darkslategray: 0x2f4f4f, darkslategrey: 0x2f4f4f,
	darkturquoise: 0x00ced1, darkviolet: 0x9400d3, deeppink: 0xff1493, deepskyblue: 0x00bfff, dimgray: 0x696969,
	dimgrey: 0x696969, dodgerblue: 0x1e90ff, firebrick: 0xb22222, floralwhite: 0xfffaf0, forestgreen: 0x228b22,
	fuchsia: 0xff00ff, gainsboro: 0xdcdcdc, ghostwhite: 0xf8f8ff, gold: 0xffd700, goldenrod: 0xdaa520, gray: 0x808080,
	green: 0x008000, greenyellow: 0xadff2f, grey: 0x808080, honeydew: 0xf0fff0, hotpink: 0xff69b4, indianred: 0xcd5c5c,
	indigo: 0x4b0082, ivory: 0xfffff0, khaki: 0xf0e68c, lavender: 0xe6e6fa, lavenderblush: 0xfff0f5, lawngreen: 0x7cfc00,
	lemonchiffon: 0xfffacd, lightblue: 0xadd8e6, lightcoral: 0xf08080, lightcyan: 0xe0ffff, lightgoldenrodyellow: 0xfafad2,
	lightgray: 0xd3d3d3, lightgreen: 0x90ee90, lightgrey: 0xd3d3d3, lightpink: 0xffb6c1, lightsalmon: 0xffa07a,
	lightseagreen: 0x20b2aa, lightskyblue: 0x87cefa, lightslategray: 0x778899, lightslategrey: 0x778899,
	lightsteelblue: 0xb0c4de, lightyellow: 0xffffe0, lime: 0x00ff00, limegreen: 0x32cd32, linen: 0xfaf0e6,
	magenta: 0xff00ff, maroon: 0x800000, mediumaquamarine: 0x66cdaa, mediumblue: 0x0000cd, mediumorchid: 0xba55d3,
	mediumpurple: 0x9370db, mediumseagreen: 0x3cb371, mediumslateblue: 0x7b68ee, mediumspringgreen: 0x00fa9a,
	mediumturquoise: 0x48d1cc, mediumvioletred: 0xc71585, midnightblue: 0x191970, mintcream: 0xf5fffa,
	mistyrose: 0xffe4e1, moccasin: 0xffe4b5, navajowhite: 0xffdead, navy: 0x000080, oldlace: 0xfdf5e6, olive: 0x808000,
	olivedrab: 0x6b8e23, orange: 0xffa500, orangered: 0xff4500, orchid: 0xda70d6, palegoldenrod: 0xeee8aa,
	palegreen: 0x98fb98, paleturquoise: 0xafeeee, palevioletred: 0xdb7093, papayawhip: 0xffefd5, peachpuff: 0xffdab9,
	peru: 0xcd853f, pink: 0xffc0cb, plum: 0xdda0dd, powderblue: 0xb0e0e6, purple: 0x800080, rebeccapurple: 0x663399,
	red: 0xff0000, rosybrown: 0xbc8f8f, royalblue: 0x4169e1, saddlebrown: 0x8b4513, salmon: 0xfa8072, sandybrown: 0xf4a460,
	seagreen: 0x2e8b57, seashell: 0xfff5ee, sienna: 0xa0522d, silver: 0xc0c0c0, skyblue: 0x87ceeb, slateblue: 0x6a5acd,
	slategray: 0x708090, slategrey: 0x708090, snow: 0xfffafa, springgreen: 0x00ff7f, steelblue: 0x4682b4, tan: 0xd2b48c,
	teal: 0x008080, thistle: 0xd8bfd8, tomato: 0xff6347, turquoise: 0x40e0d0, violet: 0xee82ee, wheat: 0xf5deb3,
	white: 0xffffff, whitesmoke: 0xf5f5f5, yellow: 0xffff00, yellowgreen: 0x9acd32
};

/** The CSS keyword for an exact named colour, if there is one. */
export function colorName(c: Rgba): string | null {
	if (c.alpha < 1) return c.alpha === 0 ? 'transparent' : null;
	const n = (Math.round(clamp(c.r) * 255) << 16) | (Math.round(clamp(c.g) * 255) << 8) | Math.round(clamp(c.b) * 255);
	for (const [name, v] of Object.entries(NAMED)) if (v === n) return name;
	return null;
}

function parseHex(s: string): Rgba | null {
	const m = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s);
	if (!m) return null;
	let h = m[1]!;
	if (h.length <= 4) h = [...h].map((c) => c + c).join('');
	const n = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255;
	return { r: n(0), g: n(2), b: n(4), alpha: h.length === 8 ? n(6) : 1 };
}

interface Arg {
	value: number;
	unit: '' | '%' | 'deg' | 'rad' | 'grad' | 'turn';
	none?: boolean;
}

function parseArgs(body: string): { args: Arg[]; alpha: Arg | null } | null {
	const [main, alphaPart, extra] = body.split('/');
	if (extra !== undefined) return null;
	const toks = (s: string) => s.trim().replace(/,/g, ' ').split(/\s+/).filter(Boolean);
	const parse = (t: string): Arg | null => {
		if (t.toLowerCase() === 'none') return { value: 0, unit: '', none: true };
		const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%|deg|rad|grad|turn)?$/i.exec(t);
		return m && Number.isFinite(Number(m[1])) ? { value: Number(m[1]), unit: (m[2]?.toLowerCase() ?? '') as Arg['unit'] } : null;
	};
	const args = toks(main!).map(parse);
	if (args.some((a) => !a)) return null;
	let alpha: Arg | null = null;
	if (alphaPart !== undefined) {
		const t = toks(alphaPart);
		if (t.length !== 1) return null;
		alpha = parse(t[0]!);
		if (!alpha) return null;
	}
	return { args: args as Arg[], alpha };
}

const hueOf = (a: Arg) => {
	switch (a.unit) {
		case 'rad':
			return (a.value * 180) / Math.PI;
		case 'grad':
			return a.value * 0.9;
		case 'turn':
			return a.value * 360;
		default:
			return a.value;
	}
};
const pct = (a: Arg, scale = 1) => (a.unit === '%' ? a.value / 100 : a.value / scale);
const alphaOf = (a: Arg | null) => (a ? clamp(a.unit === '%' ? a.value / 100 : a.value) : 1);

/**
 * Parse any CSS colour (hex, rgb, hsl, hwb, oklch, oklab, named) plus `cmyk(…)` and bare
 * "255, 136, 0" triplets. Returns null when the input isn't a colour.
 */
export function parseColor(input: string): Rgba | null {
	const s = input.trim().toLowerCase().replace(/;$/, '');
	if (!s) return null;
	if (s === 'transparent') return { r: 0, g: 0, b: 0, alpha: 0 };
	if (Object.hasOwn(NAMED, s)) {
		const n = NAMED[s]!;
		return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255, alpha: 1 };
	}
	const hex = parseHex(s);
	if (hex) return hex;

	const fn = /^([a-z-]+)\((.*)\)$/.exec(s);
	const space = fn?.[1] === 'color' && /^(srgb(?:-linear)?)\s+(.+)$/.exec(fn[2]!.trim());
	const name = space ? space[1] : fn ? fn[1]! : 'rgb';
	const parsed = parseArgs(space ? space[2]! : fn ? fn[2]! : s);
	if (!parsed) return null;
	let { args, alpha } = parsed;
	// Legacy comma syntax carries alpha as a fourth argument.
	if (!alpha && args.length === 4 && name !== 'cmyk' && name !== 'device-cmyk') {
		alpha = args[3]!;
		args = args.slice(0, 3);
	}
	const a = alphaOf(alpha);
	switch (name) {
		case 'srgb':
		case 'srgb-linear': {
			if (!space || args.length !== 3 || args.some(x => x.unit && x.unit !== '%')) return null;
			const channel = (x: Arg) => name === 'srgb-linear' ? fromLinear(pct(x)) : pct(x);
			return { r: channel(args[0]!), g: channel(args[1]!), b: channel(args[2]!), alpha: a };
		}
		case 'hsv':
		case 'hsb': {
			if (args.length !== 3) return null;
			const v = clamp(pct(args[2]!, 100));
			const sat = clamp(pct(args[1]!, 100));
			return hwbToRgb(mod(hueOf(args[0]!), 360), v * (1 - sat), 1 - v, a);
		}
		case 'rgb':
		case 'rgba': {
			if (args.length !== 3) return null;
			const [r, g, b] = args.map((x) => (x.unit === '%' ? x.value / 100 : x.value / 255)) as [number, number, number];
			return { r: clamp(r), g: clamp(g), b: clamp(b), alpha: a };
		}
		case 'hsl':
		case 'hsla': {
			if (args.length !== 3) return null;
			const [h, sat, l] = args as [Arg, Arg, Arg];
			return hslToRgb(mod(hueOf(h), 360), clamp(pct(sat, 100)), clamp(pct(l, 100)), a);
		}
		case 'hwb': {
			if (args.length !== 3) return null;
			const [h, w, b] = args as [Arg, Arg, Arg];
			return hwbToRgb(mod(hueOf(h), 360), clamp(pct(w, 100)), clamp(pct(b, 100)), a);
		}
		case 'oklch': {
			if (args.length !== 3) return null;
			const [l, c, h] = args as [Arg, Arg, Arg];
			const L = l.unit === '%' ? l.value / 100 : l.value;
			const C = c.unit === '%' ? (c.value / 100) * 0.4 : c.value;
			return oklchToRgb(clamp(L), Math.max(0, C), mod(hueOf(h), 360), a);
		}
		case 'oklab': {
			if (args.length !== 3) return null;
			const [l, x, y] = args as [Arg, Arg, Arg];
			const L = l.unit === '%' ? l.value / 100 : l.value;
			const ab = (v: Arg) => (v.unit === '%' ? (v.value / 100) * 0.4 : v.value);
			return oklabToRgb(clamp(L), ab(x), ab(y), a);
		}
		case 'cmyk':
		case 'device-cmyk': {
			if (args.length !== 4) return null;
			// Accept 0–1, percentages, or the 0–100 numbers design apps show.
			const hundred = args.some((x) => x.unit === '' && x.value > 1);
			const [c, m, y, k] = args.map((x) => clamp(x.unit === '%' || hundred ? x.value / 100 : x.value)) as [number, number, number, number];
			return cmykToRgb(c, m, y, k, a);
		}
		default:
			return null;
	}
}

// ── Formatting ─────────────────────────────────────────────────────

const byte = (v: number) => Math.round(clamp(v) * 255);
const hex2 = (v: number) => byte(v).toString(16).padStart(2, '0');
const alphaText = (a: number) => String(round(a, 3));

export function toHex(c: Rgba, withAlpha = c.alpha < 1): string {
	return `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}${withAlpha ? hex2(c.alpha) : ''}`;
}

export function toRgbString(c: Rgba): string {
	const body = `${byte(c.r)}, ${byte(c.g)}, ${byte(c.b)}`;
	return c.alpha < 1 ? `rgba(${body}, ${alphaText(c.alpha)})` : `rgb(${body})`;
}

export function toHslString(c: Rgba): string {
	const { h, s, l } = rgbToHsl(clip(c));
	const body = `${round(h, 1)}, ${round(s * 100, 1)}%, ${round(l * 100, 1)}%`;
	return c.alpha < 1 ? `hsla(${body}, ${alphaText(c.alpha)})` : `hsl(${body})`;
}

export function toHwbString(c: Rgba): string {
	const { h, w, b } = rgbToHwb(clip(c));
	return `hwb(${round(h, 1)} ${round(w * 100, 1)}% ${round(b * 100, 1)}%${c.alpha < 1 ? ` / ${alphaText(c.alpha)}` : ''})`;
}

export function toOklchString(c: Rgba): string {
	const { l, c: ch, h } = rgbToOklch(c);
	return `oklch(${round(l * 100, 2)}% ${round(ch, 4)} ${round(h, 2)}${c.alpha < 1 ? ` / ${alphaText(c.alpha)}` : ''})`;
}

export function toOklabString(c: Rgba): string {
	const { l, a, b } = rgbToOklab(c);
	return `oklab(${round(l * 100, 2)}% ${round(a, 4)} ${round(b, 4)}${c.alpha < 1 ? ` / ${alphaText(c.alpha)}` : ''})`;
}

export function toCmykString(c: Rgba): string {
	const { c: cy, m, y, k } = rgbToCmyk(clip(c));
	return `cmyk(${round(cy * 100)}%, ${round(m * 100)}%, ${round(y * 100)}%, ${round(k * 100)}%)`;
}

export interface ColorFormats {
	hex: string;
	rgb: string;
	srgb: string;
	linear: string;
	hsv: string;
	hsl: string;
	hwb: string;
	oklch: string;
	oklab: string;
	cmyk: string;
	name: string | null;
}

export function formatAll(c: Rgba): ColorFormats {
	const safe = clip(c);
	const { h, w, b } = rgbToHwb(safe);
	const v = 1 - b;
	const alpha = safe.alpha < 1 ? ` / ${alphaText(safe.alpha)}` : '';
	const channels = [safe.r, safe.g, safe.b];
	return {
		hex: toHex(safe),
		rgb: toRgbString(safe),
		srgb: `color(srgb ${channels.map(n => round(n, 5)).join(' ')}${alpha})`,
		linear: `color(srgb-linear ${channels.map(n => round(toLinear(n), 6)).join(' ')}${alpha})`,
		hsv: `hsv(${round(h, 2)} ${round(v ? (1 - w / v) * 100 : 0, 2)}% ${round(v * 100, 2)}%${alpha})`,
		hsl: toHslString(safe),
		hwb: toHwbString(safe),
		oklch: toOklchString(safe),
		oklab: toOklabString(safe),
		cmyk: toCmykString(safe),
		name: colorName(safe)
	};
}

// ── WCAG contrast ─────────────────────────────────────────────────

/** WCAG relative luminance of an opaque colour. */
export function luminance(c: Rgba): number {
	const s = clip(c);
	return 0.2126 * toLinear(s.r) + 0.7152 * toLinear(s.g) + 0.0722 * toLinear(s.b);
}

/** Composite a translucent colour over an opaque backdrop. */
export function over(top: Rgba, bottom: Rgba): Rgba {
	const a = clamp(top.alpha);
	return { r: top.r * a + bottom.r * (1 - a), g: top.g * a + bottom.g * (1 - a), b: top.b * a + bottom.b * (1 - a), alpha: 1 };
}

const WHITE: Rgba = { r: 1, g: 1, b: 1, alpha: 1 };

/** Contrast ratio 1–21. Translucent colours are flattened (background over white, text over background). */
export function contrastRatio(fg: Rgba, bg: Rgba): number {
	const base = bg.alpha < 1 ? over(bg, WHITE) : clip(bg);
	const text = fg.alpha < 1 ? over(fg, base) : clip(fg);
	const a = luminance(text);
	const b = luminance(base);
	return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

export const WCAG = [
	{ id: 'aa', label: 'AA · normal text', min: 4.5 },
	{ id: 'aa-large', label: 'AA · large text', min: 3 },
	{ id: 'aaa', label: 'AAA · normal text', min: 7 },
	{ id: 'aaa-large', label: 'AAA · large text', min: 4.5 },
	{ id: 'ui', label: 'UI components & graphics', min: 3 }
] as const;

export type WcagLevel = (typeof WCAG)[number]['id'];

export function wcagResults(ratio: number): Record<WcagLevel, boolean> {
	// Compare with two decimals so 4.499 doesn't pass as "4.5".
	const r = Math.floor(ratio * 100) / 100;
	return Object.fromEntries(WCAG.map((w) => [w.id, r >= w.min])) as Record<WcagLevel, boolean>;
}

/** "4.53:1" — truncated, never rounded up past a threshold. */
export function formatRatio(ratio: number): string {
	return `${(Math.floor(ratio * 100) / 100).toFixed(2)}:1`;
}

export interface Suggestion {
	color: Rgba;
	hex: string;
	ratio: number;
	direction: 'darker' | 'lighter';
	/** Lightness change in OKLCH percentage points. */
	delta: number;
}

/**
 * The closest colours to `adjust` (same hue and chroma where possible, only lightness changes)
 * that reach `target` contrast against `against`. Returns up to one darker and one lighter option,
 * nearest first.
 */
export function suggestPassing(adjust: Rgba, against: Rgba, target: number, mode: 'text' | 'background' = 'text'): Suggestion[] {
	const base = { ...clip(adjust), alpha: 1 };
	const { l: L0, c, h } = rgbToOklch(base);
	const at = (l: number) => oklchToRgbInGamut(Math.min(1, Math.max(0, l)), c, h);
	const ratio = (col: Rgba) => (mode === 'text' ? contrastRatio(col, against) : contrastRatio(against, col));
	const passes = (col: Rgba) => Math.floor(ratio(col) * 100) / 100 >= target;
	/** Snap to an 8-bit colour that still passes, nudging lightness further if rounding broke it. */
	const settle = (l: number, step: number): Rgba | null => {
		for (let i = 0; i < 60; i++, l += step) {
			const snapped = parseHex(toHex(at(l), false))!;
			if (passes(snapped)) return snapped;
			if (l <= 0 || l >= 1) break;
		}
		return null;
	};
	const out: Suggestion[] = [];
	const push = (col: Rgba | null, direction: Suggestion['direction']) => {
		if (!col) return;
		const delta = Math.abs(rgbToOklch(col).l - L0) * 100;
		out.push({ color: col, hex: toHex(col, false), ratio: ratio(col), direction, delta });
	};
	// Darker: the passing set is [0, L*] when black passes.
	if (passes(at(0))) {
		let lo = 0;
		let hi = L0;
		for (let i = 0; i < 30; i++) {
			const mid = (lo + hi) / 2;
			if (passes(at(mid))) lo = mid;
			else hi = mid;
		}
		push(settle(lo, -0.002), 'darker');
	}
	// Lighter: the passing set is [L*, 1] when white passes.
	if (passes(at(1))) {
		let lo = L0;
		let hi = 1;
		for (let i = 0; i < 30; i++) {
			const mid = (lo + hi) / 2;
			if (passes(at(mid))) hi = mid;
			else lo = mid;
		}
		push(settle(hi, 0.002), 'lighter');
	}
	return out.sort((a, b) => a.delta - b.delta);
}

/** Best readable text colour (black or white) on a background. */
export function readableOn(bg: Rgba): '#000000' | '#ffffff' {
	return contrastRatio({ r: 0, g: 0, b: 0, alpha: 1 }, bg) >= contrastRatio(WHITE, bg) ? '#000000' : '#ffffff';
}
