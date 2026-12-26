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

const themeOf = (theme: string) =>
	css.match(new RegExp(`\\[data-theme='${theme}'\\] \\{([^}]*)\\}`))![1]!;
const tokens = (theme: string) => (name: string) => {
	const hex = themeOf(theme).match(new RegExp(`--${name}: (#[0-9a-f]{6});`))?.[1];
	if (!hex) throw new Error(`No --${name} in the ${theme} theme`);
	return rgb(hex);
};

it.each(['dark', 'light'])('keeps every glyph and text legible in the %s theme', (theme) => {
	const [block, token] = [themeOf(theme), tokens(theme)];
	const tint = Number(block.match(/--tint: (\d+)%/)![1]) / 100;
	const surfaces = ['bg', 'surface', 'tile'];
	const text = ['text', 'muted', 'accent', 'local', 'success', 'warning', 'danger'];
	// Text (4.5:1) also covers the category colours: glyphs need only 3:1, on their own tint included.
	for (const name of [...text, ...CATEGORIES.map(({ id }) => `cat-${id}`)])
		for (const surface of surfaces) {
			const ratio = contrast(token(name), token(surface));
			expect(ratio, `--${name} on --${surface}`).toBeGreaterThanOrEqual(4.5);
			const chip = contrast(token(name), over(token(name), tint, token(surface)));
			if (name !== 'text' && name !== 'muted')
				expect(chip, `--${name} on its tint over --${surface}`).toBeGreaterThanOrEqual(3);
		}
	expect(contrast(token('on-primary'), token('primary'))).toBeGreaterThanOrEqual(4.5);

	for (const surface of surfaces) {
		// The edge of a field or a colour is all that shows where it is.
		const edge = contrast(token('line-strong'), token(surface));
		expect(edge, `--line-strong on --${surface}`).toBeGreaterThanOrEqual(3);
		// The words of a chip on its own tint (Chip.svelte).
		const soft = (name: string) =>
			Number(block.match(new RegExp(`--${name}-soft: .*/ ([\\d.]+)`))![1]);
		for (const [name, alpha] of [
			['local', soft('local')],
			['danger', soft('danger')],
			['warning', 0.1]
		] as const) {
			const chip = contrast(token(name), over(token(name), alpha, token(surface)));
			expect(chip, `a ${name} chip on --${surface}`).toBeGreaterThanOrEqual(4.5);
		}
	}
});

it.each(['dark', 'light'])('keeps the lines of a comparison legible in the %s theme', (theme) => {
	const token = tokens(theme);
	for (const change of ['success', 'danger']) {
		// As in DiffStudio.svelte: a line on its tint, its numbers, its sign, and changed words within a line.
		const line = over(token(change), 0.14, token('bg'));
		const word = over(token(change), 0.28, token('bg'));
		const sign = over(token(change), 0.8, token('text'));
		for (const [name, color, background] of [
			['text', token('text'), line],
			['numbers', token('muted'), line],
			['sign', sign, line],
			['changed words', token('text'), word]
		] as const)
			expect(contrast(color, background), `${change}: ${name}`).toBeGreaterThanOrEqual(4.5);
	}
});
