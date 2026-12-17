import { expect, it } from 'vitest';
import { compatibleTools, fileSuggestions, searchTools } from '#lib/registry.js';

it('routes image and publishing jobs to one studio, keeping video conversion separate', () => {
	for (const [id, queries] of [
		['image.photo-editor', ['edit photo', 'image editor', 'add text to photo']],
		['image.compare', ['compare images', 'image diff', 'before after slider']],
		['image.to-gif', ['gif maker', 'photos to gif', 'png to gif']],
		['media.to-gif', ['video to gif']],
		['image.gif-frames', ['gif to png', 'gif frame explorer', 'extract gif frames']],
		['image.viewer', ['photo viewer', 'local image viewer']],
		['text.unicode', ['unicode inspector', 'code point', 'invisible characters']],
		['text.repetition', ['repeated phrases', 'word frequency']],
		['text.styled', ['fancy text', 'restore plain text']],
		['text.caption', ['caption formatter', 'readable hashtags']],
		['text.placeholder', ['lorem ipsum', 'dummy text']],
		['text.list', ['extract emails', 'extract links']],
		['image.colour-vision', ['color blind', 'colour blindness simulator', 'protanopia']],
		['image.print-size', ['print size calculator', 'pixels to inches', 'ppi calculator']],
		['image.tile-splitter', ['split image', 'slice image', 'image tile splitter']],
		[
			'image.palette-builder',
			['colour palette generator', 'color palette generator', 'palette builder']
		],
		['image.contact-sheet', ['photo index', 'contact sheet', 'proof sheet']],
		['image.colour-key', ['color key', 'colour key', 'chroma key', 'green screen']],
		['image.sprite-atlas', ['sprite sheet', 'sprite atlas', 'texture atlas']],
		['image.ocr', ['image to text', 'photo to text', 'image OCR', 'screenshot to text']],
		['image.text-art', ['image to text art', 'photo to text art', 'image to ascii', 'ascii art']],
		['image.placeholder', ['placeholder image', 'dummy image']],
		['image.pattern', ['pattern maker', 'noise texture']],
		['dev.component', ['css button generator', 'box shadow', 'border radius']],
		['dev.fluid-scale', ['fluid typography', 'css clamp', 'type scale']],
		['image.favicon', ['emoji icon', 'launcher icons']],
		['image.svg-optimiser', ['svg optimizer', 'optimise svg', 'compress svg']],
		['dev.font-specimen', ['preview font', 'compare fonts', 'font tester']],
		['image.gradient', ['mesh gradient']],
		['image.resize', ['resize by percentage']],
		['dev.code-snapshot', ['code screenshot', 'code to image', 'snippet to png']],
		[
			'image.screenshot',
			['screenshot privacy', 'screenshot privacy review', 'redact screenshot', 'screenshot markup']
		],
		['image.areas', ['pixelate image', 'blur areas']],
		['image.social-card', ['safe areas', 'caption placement', 'video thumbnail maker']],
		['data.ctf-results', ['ctf scoreboard', 'competition cards', 'leaderboard']],
		['security.privacy-ctf', ['privacy mini ctf', 'privacy quiz', 'spot PII']],
		['text.thread', ['split tweets', 'thread maker', 'thread splitter']]
	] as const) {
		for (const query of queries) expect(searchTools(query, 1)[0]?.id, query).toBe(id);
	}
});

it('keeps the screenshot and CSV handoffs temporary and does not offer real files to the privacy exercise', () => {
	const choices = (...types: string[]) =>
		compatibleTools(types.map((type) => ({ type })))
			.filter((t) => t.temporary)
			.map((t) => t.id);
	expect(choices('image/png')).toContain('image.screenshot');
	expect(choices('image/png', 'image/png')).not.toContain('image.screenshot');
	expect(choices('text/csv')).toContain('data.ctf-results');
	expect(choices('text/csv', 'text/csv')).not.toContain('data.ctf-results');
	for (const type of ['text/csv', 'image/png', 'text/plain'])
		expect(choices(type)).not.toContain('security.privacy-ctf');
});

it('separates animated GIF handoffs from sets of local stills', () => {
	const has = (id: string, ...types: string[]) =>
		compatibleTools(types.map((type) => ({ type }))).some((t) => t.id === id && t.temporary);
	expect(has('image.gif-frames', 'image/gif')).toBe(true);
	expect(has('image.gif-frames', 'image/gif', 'image/gif')).toBe(false);
	expect(has('image.viewer', 'image/png', 'image/gif')).toBe(false);
	expect(has('image.viewer', 'image/jpeg', 'image/png', 'image/webp')).toBe(true);
	expect(has('image.viewer', ...Array<string>(41).fill('image/png'))).toBe(false);
});

it('only offers publishing handoffs that use the entire selection', () => {
	const group = new Set([
		'image.photo-editor',
		'image.compare',
		'image.to-gif',
		'image.colour-vision',
		'dev.code-snapshot',
		'text.thread'
	]);
	function options(...types: string[]) {
		return compatibleTools(types.map((type) => ({ type })))
			.filter((t) => group.has(t.id) && t.temporary && t.offlineReady)
			.map((t) => t.id)
			.sort();
	}
	const png = 'image/png';
	expect(options(png)).toEqual(['image.colour-vision', 'image.photo-editor']);
	expect(options(png, 'image/webp')).toEqual(['image.compare', 'image.to-gif']);
	const flat = fileSuggestions([{ type: png }, { type: 'image/webp' }], true);
	expect(flat.tools.filter((t) => group.has(t.id))).toEqual([]);
	expect(options(png, 'image/jpeg', png)).toEqual(['image.to-gif']);
	expect(options(...Array<string>(33).fill(png))).toEqual([]);
	expect(options(png, 'image/gif')).toEqual([]);
	expect(options('text/plain')).toEqual(['dev.code-snapshot', 'text.thread']);
	expect(options('text/javascript')).toEqual(['dev.code-snapshot']);
	expect(options('text/plain', 'text/plain')).toEqual([]);
	expect(options(png, 'text/plain')).toEqual([]);
});
