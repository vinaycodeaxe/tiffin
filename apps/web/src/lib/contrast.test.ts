import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { CATEGORIES } from './registry';

const css = readFileSync(new URL('../app.css', import.meta.url), 'utf8');

type RGB = number[];
const rgb = (hex: string): RGB =>
	hex.match(/[0-9a-f]{2}/gi)!.map((channel) => parseInt(channel, 16) / 255);
/** What color-mix(in srgb, …, transparent) looks like over a background. */
const over = (color: RGB, alpha: number, background: RGB): RGB =>
	color.map((channel, i) => channel * alpha + background[i]! * (1 - alpha));
function luminance(color: RGB): number {
	const [r, g, b] = color.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
	return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
function contrast(a: RGB, b: RGB): number {
	const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (light! + 0.05) / (dark! + 0.05);
}

it.each(['dark', 'light'])('keeps every glyph and text legible in the %s theme', (theme) => {
	const block = css.match(new RegExp(`\\[data-theme='${theme}'\\] \\{([^}]*)\\}`))![1]!;
	const token = (name: string) => {
		const hex = block.match(new RegExp(`--${name}: (#[0-9a-f]{6});`))?.[1];
		if (!hex) throw new Error(`No --${name} in the ${theme} theme`);
		return rgb(hex);
	};
	const tint = Number(block.match(/--tint: (\d+)%/)![1]) / 100;
	const surfaces = ['bg', 'surface', 'tile'];
	// Text (4.5:1) also covers the category colours: glyphs need only 3:1, on their own tint included.
	for (const name of ['text', 'muted', 'accent', ...CATEGORIES.map(({ id }) => `cat-${id}`)])
		for (const surface of surfaces) {
			const ratio = contrast(token(name), token(surface));
			expect(ratio, `--${name} on --${surface}`).toBeGreaterThanOrEqual(4.5);
			const chip = contrast(token(name), over(token(name), tint, token(surface)));
			if (name !== 'text' && name !== 'muted')
				expect(chip, `--${name} on its tint over --${surface}`).toBeGreaterThanOrEqual(3);
		}
	expect(contrast(token('on-primary'), token('primary'))).toBeGreaterThanOrEqual(4.5);
});
