import { uiLabel } from '@tiffin/core';
import { contrastRatio, formatRatio, hslToRgb, oklchToRgbInGamut, parseColor, rgbToHsl, rgbToOklch, toHex, wcagResults } from './color';

export const harmonies = {
	Monochrome: [0],
	Complementary: [0, 180],
	Analogous: [0, 30, -30],
	Triadic: [0, 120, 240],
	'Split complementary': [0, 150, 210],
	Square: [0, 90, 180, 270]
};

export function buildPalette(seed: string, harmony: keyof typeof harmonies, steps: number, against: string) {
	if (![seed, against].every(s => /^#[0-9a-f]{6}$/i.test(s)))
		return { error: 'Enter both colours as six-digit HEX codes.' } as const;
	if (!Number.isInteger(steps) || steps < 3 || steps > 9)
		return { error: 'Use 3 to 9 shade steps.' } as const;
	const { h, s, l } = rgbToHsl(parseColor(seed)!);
	const background = parseColor(against)!;
	const offsets = s ? harmonies[harmony] : [0];
	const groups = offsets.map((offset, index) => {
		const base = hslToRgb(h + offset, s, l);
		const ok = rgbToOklch(base);
		// Anchor the exact base colour in each ramp, including very dark or pale seeds.
		const anchor = Math.round((1 - ok.l) * (steps - 1));
		const shades = Array.from({ length: steps }, (_, i) => {
			const lightness = i < anchor
				? 1 - (1 - ok.l) * (i + 0.25) / (anchor + 0.25)
				: ok.l * (steps - i - 0.75) / (steps - anchor - 0.75);
			const hex = toHex(i === anchor ? base : oklchToRgbInGamut(lightness, ok.c, ok.h));
			const colour = parseColor(hex)!;
			const rgb: [number, number, number] = [Math.round(colour.r * 255), Math.round(colour.g * 255), Math.round(colour.b * 255)];
			const ratio = contrastRatio(colour, background);
			const wcag = wcagResults(ratio);
			return { token: `--palette-${index+1}-${(i+1)*100}`, hex, rgb, ratio: formatRatio(ratio),
				grade: wcag.aaa ? 'AAA' : wcag.aa ? 'AA' : wcag['aa-large'] ? uiLabel('Large only') : uiLabel('Low') };
		});
		return { base: toHex(base), shades };
	});
	const css = `:root {\n${groups.flatMap(g => g.shades.map(c => `  ${c.token}: ${c.hex};`)).join('\n')}\n}\n`;
	return { groups, css };
}
